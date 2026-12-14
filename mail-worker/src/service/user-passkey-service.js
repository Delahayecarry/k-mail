import {
	generateAuthenticationOptions, generateRegistrationOptions,
	verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL, toHash } from '@simplewebauthn/server/helpers';
import constant from '../const/constant';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import {
	TTL, ALGORITHMS, deviceName, relyingParty, verifyResponse, wrongOrigin,
	invalidPasskey as invalid, passkeyChanged as changed,
} from '../utils/passkey-utils';
import userService from './user-service';
import { ensure } from './user-passkey-schema';
import securityRateLimit from './security-rate-limit-service';
import settingService from './setting-service';
import { verifyPersonalIdentity } from './personal-identity-service';
import { disconnectSessions } from '../websocket/notify';
import KvConst from '../const/kv-const';

const disabled = () => new BizError(t('personalPasskeyDisabled'), 403);
const required = () => new BizError(t('passkeyRequired'), 428);
const last = () => new BizError(t('personalPasskeyLast'), 409);

async function identity(c, userId) {
	const user = c.get('user');
	if (!userId || user?.userId !== userId || c.get('apiKeyScopes')) throw invalid();
	await ensure(c);
	const row = await c.env.db.prepare(`SELECT email FROM user WHERE user_id = ?
		AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0`).bind(userId, user.email).first();
	if (!row) throw invalid();
	return !!c.env.admin && row.email === c.env.admin;
}

function target(input) {
	if (typeof input?.passkeyId !== 'string' || !input.passkeyId || input.passkeyId.length > 64) throw invalid();
	return input.passkeyId;
}

function intent(action, input) {
	switch (action) {
		case 'revokeUserPasskeys': {
			const { userId, passkeyIds, signOut } = input;
			if (!Number.isSafeInteger(userId) || userId < 1 || typeof signOut !== 'boolean' ||
				!Array.isArray(passkeyIds) || !passkeyIds.length || passkeyIds.length > 20 ||
				new Set(passkeyIds).size !== passkeyIds.length ||
				passkeyIds.some(id => typeof id !== 'string' || !id || id.length > 64)) throw invalid();
			return [action, userId, [...passkeyIds].sort(), signOut];
		}
		case 'add': return [action, deviceName(input)];
		case 'migrate':
		case 'enable':
		case 'remove': return [action, target(input)];
		case 'create': return [action, input.name, input.scopes, input.days];
		case 'rotate': return [action, input.keyId, input.version];
		case 'deleteAccount':
		case 'disablePassword':
		case 'password': return [action];
		default: throw invalid();
	}
}

// 登录前还不知道账号，不从客户端接收用户 ID。登录后的管理操作另绑定当前 JWT 与具体参数。
async function binding(c, userId, origin, operation) {
	const token = userId == null ? null : c.req.header(constant.TOKEN_HEADER);
	if (userId != null && !token) throw invalid();
	const value = JSON.stringify(['unified-v1', token, origin, operation]);
	return isoBase64URL.fromBuffer(await toHash(new TextEncoder().encode(value)));
}

async function remember(c, userId, origin, operation, options, approvedBy = null) {
	const db = c.env.db;
	const hash = await binding(c, userId, origin, operation);
	const now = Date.now();
	await db.batch([
		db.prepare('DELETE FROM user_passkey_challenge WHERE expires_at <= ?').bind(now),
		db.prepare(`INSERT INTO user_passkey_challenge(challenge, user_id, binding, expires_at, user_handle, approved_by)
			VALUES (?, ?, ?, ?, ?, ?)`).bind(options.challenge, userId, hash, now + TTL, options.user?.id ?? null, approvedBy),
	]);
	return options;
}

async function consume(c, userId, origin, operation, proof) {
	if (typeof proof?.challenge !== 'string' || !proof.response?.response) throw invalid();
	const hash = await binding(c, userId, origin, operation);
	const row = await c.env.db.prepare(`DELETE FROM user_passkey_challenge
		WHERE challenge = ? AND user_id IS ? AND binding = ? AND expires_at > ?
		RETURNING challenge, user_handle AS userHandle, approved_by AS approvedBy`)
		.bind(proof.challenge, userId, hash, Date.now()).first();
	if (!row) throw invalid();
	return row;
}

