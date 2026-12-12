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
import apiKeyService from './api-key-service';
import securityRateLimit from './security-rate-limit-service';
import settingService, { ensureSettingColumns } from './setting-service';
import { verifyPersonalIdentity } from './personal-identity-service';

const ready = new WeakMap();
const schema = [
	`CREATE TABLE IF NOT EXISTS user_passkey (
		passkey_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
		origin TEXT NOT NULL, user_handle TEXT NOT NULL, credential_id TEXT NOT NULL UNIQUE,
		public_key TEXT NOT NULL, counter INTEGER NOT NULL, created_at INTEGER NOT NULL,
		last_used_at INTEGER, last_login_at INTEGER
	)`,
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_owner ON user_passkey(user_id, created_at)',
	`CREATE TABLE IF NOT EXISTS user_passkey_challenge (
		challenge TEXT PRIMARY KEY, user_id INTEGER, binding TEXT NOT NULL, expires_at INTEGER NOT NULL,
		user_handle TEXT, approved_by TEXT
	)`,
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_expiry ON user_passkey_challenge(expires_at)',
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_session ON user_passkey_challenge(user_id) WHERE user_id IS NOT NULL',
	`CREATE TRIGGER IF NOT EXISTS user_passkey_reset AFTER UPDATE OF password, email, is_del, status ON user BEGIN
		DELETE FROM user_passkey_challenge WHERE user_id = OLD.user_id;
	END`,
	`CREATE TRIGGER IF NOT EXISTS user_passkey_delete AFTER DELETE ON user BEGIN
		DELETE FROM user_passkey_challenge WHERE user_id = OLD.user_id;
		DELETE FROM user_passkey WHERE user_id = OLD.user_id;
	END`,
	// 关闭后即使很快重新开启，也不再接受之前发出的登录或绑定请求。
	`CREATE TRIGGER IF NOT EXISTS user_passkey_policy AFTER UPDATE OF passkey_login, passkey_register ON setting
		WHEN NEW.passkey_login <> OLD.passkey_login OR NEW.passkey_register <> OLD.passkey_register BEGIN
		DELETE FROM user_passkey_challenge WHERE (NEW.passkey_login = 1 AND user_id IS NULL)
			OR (NEW.passkey_register = 1 AND user_handle IS NOT NULL);
	END`,
	// 两种通行密钥共用 RP ID，双向检查由数据库在插入时原子执行。
	`CREATE TRIGGER IF NOT EXISTS user_passkey_distinct BEFORE INSERT ON user_passkey
		WHEN EXISTS (SELECT 1 FROM api_key_passkey WHERE credential_id = NEW.credential_id)
		BEGIN SELECT RAISE(IGNORE); END`,
	`CREATE TRIGGER IF NOT EXISTS api_key_passkey_distinct BEFORE INSERT ON api_key_passkey
		WHEN EXISTS (SELECT 1 FROM user_passkey WHERE credential_id = NEW.credential_id)
		BEGIN SELECT RAISE(IGNORE); END`,
];

async function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		const pending = ensureSettingColumns(db)
			.then(() => apiKeyService.ensure(c))
			.then(() => db.batch(schema.map(sql => db.prepare(sql))))
			.catch(error => {
				ready.delete(db);
				throw error;
			});
		ready.set(db, pending);
	}
	await ready.get(db);
}

const disabled = () => new BizError(t('personalPasskeyDisabled'), 403);
const last = () => new BizError(t('personalPasskeyLast'), 409);

async function identity(c, userId) {
	const user = c.get('user');
	if (!userId || user?.userId !== userId || c.get('apiKeyScopes')) throw invalid();
	await ensure(c);
	const row = await c.env.db.prepare(`SELECT email FROM user WHERE user_id = ?
		AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0`).bind(userId, user.email).first();
	if (!row) throw invalid();
	return row;
}

function target(input) {
	if (typeof input?.passkeyId !== 'string' || !input.passkeyId || input.passkeyId.length > 64) throw invalid();
	return input.passkeyId;
}

function intent(action, input) {
	switch (action) {
		case 'add': return [action, deviceName(input)];
		case 'remove': return [action, target(input)];
		case 'password': return [action];
		default: throw invalid();
	}
}

