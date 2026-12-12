import {
	generateAuthenticationOptions, generateRegistrationOptions,
	verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { decodeClientDataJSON, isoBase64URL, toHash } from '@simplewebauthn/server/helpers';
import constant from '../const/constant';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { allowedApiOrigin } from '../security/response-headers';
import securityRateLimit from './security-rate-limit-service';
import userService from './user-service';

const TTL = 120_000;
const ALGORITHMS = [-7, -257]; // ES256 / RS256
const invalid = () => new BizError(t('passkeyInvalid'), 403);
const wrongOrigin = () => new BizError(t('passkeyOrigin'), 403);
const changed = () => new BizError(t('passkeyChanged'), 409);

export const passkeySchema = [
	`CREATE TABLE IF NOT EXISTS api_key_passkey (
		passkey_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
		origin TEXT NOT NULL, user_handle TEXT NOT NULL, credential_id TEXT NOT NULL UNIQUE,
		public_key TEXT NOT NULL, counter INTEGER NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER
	)`,
	`CREATE INDEX IF NOT EXISTS idx_api_key_passkey_owner ON api_key_passkey(user_id)`,
	`CREATE TABLE IF NOT EXISTS api_key_challenge (
		challenge TEXT PRIMARY KEY, user_id INTEGER NOT NULL, binding TEXT NOT NULL,
		expires_at INTEGER NOT NULL, user_handle TEXT, approved_by TEXT
	)`,
	`CREATE INDEX IF NOT EXISTS idx_api_key_challenge_expiry ON api_key_challenge(expires_at)`,
	`CREATE TRIGGER IF NOT EXISTS api_key_clear_challenges AFTER UPDATE OF password, status, is_del, email ON user BEGIN
		DELETE FROM api_key_challenge WHERE user_id = OLD.user_id;
	END`,
	`CREATE TRIGGER IF NOT EXISTS api_key_delete_passkeys AFTER DELETE ON user BEGIN
		DELETE FROM api_key_challenge WHERE user_id = OLD.user_id;
		DELETE FROM api_key_passkey WHERE user_id = OLD.user_id;
	END`,
];

// 仅接受本站或管理员在 CORS 配置里明确允许的前端。首次绑定后，所有凭证固定在同一来源。
function relyingParty(c) {
	const origin = c.req.header('Origin');
	if (!allowedApiOrigin(origin, c.req.url, c.env.cors_allowed_origins)) throw wrongOrigin();
	const url = new URL(origin);
	if (url.origin !== origin || !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))) {
		throw wrongOrigin();
	}
	return { origin, rpID: url.hostname };
}

function deviceName(input) {
	const name = typeof input?.name === 'string' ? input.name.trim() : '';
	if (!name || name.length > 40) throw new BizError(t('passkeyName'), 400);
	return name;
}

// 验证签名和实际执行操作分别用同一组参数计算绑定值。注册和认证使用不同的用途。
function intent(action, input) {
	switch (action) {
		case 'create': return [action, input.name, input.scopes, input.days];
		case 'rotate': return [action, input.keyId, input.version];
		case 'add': return [action, deviceName(input)];
		case 'remove': return [action, input.passkeyId];
		default: throw invalid();
	}
}

async function binding(c, origin, operation) {
	const value = JSON.stringify([c.req.header(constant.TOKEN_HEADER), origin, operation]);
	return isoBase64URL.fromBuffer(await toHash(new TextEncoder().encode(value)));
}

async function remember(c, userId, origin, operation, options, approvedBy = null) {
	const db = c.env.db;
	const hash = await binding(c, origin, operation);
	const now = Date.now();
	await db.batch([
		db.prepare('DELETE FROM api_key_challenge WHERE expires_at <= ?').bind(now),
		db.prepare(`INSERT INTO api_key_challenge(challenge, user_id, binding, expires_at, user_handle, approved_by)
			VALUES (?, ?, ?, ?, ?, ?)`).bind(options.challenge, userId, hash, now + TTL, options.user?.id ?? null, approvedBy),
	]);
	return options;
}

// D1 原子取走一次性挑战；即使同步型凭证的签名计数始终是 0，也不能并发重放。
async function consume(c, userId, origin, operation, proof) {
	if (typeof proof?.challenge !== 'string' || !proof.response?.response) throw invalid();
	const hash = await binding(c, origin, operation);
	const row = await c.env.db.prepare(`DELETE FROM api_key_challenge
		WHERE challenge = ? AND user_id = ? AND binding = ? AND expires_at > ?
		RETURNING challenge, user_handle AS userHandle, approved_by AS approvedBy`)
		.bind(proof.challenge, userId, hash, Date.now()).first();
	if (!row) throw invalid();
	return row;
}

async function verifyResponse(verify, options) {
	try {
		const client = decodeClientDataJSON(options.response.response.clientDataJSON);
		if (client.crossOrigin || client.topOrigin) throw invalid();
		const result = await verify({ ...options, requireUserVerification: true });
		if (!result.verified) throw invalid();
		return result;
	} catch {
		// 验证库的异常可能包含客户端数据或挑战值，不写日志也不原样返回。
		throw invalid();
	}
}

async function list(c, userId) {
	const { results } = await c.env.db.prepare(`SELECT passkey_id AS passkeyId, name, origin,
		created_at AS createdAt, last_used_at AS lastUsedAt FROM api_key_passkey
		WHERE user_id = ? ORDER BY created_at`).bind(userId).all();
	return results;
}