async function list(c, userId) {
	const owner = await identity(c, userId);
	const db = c.env.db;
	const fields = 'passkey_id AS passkeyId, name, origin, created_at AS createdAt, last_used_at AS lastUsedAt';
	const query = owner
		? db.prepare(`SELECT ${fields}, last_login_at AS lastLoginAt,
			CASE WHEN owner_email = ? THEN 'owner' ELSE 'login' END AS scope FROM user_passkey WHERE user_id = ?
			UNION ALL SELECT ${fields}, NULL, 'legacy' FROM api_key_passkey WHERE user_id = ?
			ORDER BY createdAt, passkeyId`).bind(c.env.admin, userId, userId)
		: db.prepare(`SELECT ${fields} FROM user_passkey WHERE user_id = ? ORDER BY created_at, passkey_id`).bind(userId);
	const [keys, linked] = await db.batch([
		query,
		db.prepare(`SELECT DISTINCT o.platform FROM oauth o JOIN setting s
			WHERE o.user_id = ? AND length(o.oauth_user_id) > 0 AND ((o.platform = 'github' AND s.github_switch = 0)
				OR (o.platform = 'linuxdo' AND s.linuxdo_switch = 0)
				OR (o.platform = 'google' AND s.google_switch = 0)) ORDER BY o.platform`).bind(userId),
	]);
	return { list: keys.results, providers: linked.results.map(row => row.platform) };
}

async function credentials(c, userId, owner) {
	const { results } = await c.env.db.prepare(`SELECT credential_id AS id, passkey_id AS passkeyId,
		origin, user_handle AS userHandle, owner_email AS ownerEmail, 0 AS legacy FROM user_passkey WHERE user_id = ?
		UNION ALL SELECT credential_id, passkey_id, origin, user_handle, NULL, 1
		FROM api_key_passkey WHERE user_id = ? AND ? = 1 ORDER BY legacy, passkeyId`)
		.bind(userId, userId, Number(owner)).all();
	return results;
}

// 返回允许确认本次操作的凭证。生成挑战和提交签名时均重新检查，不能依赖浏览器的选择列表。
async function approvers(c, userId, origin, operation) {
	const owner = await identity(c, userId);
	const [action, id] = operation;
	if (action === 'revokeUserPasskeys' && id === userId) throw invalid();
	if (!owner && !['add', 'remove', 'password'].includes(action)) throw invalid();
	const keys = await credentials(c, userId, owner);
	let allowed = keys;
	if (owner) {
		allowed = keys.filter(key => key.ownerEmail === c.env.admin);
		if (action === 'migrate') {
			allowed = keys.filter(key => key.legacy && key.passkeyId === id);
		} else if (action === 'enable') {
			if (!keys.some(k => !k.legacy && k.passkeyId === id && k.ownerEmail !== c.env.admin && k.origin === origin)) throw changed();
			// 无既有授权来源时，必须用待启用的旧登录凭证和当前站长密码共同验证。
			if (!allowed.length && !keys.some(k => k.legacy)) allowed = keys.filter(k => k.passkeyId === id);
		}
		if (!allowed.length) throw required();
	}
	allowed = allowed.filter(key => action !== 'remove' || key.passkeyId !== id);
	if (!allowed.length) throw new BizError(t(owner ? 'passkeyLast' : 'personalPasskeyOther'), 403);
	const sameSite = allowed.filter(key => key.origin === origin);
	if (!sameSite.length) throw wrongOrigin();
	return sameSite;
}

async function allowLogin(c, step) {
	await securityRateLimit.consume(c, 'passkey-login-' + step, c.req.header('CF-Connecting-IP') || 'unknown', 60, 60);
	if ((await settingService.loginPolicy(c)).passkeyLogin !== 0) throw disabled();
	await ensure(c);
}

// 站长和普通账号使用相同的登录策略。验证级别绑定到挑战，旧客户端未指定时仍要求强验证。
function loginIntent(input) {
	return input?.userVerification === 'preferred' ? ['login', 'preferred'] : ['login'];
}

async function loginOptions(c, input) {
	const { origin, rpID } = relyingParty(c);
	await allowLogin(c, 'options');
	const operation = loginIntent(input);
	const options = await generateAuthenticationOptions({ rpID, timeout: TTL, userVerification: operation[1] ?? 'required' });
	return remember(c, null, origin, operation, options);
}