// 登录前还不知道账号，不从客户端接收用户 ID。登录后的管理操作另绑定当前 JWT 与具体参数。
async function binding(c, userId, origin, operation) {
	const token = userId == null ? null : c.req.header(constant.TOKEN_HEADER);
	if (userId != null && !token) throw invalid();
	const value = JSON.stringify([token, origin, operation]);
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
	await identity(c, userId);
	const db = c.env.db;
	const [keys, linked] = await db.batch([
		db.prepare(`SELECT passkey_id AS passkeyId, name, origin, created_at AS createdAt, last_used_at AS lastUsedAt
			FROM user_passkey WHERE user_id = ? ORDER BY created_at, passkey_id`).bind(userId),
		db.prepare(`SELECT DISTINCT o.platform FROM oauth o JOIN setting s
			WHERE o.user_id = ? AND length(o.oauth_user_id) > 0 AND ((o.platform = 'github' AND s.github_switch = 0)
				OR (o.platform = 'linuxdo' AND s.linuxdo_switch = 0)
				OR (o.platform = 'google' AND s.google_switch = 0)) ORDER BY o.platform`).bind(userId),
	]);
	return { list: keys.results, providers: linked.results.map(row => row.platform) };
}

async function credentials(c, userId, origin) {
	const { results } = await c.env.db.prepare(`SELECT credential_id AS id, passkey_id AS passkeyId,
		origin, user_handle AS userHandle FROM user_passkey WHERE user_id = ?`).bind(userId).all();
	if (results.some(row => row.origin !== origin)) throw wrongOrigin();
	return results;
}

async function allowLogin(c, step) {
	await securityRateLimit.consume(c, 'passkey-login-' + step, c.req.header('CF-Connecting-IP') || 'unknown', 60, 60);
	if ((await settingService.loginPolicy(c)).passkeyLogin !== 0) throw disabled();
	await ensure(c);
}

async function loginOptions(c) {
	const { origin, rpID } = relyingParty(c);
	await allowLogin(c, 'options');
	const options = await generateAuthenticationOptions({ rpID, timeout: TTL, userVerification: 'required' });
	return remember(c, null, origin, ['login'], options);
}