async function credentials(c, userId, origin) {
	const { results } = await c.env.db.prepare(`SELECT credential_id AS id, passkey_id AS passkeyId,
		origin, user_handle AS userHandle FROM api_key_passkey WHERE user_id = ?`).bind(userId).all();
	if (results.some(row => row.origin !== origin)) throw wrongOrigin();
	return results;
}

async function options(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const operation = intent(input?.action, input);
	const existing = await credentials(c, userId, origin);
	if (!existing.length) throw new BizError(t('passkeyRequired'), 428);
	const allowed = existing.filter(row => input.action !== 'remove' || row.passkeyId !== input.passkeyId);
	if (!allowed.length) throw new BizError(t('passkeyLast'), 403);
	await securityRateLimit.consume(c, 'api-key-passkey', String(userId), 60, 60);
	const options = await generateAuthenticationOptions({
		rpID, timeout: TTL, userVerification: 'required', allowCredentials: allowed.map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, operation, options);
}

async function verify(c, userId, action, input) {
	const { origin, rpID } = relyingParty(c);
	const { challenge } = await consume(c, userId, origin, intent(action, input), input.proof);
	const { response } = input.proof;
	if (typeof response.id !== 'string') throw invalid();
	const row = await c.env.db.prepare(`SELECT passkey_id AS passkeyId, public_key AS publicKey, counter,
		user_handle AS userHandle FROM api_key_passkey WHERE user_id = ? AND credential_id = ? AND origin = ?`)
		.bind(userId, response.id, origin).first();
	if (!row || (action === 'remove' && row.passkeyId === input.passkeyId)) throw invalid();
	if (response.response.userHandle != null && response.response.userHandle !== row.userHandle) throw invalid();
	const { authenticationInfo } = await verifyResponse(verifyAuthenticationResponse, {
		response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
		credential: { id: response.id, counter: row.counter, publicKey: isoBase64URL.toBuffer(row.publicKey) },
	});
	const updated = await c.env.db.prepare(`UPDATE api_key_passkey SET counter = ?, last_used_at = ?
		WHERE passkey_id = ? AND user_id = ? AND counter = ? RETURNING passkey_id`)
		.bind(authenticationInfo.newCounter, Date.now(), row.passkeyId, userId, row.counter).first();
	if (!updated) throw invalid();
	return row.passkeyId;
}

async function registerOptions(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	const existing = await credentials(c, userId, origin);
	let approvedBy = null;
	if (existing.length) {
		approvedBy = await verify(c, userId, 'add', input);
	} else {
		await userService.verifyOwnerPassword(c, userId, input.password);
	}
	const options = await generateRegistrationOptions({
		rpName: 'K-Mail', rpID, userName: c.env.admin, userDisplayName: c.env.admin,
		userID: existing.length ? isoBase64URL.toBuffer(existing[0].userHandle) : undefined,
		timeout: TTL, attestationType: 'none', supportedAlgorithmIDs: ALGORITHMS,
		authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
		excludeCredentials: existing.map(({ id }) => ({ id })),
	});
	return remember(c, userId, origin, ['register', name], options, approvedBy);
}

async function register(c, userId, input) {
	const { origin, rpID } = relyingParty(c);
	const name = deviceName(input);
	const request = await consume(c, userId, origin, ['register', name], input.proof);
	const { response } = input.proof;
	const { registrationInfo } = await verifyResponse(verifyRegistrationResponse, {
		response, expectedChallenge: request.challenge, expectedOrigin: origin, expectedRPID: rpID,
		requireUserPresence: true, supportedAlgorithmIDs: ALGORITHMS,
	});
	const { credential } = registrationInfo;
	if (!request.userHandle || credential.id !== response.id) throw invalid();
	// 密码只允许绑定第一把。已有凭证时必须由仍然有效的 Passkey 授权，防止并发首绑或重绑。
	const inserted = await c.env.db.prepare(`INSERT OR IGNORE INTO api_key_passkey
		(passkey_id, user_id, name, origin, user_handle, credential_id, public_key, counter, created_at)
		SELECT ?, user_id, ?, ?, ?, ?, ?, ?, ? FROM user
		WHERE user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0
		AND ((? IS NULL AND NOT EXISTS (SELECT 1 FROM api_key_passkey WHERE user_id = ?))
			OR EXISTS (SELECT 1 FROM api_key_passkey WHERE passkey_id = ? AND user_id = ? AND origin = ?))
		RETURNING passkey_id`)
		.bind(crypto.randomUUID(), name, origin, request.userHandle, credential.id,
			isoBase64URL.fromBuffer(credential.publicKey), credential.counter, Date.now(), userId, c.env.admin,
			request.approvedBy, userId, request.approvedBy, userId, origin).first();
	if (!inserted) throw changed();
	return list(c, userId);
}

async function remove(c, userId, input) {
	if (typeof input?.passkeyId !== 'string') throw invalid();
	const approver = await verify(c, userId, 'remove', input);
	const removed = await c.env.db.prepare(`DELETE FROM api_key_passkey
		WHERE user_id = ? AND passkey_id = ? AND passkey_id <> ?
		AND EXISTS (SELECT 1 FROM api_key_passkey WHERE user_id = ? AND passkey_id = ?)
		RETURNING passkey_id`).bind(userId, input.passkeyId, approver, userId, approver).first();
	if (!removed) throw changed();
	return list(c, userId);
}

export default { list, options, verify, registerOptions, register, remove };
