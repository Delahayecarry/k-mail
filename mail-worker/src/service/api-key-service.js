import { API_KEY_DAYS, API_KEY_NAME_LENGTH, API_KEY_ROUTES, API_KEY_SCOPES } from '../../../shared/api-key-scopes.mts';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import userContext from '../security/user-context';
import { passkeySchema } from './api-key-passkey-service';
import passkeys from './user-passkey-service';

export const API_KEY_PREFIX = 'km_';
const routes = new Map(Object.entries(API_KEY_ROUTES).map(([scope, { method, path }]) => [`${method} ${path}`, scope]));
const columns = `key_id AS keyId, name, hint, scopes, version, paused, created_at AS createdAt,
	expires_at AS expiresAt, last_used_at AS lastUsedAt, revoked_at AS revokedAt`;
const activeOwner = 'user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0';
const ready = new WeakSet();

// 旧站首次进入管理页时补表。账号停用后再恢复，也不能让已发出的密钥重新生效。
async function ensure(c) {
	const db = c.env.db;
	if (ready.has(db)) return;
	const statements = [
		...passkeySchema,
		`CREATE TABLE IF NOT EXISTS api_key (
			key_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
			token_hash TEXT UNIQUE, hint TEXT NOT NULL, scopes TEXT NOT NULL,
			version INTEGER NOT NULL DEFAULT 1, paused INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL, expires_at INTEGER, last_used_at INTEGER, revoked_at INTEGER
		)`,
		`CREATE INDEX IF NOT EXISTS idx_api_key_owner ON api_key(user_id, created_at DESC)`,
		`CREATE TRIGGER IF NOT EXISTS api_key_disable_owner AFTER UPDATE OF status, is_del, email ON user
			WHEN NEW.status <> 0 OR NEW.is_del <> 0 OR NEW.email IS NOT OLD.email BEGIN
			UPDATE api_key SET revoked_at = unixepoch() * 1000, token_hash = NULL, version = version + 1
			WHERE user_id = OLD.user_id AND revoked_at IS NULL;
		END`,
		`CREATE TRIGGER IF NOT EXISTS api_key_delete_owner AFTER DELETE ON user BEGIN
			DELETE FROM api_key WHERE user_id = OLD.user_id;
		END`,
	];
	await db.batch(statements.map(sql => db.prepare(sql)));
	ready.add(db);
}

const denied = () => new BizError(t('unauthorized'), 403);
const invalid = () => new BizError(t('apiKeyInvalid'), 401);
const badInput = () => new BizError(t('apiKeyBadInput'), 400);
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const digest = async token => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

async function issue() {
	const token = API_KEY_PREFIX + hex(crypto.getRandomValues(new Uint8Array(32)));
	return { token, hash: await digest(token), hint: `${token.slice(0, 11)}…${token.slice(-4)}` };
}

// 管理操作只接受当前站长本人的网页登录会话，包括权限修改、轮换和撤销。
async function owner(c) {
	const user = userContext.getUser(c);
	if (c.get('apiKeyScopes') || !c.env.admin || user?.email !== c.env.admin) throw denied();
	const active = await c.env.db.prepare(`SELECT user_id FROM user WHERE ${activeOwner}`)
		.bind(user.userId, c.env.admin).first();
	if (!active) throw denied();
	await ensure(c);
	return user.userId;
}

function validScopes(scopes) {
	return Array.isArray(scopes) && scopes.length > 0 && scopes.length <= API_KEY_SCOPES.length
		&& new Set(scopes).size === scopes.length && scopes.every(scope => API_KEY_SCOPES.includes(scope));
}

function fields(input) {
	const name = typeof input?.name === 'string' ? input.name.trim() : '';
	if (!name || name.length > API_KEY_NAME_LENGTH || !validScopes(input.scopes)) throw badInput();
	return [name, JSON.stringify(input.scopes)];
}

function metadata(row) {
	return { ...row, scopes: JSON.parse(row.scopes), paused: Boolean(row.paused) };
}

async function list(c) {
	const userId = await owner(c);
	const { results } = await c.env.db.prepare(`SELECT ${columns} FROM api_key
		WHERE user_id = ? ORDER BY created_at DESC, key_id`).bind(userId).all();
	return results.map(metadata);
}