async function options(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const operation = intent(input?.action, input);
	const allowed = await approvers(c, userId, origin, operation);
	await securityRateLimit.consume(c, 'passkey-verify', String(userId), 60, 60);
	const options = await generateAuthenticationOptions({
		rpID, timeout: TTL, userVerification: 'required', allowCredentials: allowed.map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, operation, options);
}

async function assertion(c, userId, operation, proof) {
	const { origin, rpID } = relyingParty(c);
	const { challenge, approvedBy } = await consume(c, userId, origin, operation, proof);
	const { response } = proof;
	// 旧版本发出的定向补验挑战不能用于无账号登录。
	if (typeof response.id !== 'string' || approvedBy != null) throw invalid();
	const login = userId === null;
	const legacy = operation[0] === 'migrate';
	if (!login) {
		const allowed = await approvers(c, userId, origin, operation);
		if (!allowed.some(key => key.id === response.id)) throw invalid();
	}
	const table = legacy ? 'api_key_passkey' : 'user_passkey';
	const row = await c.env.db.prepare(`SELECT p.passkey_id AS passkeyId, p.user_id AS userId,
		p.public_key AS publicKey, p.counter, p.user_handle AS userHandle, u.email FROM ${table} p
		JOIN user u ON u.user_id = p.user_id WHERE p.credential_id = ? AND p.origin = ?
		AND u.status = 0 AND u.is_del = 0`).bind(response.id, origin).first();
	if (!row || (!login && row.userId !== userId)) throw invalid();
	// 无账号登录必须返回 userHandle，只有已限定凭证的管理操作允许省略。
	const handle = response.response.userHandle;
	if ((login || handle != null) && handle !== row.userHandle) throw invalid();
	const { authenticationInfo } = await verifyResponse(verifyAuthenticationResponse, {
		response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
		credential: { id: response.id, counter: row.counter, publicKey: isoBase64URL.toBuffer(row.publicKey) },
		requireUserVerification: !login || operation[1] !== 'preferred',
	});
	const now = Date.now();
	if (legacy) {
		// 在同一条写入中验证旧凭证仍有效并移交注册信息，保留认证器内原有的用户标识。
		const moved = await c.env.db.prepare(`INSERT OR IGNORE INTO user_passkey
			(passkey_id,user_id,name,origin,user_handle,credential_id,public_key,counter,created_at,last_used_at,owner_email)
			SELECT p.passkey_id,p.user_id,p.name,p.origin,p.user_handle,p.credential_id,p.public_key,?,p.created_at,?,u.email
			FROM api_key_passkey p JOIN user u ON u.user_id = p.user_id
			WHERE p.passkey_id = ? AND p.user_id = ? AND p.counter = ? AND p.credential_id = ? AND p.origin = ?
			AND u.email COLLATE BINARY = ? AND u.status = 0 AND u.is_del = 0 RETURNING passkey_id`)
			.bind(authenticationInfo.newCounter, now, operation[1], userId, row.counter, response.id, origin, c.env.admin).first();
		if (!moved) throw changed();
		return row;
	}
	// 关闭密码登录前检查凭证是否实际登录过，敏感操作的验证不计为登录。
	const updated = await c.env.db.prepare(`UPDATE user_passkey SET counter = ?, last_used_at = ?,
		last_login_at = coalesce(?, last_login_at)
		WHERE passkey_id = ? AND user_id = ? AND counter = ?
		AND EXISTS (SELECT 1 FROM user WHERE user_id = user_passkey.user_id AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0)
		AND (? = 0 OR EXISTS (SELECT 1 FROM setting WHERE passkey_login = 0)) RETURNING passkey_id`)
		.bind(authenticationInfo.newCounter, now, login ? now : null, row.passkeyId, row.userId, row.counter, row.email, Number(login)).first();
	if (!updated) throw invalid();
	return row;
}

async function login(c, input) {
	await allowLogin(c, 'verify');
	const { userId, email, passkeyId } = await assertion(c, null, loginIntent(input), input?.proof);
	return { userId, email, passkeyId };
}

async function verify(c, userId, action, input) {
	if (!userId) throw invalid();
	await ensure(c);
	return (await assertion(c, userId, intent(action, input), input?.proof)).passkeyId;
}

async function migrate(c, userId, input) {
	await verify(c, userId, 'migrate', input);
	return list(c, userId);
}

async function enable(c, userId, input) {
	const id = target(input);
	const approver = await verify(c, userId, 'enable', input);
	const first = approver === id;
	if (first) await userService.verifyOwnerPassword(c, userId, input.password);
	const { origin } = relyingParty(c);
	const updated = await c.env.db.prepare(`UPDATE user_passkey SET owner_email = ? WHERE user_id = ?
		AND passkey_id = ? AND origin = ? AND owner_email IS NOT ?
		AND EXISTS (SELECT 1 FROM user WHERE user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0)
		AND ((? = 1 AND NOT EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ? AND owner_email = ?)
			AND NOT EXISTS (SELECT 1 FROM api_key_passkey WHERE user_id = ?))
			OR EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ? AND owner_email = ? AND passkey_id = ? AND origin = ?))
		RETURNING passkey_id`).bind(c.env.admin, userId, id, origin, c.env.admin, userId, c.env.admin,
		Number(first), userId, c.env.admin, userId, userId, c.env.admin, approver, origin).first();
	if (!updated) throw changed();
	return list(c, userId);
}

async function registerOptions(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	const owner = await identity(c, userId);
	const policy = await settingService.loginPolicy(c);
	if (!owner && policy.passkeyRegister !== 0) throw disabled();
	await securityRateLimit.consume(c, 'passkey-register', String(userId), 30, 60);
	const keys = await credentials(c, userId, owner);
	const registered = keys.filter(key => !key.legacy);
	if (registered.length >= policy.passkeyMax) throw new BizError(t('personalPasskeyLimit'), 409);
	let approver = null;
	if (owner) {
		// 只有从未绑定过任何凭证的站长可用当前密码首绑。以后添加必须经授权凭证确认。
		if (!keys.length) await userService.verifyOwnerPassword(c, userId, input.password);
		else approver = await verify(c, userId, 'add', input);
	} else {
		if (keys.some(key => key.origin !== origin)) throw wrongOrigin();
		approver = await verifyPersonalIdentity(c, userId, 'add', input);
	}
	// 旧凭证迁移后可能有多个历史 userHandle。新凭证沿用本次授权凭证的标识。
	const existing = approver ? registered.find(key => key.passkeyId === approver) : registered[0];
	if (approver && !existing) throw changed();
	const handle = existing ? isoBase64URL.toBuffer(existing.userHandle) : crypto.getRandomValues(new Uint8Array(33));
	const label = c.get('user').email;
	const options = await generateRegistrationOptions({
		rpName: 'K-Mail', rpID, userName: label, userDisplayName: label, userID: handle,
		timeout: TTL, attestationType: 'none', supportedAlgorithmIDs: ALGORITHMS,
		authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
		excludeCredentials: keys.filter(key => key.origin === origin).map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, ['register', name, owner], options, approver);
}

async function register(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	const owner = await identity(c, userId);
	const request = await consume(c, userId, origin, ['register', name, owner], input.proof);
	if (!owner && (await settingService.loginPolicy(c)).passkeyRegister !== 0) throw disabled();
	const { response } = input.proof;
	const { registrationInfo } = await verifyResponse(verifyRegistrationResponse, {
		response, expectedChallenge: request.challenge, expectedOrigin: origin, expectedRPID: rpID,
		requireUserPresence: true, supportedAlgorithmIDs: ALGORITHMS,
	});
	const { credential } = registrationInfo;
	if (!request.userHandle || credential.id !== response.id) throw invalid();
	// 配额、服务开关、授权凭证和首绑随机标识全部在写入时复查，避免并发首绑覆盖或超额。
	const approval = owner
		? `AND ((? IS NULL AND NOT EXISTS (SELECT 1 FROM user_passkey WHERE user_id = u.user_id)
				AND NOT EXISTS (SELECT 1 FROM api_key_passkey WHERE user_id = u.user_id))
			OR EXISTS (SELECT 1 FROM user_passkey WHERE user_id = u.user_id
				AND passkey_id = ? AND owner_email = u.email AND origin = ? AND user_handle = ?))`
		: `AND s.passkey_register = 0
			AND NOT EXISTS (SELECT 1 FROM user_passkey WHERE user_id = u.user_id AND (origin <> ? OR user_handle <> ?))
			AND (? IS NULL OR EXISTS (SELECT 1 FROM user_passkey WHERE passkey_id = ? AND user_id = u.user_id))`;
	const approved = [request.approvedBy, request.approvedBy];
	const site = [origin, request.userHandle];
	const inserted = await c.env.db.prepare(`INSERT OR IGNORE INTO user_passkey
		(passkey_id, user_id, name, origin, user_handle, credential_id, public_key, counter, created_at, owner_email)
		SELECT ?, u.user_id, ?, ?, ?, ?, ?, ?, ?, ? FROM user u JOIN setting s
		WHERE u.user_id = ? AND u.email COLLATE BINARY = ? AND u.status = 0 AND u.is_del = 0
		AND (SELECT count(*) FROM user_passkey WHERE user_id = u.user_id) < s.passkey_max
		${approval} RETURNING passkey_id`)
		.bind(crypto.randomUUID(), name, origin, request.userHandle, credential.id,
			isoBase64URL.fromBuffer(credential.publicKey), credential.counter, Date.now(),
			owner ? c.env.admin : null, userId, c.get('user').email, ...(owner ? [...approved, ...site] : [...site, ...approved])).first();
	if (!inserted) throw changed();
	return list(c, userId);
}

async function rename(c, userId, input) {
	const { origin } = relyingParty(c);
	const passkeyId = target(input);
	const name = deviceName(input);
	await identity(c, userId);
	const result = await c.env.db.prepare(`UPDATE user_passkey SET name = ?
		WHERE user_id = ? AND passkey_id = ? AND origin = ? RETURNING passkey_id`)
		.bind(name, userId, passkeyId, origin).first();
	if (!result) throw changed();
	return list(c, userId);
}

async function remove(c, userId, input) {
	const { origin } = relyingParty(c);
	const passkeyId = target(input);
	const owner = await identity(c, userId);
	const approver = owner ? await verify(c, userId, 'remove', input)
		: await verifyPersonalIdentity(c, userId, 'remove', input);
	// 禁用密码登录后至少保留一把，站长必须保留已实际登录过的凭证。
	const deleted = await c.env.db.prepare(`DELETE FROM user_passkey
		WHERE user_id = ? AND passkey_id = ? AND origin = ?
		AND (? IS NULL OR EXISTS (SELECT 1 FROM user_passkey other WHERE other.user_id = ?
			AND other.passkey_id = ? AND other.passkey_id <> ? AND other.origin = ?
			AND (? IS NULL OR other.owner_email = ?)))
		AND (EXISTS (SELECT 1 FROM setting WHERE password_login = 0)
			OR EXISTS (SELECT 1 FROM user_passkey other WHERE other.user_id = ? AND other.origin = ?
				AND other.passkey_id <> ? AND (? = 0 OR other.last_login_at IS NOT NULL)))
		RETURNING passkey_id`).bind(userId, passkeyId, origin, approver, userId, approver, passkeyId, origin,
			owner ? c.env.admin : null, owner ? c.env.admin : null, userId, origin, passkeyId, Number(owner)).first();
	if (!deleted) {
		if ((await settingService.loginPolicy(c)).passwordLogin === 1) throw last();
		throw changed();
	}
	return list(c, userId);
}

async function verifyOwnerPasswordChange(c, userId, input) {
	if (!await identity(c, userId)) throw invalid();
	const keys = await credentials(c, userId, true);
	if (!keys.length) return null;
	return verify(c, userId, 'password', input);
}

// 跨账号管理只允许站长本人使用网页登录。站长自己的凭证仍走个人设置的独立保护流程。
async function adminActor(c, targetId) {
	const actor = c.get('session');
	if (!actor || !Number.isSafeInteger(targetId) || targetId <= 0 || actor.user.userId === targetId ||
		!await identity(c, actor.user.userId)) throw new BizError(t('unauthorized'), 403);
	return actor;
}

async function adminList(c, userId) {
	await adminActor(c, userId);
	const { db } = c.env;
	const [account, keys] = await db.batch([
		db.prepare(`SELECT u.email, u.is_del AS isDel, s.password_login AS passwordLogin
			FROM user u CROSS JOIN setting s WHERE u.user_id = ? AND u.email COLLATE BINARY <> ? LIMIT 1`)
			.bind(userId, c.env.admin),
		db.prepare(`SELECT passkey_id AS passkeyId, name, origin, created_at AS createdAt,
			last_used_at AS lastUsedAt, last_login_at AS lastLoginAt FROM user_passkey
			WHERE user_id = ? ORDER BY last_used_at DESC, created_at DESC, passkey_id`).bind(userId)
	]);
	if (!account.results.length) throw new BizError(t('notExistUser'), 404);
	return { ...account.results[0], list: keys.results };
}

async function adminRevoke(c, input) {
	const actor = await adminActor(c, input?.userId);
	const { origin } = relyingParty(c);
	const { userId, passkeyIds, signOut } = input;
	const approver = await verify(c, actor.user.userId, 'revokeUserPasskeys', input);
	const { db } = c.env;
	const ids = JSON.stringify(passkeyIds);
	// 每条写入都在同一个 D1 事务中复查相同条件。目标集合有变化时既不撤销，也不踢掉会话。
	const eligible = `EXISTS (SELECT 1 FROM user u JOIN user_passkey k ON k.user_id = u.user_id
		JOIN web_session w ON w.user_id = u.user_id
		WHERE u.user_id = ? AND u.email COLLATE BINARY = ? AND u.status = 0 AND u.is_del = 0
		AND k.passkey_id = ? AND k.owner_email = u.email AND k.origin = ?
		AND w.session_id = ? AND w.gen = ? AND w.expires_at > ?
		AND NOT EXISTS (SELECT 1 FROM session_revocation r WHERE r.user_id = w.user_id AND r.session_id = w.session_id))
		AND EXISTS (SELECT 1 FROM user WHERE user_id = ? AND email COLLATE BINARY <> ? AND is_del = 0)
		AND (SELECT count(*) FROM user_passkey WHERE user_id = ? AND origin = ?
			AND passkey_id IN (SELECT value FROM json_each(?))) = ?
		AND (EXISTS (SELECT 1 FROM setting WHERE password_login = 0)
			OR EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ? AND origin = ?
				AND passkey_id NOT IN (SELECT value FROM json_each(?))))`;
	const guard = [actor.user.userId, c.env.admin, approver, origin, actor.id, constant.AUTH_GEN, Date.now(),
		userId, c.env.admin, userId, origin, ids, passkeyIds.length, userId, origin, ids];
	const statements = [];
	if (signOut) {
		statements.push(
			db.prepare(`INSERT INTO session_account SELECT ?, 1 WHERE ${eligible}
				ON CONFLICT(user_id) DO UPDATE SET version = version + 1`).bind(userId, ...guard),
			db.prepare(`DELETE FROM user_passkey_challenge WHERE user_id = ? AND ${eligible}`).bind(userId, ...guard),
			db.prepare(`DELETE FROM web_session WHERE user_id = ? AND ${eligible} RETURNING session_id`).bind(userId, ...guard)
		);
	}
	statements.push(db.prepare(`DELETE FROM user_passkey WHERE user_id = ?
		AND passkey_id IN (SELECT value FROM json_each(?)) AND ${eligible} RETURNING passkey_id`).bind(userId, ids, ...guard));
	const results = await db.batch(statements);
	if (results.at(-1).results.length !== passkeyIds.length) {
		const state = await adminList(c, userId);
		if (state.passwordLogin !== 0 && !state.list.some(key => key.origin === origin && !passkeyIds.includes(key.passkeyId))) {
			throw new BizError(t('adminPasskeyLast'), 409);
		}
		throw changed();
	}
	if (signOut) {
		await Promise.all([
			disconnectSessions(c.env, userId, results.at(-2).results.map(row => row.session_id)),
			c.env.kv.delete(KvConst.AUTH_INFO + userId).catch(() => console.warn('Unable to clear legacy sessions'))
		]);
	}
	return adminList(c, userId);
}

export default {
	ensure, list, options, verify, registerOptions, register, rename, remove, loginOptions, login,
	enable, migrate, verifyOwnerPasswordChange, adminList, adminRevoke,
};