async function options(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const operation = intent(input?.action, input);
	await identity(c, userId);
	await securityRateLimit.consume(c, 'passkey-verify', String(userId), 60, 60);
	const keys = await credentials(c, userId, origin);
	const allowed = keys.filter(key => input.action !== 'remove' || key.passkeyId !== input.passkeyId);
	if (!allowed.length) throw new BizError(t('personalPasskeyOther'), 403);
	const options = await generateAuthenticationOptions({
		rpID, timeout: TTL, userVerification: 'required', allowCredentials: allowed.map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, operation, options);
}

async function assertion(c, userId, operation, proof) {
	const { origin, rpID } = relyingParty(c);
	const { challenge } = await consume(c, userId, origin, operation, proof);
	const { response } = proof;
	if (typeof response.id !== 'string') throw invalid();
	const row = await c.env.db.prepare(`SELECT p.passkey_id AS passkeyId, p.user_id AS userId,
		p.public_key AS publicKey, p.counter, p.user_handle AS userHandle FROM user_passkey p
		JOIN user u ON u.user_id = p.user_id WHERE p.credential_id = ? AND p.origin = ?
		AND u.status = 0 AND u.is_del = 0`).bind(response.id, origin).first();
	const login = userId === null;
	if (!row || (!login && row.userId !== userId) || (operation[0] === 'remove' && row.passkeyId === operation[1])) {
		throw invalid();
	}
	// 无账号登录必须返回可发现凭证的 userHandle，已指定 allowCredentials 时设备可以省略它。
	const handle = response.response.userHandle;
	if ((login || handle != null) && handle !== row.userHandle) throw invalid();
	const { authenticationInfo } = await verifyResponse(verifyAuthenticationResponse, {
		response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
		credential: { id: response.id, counter: row.counter, publicKey: isoBase64URL.toBuffer(row.publicKey) },
	});
	const now = Date.now();
	const updated = await c.env.db.prepare(`UPDATE user_passkey SET counter = ?, last_used_at = ?,
		last_login_at = coalesce(?, last_login_at)
		WHERE passkey_id = ? AND user_id = ? AND counter = ?
		AND EXISTS (SELECT 1 FROM user WHERE user_id = user_passkey.user_id AND status = 0 AND is_del = 0)
		AND (? = 0 OR EXISTS (SELECT 1 FROM setting WHERE passkey_login = 0)) RETURNING passkey_id`)
		.bind(authenticationInfo.newCounter, now, login ? now : null, row.passkeyId, row.userId, row.counter, Number(login)).first();
	if (!updated) throw invalid();
	return row;
}

async function login(c, input) {
	await allowLogin(c, 'verify');
	return (await assertion(c, null, ['login'], input?.proof)).userId;
}

async function verify(c, userId, action, input) {
	await identity(c, userId);
	return (await assertion(c, userId, intent(action, input), input.proof)).passkeyId;
}

async function registerOptions(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	const { email } = await identity(c, userId);
	const policy = await settingService.loginPolicy(c);
	if (policy.passkeyRegister !== 0) throw disabled();
	await securityRateLimit.consume(c, 'passkey-register', String(userId), 30, 60);
	const keys = await credentials(c, userId, origin);
	if (keys.length >= policy.passkeyMax) throw new BizError(t('personalPasskeyLimit'), 409);
	const approver = await verifyPersonalIdentity(c, userId, 'add', input);
	// 首次分配个人专用的 33 字节随机标识，与站长 API 授权的 32 字节标识分开。后续设备共用此标识。
	const handle = keys.length ? isoBase64URL.toBuffer(keys[0].userHandle) : crypto.getRandomValues(new Uint8Array(33));
	const label = email === c.env.admin ? email + ' (K-Mail login)' : email;
	const options = await generateRegistrationOptions({
		rpName: 'K-Mail', rpID, userName: label, userDisplayName: label, userID: handle,
		timeout: TTL, attestationType: 'none', supportedAlgorithmIDs: ALGORITHMS,
		authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
		excludeCredentials: keys.map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, ['register', name], options, approver);
}

async function register(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	await identity(c, userId);
	const request = await consume(c, userId, origin, ['register', name], input.proof);
	if ((await settingService.loginPolicy(c)).passkeyRegister !== 0) throw disabled();
	const { response } = input.proof;
	const { registrationInfo } = await verifyResponse(verifyRegistrationResponse, {
		response, expectedChallenge: request.challenge, expectedOrigin: origin, expectedRPID: rpID,
		requireUserPresence: true, supportedAlgorithmIDs: ALGORITHMS,
	});
	const { credential } = registrationInfo;
	if (!request.userHandle || credential.id !== response.id) throw invalid();
	// 配额、服务开关、授权凭证和首绑随机标识全部在写入时复查，避免并发首绑覆盖或超额。
	const inserted = await c.env.db.prepare(`INSERT OR IGNORE INTO user_passkey
		(passkey_id, user_id, name, origin, user_handle, credential_id, public_key, counter, created_at)
		SELECT ?, u.user_id, ?, ?, ?, ?, ?, ?, ? FROM user u JOIN setting s
		WHERE u.user_id = ? AND u.status = 0 AND u.is_del = 0 AND s.passkey_register = 0
		AND (SELECT count(*) FROM user_passkey WHERE user_id = u.user_id) < s.passkey_max
		AND NOT EXISTS (SELECT 1 FROM user_passkey WHERE user_id = u.user_id AND (origin <> ? OR user_handle <> ?))
		AND (? IS NULL OR EXISTS (SELECT 1 FROM user_passkey WHERE passkey_id = ? AND user_id = u.user_id))
		RETURNING passkey_id`)
		.bind(crypto.randomUUID(), name, origin, request.userHandle, credential.id,
			isoBase64URL.fromBuffer(credential.publicKey), credential.counter, Date.now(), userId,
			origin, request.userHandle, request.approvedBy, request.approvedBy).first();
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
	const { email } = await identity(c, userId);
	const approver = await verifyPersonalIdentity(c, userId, 'remove', input);
	// 禁用密码登录后至少保留一把，站长必须保留已实际登录过的凭证。
	const deleted = await c.env.db.prepare(`DELETE FROM user_passkey
		WHERE user_id = ? AND passkey_id = ? AND origin = ?
		AND (? IS NULL OR EXISTS (SELECT 1 FROM user_passkey other WHERE other.user_id = ?
			AND other.passkey_id = ? AND other.passkey_id <> ?))
		AND (EXISTS (SELECT 1 FROM setting WHERE password_login = 0)
			OR EXISTS (SELECT 1 FROM user_passkey other WHERE other.user_id = ? AND other.origin = ?
				AND other.passkey_id <> ? AND (? = 0 OR other.last_login_at IS NOT NULL)))
		RETURNING passkey_id`).bind(userId, passkeyId, origin, approver, userId, approver, passkeyId,
			userId, origin, passkeyId, Number(email === c.env.admin)).first();
	if (!deleted) {
		if ((await settingService.loginPolicy(c)).passwordLogin === 1) throw last();
		throw changed();
	}
	return list(c, userId);
}

export default { ensure, list, options, verify, registerOptions, register, rename, remove, loginOptions, login };