async function create(c, input) {
	const userId = await owner(c);
	const [name, scopes] = fields(input);
	if (!API_KEY_DAYS.includes(input.days)) throw badInput();
	const approvedBy = await passkeys.verify(c, userId, 'create', input);
	const { token, hash, hint } = await issue();
	const now = Date.now();
	const expires = input.days ? now + input.days * 86400_000 : null;
	// 签发和检查账号状态在同一语句内完成，避免并发停用账号后又写入新密钥。
	const row = await c.env.db.prepare(`INSERT INTO api_key
		(key_id, user_id, name, token_hash, hint, scopes, created_at, expires_at)
		SELECT ?, user_id, ?, ?, ?, ?, ?, ? FROM user WHERE ${activeOwner}
		AND EXISTS (SELECT 1 FROM user_passkey p WHERE p.user_id = user.user_id
			AND p.passkey_id = ? AND p.owner_email = user.email) RETURNING ${columns}`)
		.bind(crypto.randomUUID(), name, hash, hint, scopes, now, expires, userId, c.env.admin, approvedBy).first();
	if (!row) throw denied();
	return { key: metadata(row), token };
}

// 版本号防止旧页面覆盖新授权或连续轮换。只有撤销可作用于已过期的密钥。
async function change(c, action, input) {
	const userId = await owner(c);
	const keyId = input?.keyId;
	const version = Number(input?.version);
	if (typeof keyId !== 'string' || keyId.length !== 36 || !Number.isSafeInteger(version) || version < 1) throw badInput();

	let set, values, token, approvedBy;
	const now = Date.now();
	switch (action) {
		case 'update':
			set = 'name = ?, scopes = ?';
			values = fields(input);
			break;
		case 'setPaused':
			if (typeof input.paused !== 'boolean') throw badInput();
			set = 'paused = ?';
			values = [Number(input.paused)];
			break;
		case 'rotate': {
			approvedBy = await passkeys.verify(c, userId, 'rotate', input);
			const secret = await issue();
			token = secret.token;
			set = 'token_hash = ?, hint = ?, last_used_at = NULL';
			values = [secret.hash, secret.hint];
			break;
		}
		case 'revoke':
			set = 'revoked_at = ?, token_hash = NULL';
			values = [now];
			break;
		default:
			throw badInput();
	}

	// 只有轮换需要签发新令牌，签发时再次确认批准凭证尚未移除。
	const approval = action === 'rotate' ? `AND EXISTS (SELECT 1 FROM user_passkey p
		JOIN user u ON u.user_id = p.user_id AND u.email = p.owner_email
		WHERE p.passkey_id = ? AND p.user_id = api_key.user_id AND p.owner_email = ?
		AND u.status = 0 AND u.is_del = 0)` : '';
	const row = await c.env.db.prepare(`UPDATE api_key SET ${set}, version = version + 1
		WHERE key_id = ? AND user_id = ? AND version = ? AND revoked_at IS NULL
		AND (? = 'revoke' OR expires_at IS NULL OR expires_at > ?)
		AND (? <> 'rotate' OR paused = 0) ${approval} RETURNING ${columns}`)
		.bind(...values, keyId, userId, version, action, now, action, ...(approval ? [approvedBy, c.env.admin] : [])).first();
	if (!row) throw new BizError(t('apiKeyChanged'), 409);
	return token ? { key: metadata(row), token } : metadata(row);
}

// 每次请求查 D1，不缓存授权结果。只匹配完整的方法和路径，不继承站长的通配权限。
async function authenticate(c, token) {
	if (!/^km_[0-9a-f]{64}$/.test(token) || !c.env.admin) throw invalid();
	const now = Date.now();
	const hash = await digest(token);
	let row;
	try {
		row = await c.env.db.prepare(`SELECT k.scopes, k.last_used_at AS lastUsedAt, u.user_id AS userId, u.email
			FROM api_key k JOIN user u ON u.user_id = k.user_id
			WHERE k.token_hash = ? AND k.revoked_at IS NULL AND k.paused = 0
			AND (k.expires_at IS NULL OR k.expires_at > ?)
			AND u.email COLLATE BINARY = ? AND u.status = 0 AND u.is_del = 0`)
			.bind(hash, now, c.env.admin).first();
	} catch (err) {
		// 旧站尚未创建过密钥，匿名请求无需执行建表操作。
		if (err.message?.includes('no such table: api_key')) throw invalid();
		throw err;
	}
	if (!row) throw invalid();
	const scopes = JSON.parse(row.scopes);
	const scope = routes.get(`${c.req.method} ${c.req.path}`);
	if (!scope || !validScopes(scopes) || !scopes.includes(scope)) throw denied();

	// 最近使用精确到分钟；按当前摘要更新，旧请求不会写到已轮换的新密钥上。
	if (row.lastUsedAt == null || row.lastUsedAt <= now - 60_000) {
		await c.env.db.prepare(`UPDATE api_key SET last_used_at = ? WHERE token_hash = ?
			AND (last_used_at IS NULL OR last_used_at <= ?)`).bind(now, hash, now - 60_000).run();
	}
	c.set('apiKeyScopes', scopes);
	c.set('user', { userId: row.userId, email: row.email });
}

export default { ensure, owner, list, create, change, authenticate };
