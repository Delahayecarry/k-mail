import constant from '../const/constant';
import KvConst from '../const/kv-const';
import { sessionId } from './session-id';
import { legacyHash } from '../service/legacy-session-service';

const MAX_SESSIONS = 11;
const ready = new WeakMap();

// 所有读取共用这个条件：s 为会话，u 为账号。旧版 D1 撤销记录在迁移期仍然有效。
const liveSession = `u.status = 0 AND u.is_del = 0 AND s.gen = ? AND s.expires_at > ?
	AND NOT EXISTS (SELECT 1 FROM session_revocation r WHERE r.user_id = s.user_id AND r.session_id = s.session_id)`;

// D1 每台设备一行，只保存不可用于登录的摘要。版本行也标记该账号已经完成 KV 迁移，
// 即便最后一台设备已退出，也不能从滞后的 KV 副本重新导入。
export async function ensureRevocations(env) {
	const { db } = env;
	if (!ready.has(db)) {
		const schema = [
			`CREATE TABLE IF NOT EXISTS session_revocation (
				user_id INTEGER NOT NULL, session_id TEXT NOT NULL, revoked_at INTEGER NOT NULL,
				PRIMARY KEY (user_id, session_id))`,
			'CREATE INDEX IF NOT EXISTS idx_session_revocation_time ON session_revocation(revoked_at)',
			'CREATE TABLE IF NOT EXISTS session_account (user_id INTEGER PRIMARY KEY, version INTEGER NOT NULL)',
			`CREATE TABLE IF NOT EXISTS web_session (
				user_id INTEGER NOT NULL, session_id TEXT NOT NULL, gen INTEGER NOT NULL,
				expires_at INTEGER NOT NULL, details TEXT, legacy_hash TEXT,
				PRIMARY KEY (user_id, session_id))`,
			'CREATE INDEX IF NOT EXISTS idx_web_session_expiry ON web_session(expires_at)',
			// 滚动部署期间旧 Worker 仍然读取 KV，保留它能识别的撤销记录。
			`CREATE TRIGGER IF NOT EXISTS web_session_revoke AFTER DELETE ON web_session
				WHEN OLD.expires_at > unixepoch() * 1000 BEGIN
					INSERT OR IGNORE INTO session_revocation VALUES (OLD.user_id, OLD.session_id, unixepoch() * 1000);
				END`,
			`CREATE TRIGGER IF NOT EXISTS session_account_change AFTER UPDATE OF status, is_del, email ON user
				WHEN NEW.status IS NOT OLD.status OR NEW.is_del IS NOT OLD.is_del OR NEW.email IS NOT OLD.email
				BEGIN
					INSERT INTO session_account VALUES (OLD.user_id, 1)
						ON CONFLICT(user_id) DO UPDATE SET version = version + 1;
					DELETE FROM web_session WHERE user_id = OLD.user_id;
				END`,
			`CREATE TRIGGER IF NOT EXISTS session_account_delete AFTER DELETE ON user BEGIN
				DELETE FROM web_session WHERE user_id = OLD.user_id;
				DELETE FROM session_account WHERE user_id = OLD.user_id;
			END`
		];
		ready.set(db, db.batch(schema.map(sql => db.prepare(sql))).catch(error => {
			ready.delete(db);
			throw error;
		}));
	}
	await ready.get(db);
}

// 仅首次访问旧账号读取一次 KV。导入和标记在同一事务内，两个并发请求不会重复导入。
async function migrate(env, userId, email, requestedId) {
	const { db } = env;
	const old = await env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });
	const valid = old?.user?.userId === userId && old.user.email === email && Array.isArray(old.tokens);
	const tokens = valid ? old.tokens.filter(token => typeof token === 'string' && token).slice(-MAX_SESSIONS) : [];
	const now = Date.now();
	const refreshed = Date.parse(old?.refreshTime);
	const expires = (Number.isFinite(refreshed) ? Math.min(now, refreshed) : now) + constant.TOKEN_EXPIRE * 1000;
	const entries = await Promise.all(tokens.map(async token => ({
		id: await sessionId(token), details: old.sessions?.[token] ?? null,
		hash: old.sessions?.[token] ? null : await legacyHash(token)
	})));
	if (requestedId && !entries.some(entry => entry.id === requestedId)) return;
	await db.batch([
		db.prepare(`INSERT OR IGNORE INTO web_session (user_id, session_id, gen, expires_at, details, legacy_hash)
			SELECT u.user_id, json_extract(j.value, '$.id'), ?, ?, json_extract(j.value, '$.details'), json_extract(j.value, '$.hash')
			FROM user u, json_each(?) j WHERE u.user_id = ? AND u.email COLLATE BINARY = ?
			AND u.status = 0 AND u.is_del = 0 AND NOT EXISTS (SELECT 1 FROM session_account WHERE user_id = u.user_id)
			AND NOT EXISTS (SELECT 1 FROM session_revocation r WHERE r.user_id = u.user_id AND r.session_id = json_extract(j.value, '$.id'))
			ORDER BY j.key`).bind(constant.AUTH_GEN, expires, JSON.stringify(entries), userId, email),
		db.prepare(`INSERT OR IGNORE INTO session_account SELECT user_id, 1 FROM user
			WHERE user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0`).bind(userId, email)
	]);
}

async function withSchema(env, query) {
	try {
		return await query();
	} catch (error) {
		if (!/no such table: (?:web_session|session_account|session_revocation)\b/.test(error.message)) throw error;
		await ensureRevocations(env);
		return query();
	}
}

// HTTP、可选登录态、WebSocket 握手使用同一条查询。没有有效行时绝不依赖 KV 放行。
export async function readSession(env, userId, id, allowMigration = false) {
	const query = () => env.db.prepare(`SELECT u.email, u.active_time AS activeTime, a.version,
			s.expires_at AS expiresAt, s.legacy_hash AS legacyHash
		FROM user u LEFT JOIN session_account a ON a.user_id = u.user_id
		LEFT JOIN web_session s ON s.user_id = u.user_id AND s.session_id = ? AND ${liveSession}
		WHERE u.user_id = ? AND u.status = 0 AND u.is_del = 0`)
		.bind(id, constant.AUTH_GEN, Date.now(), userId).first();
	let row = await withSchema(env, query);
	if (allowMigration && row && !row.version) {
		await migrate(env, userId, row.email, id);
		row = await query();
	}
	return row?.version && row.expiresAt ? row : null;
}

export async function sessionVersion(env, user) {
	const query = () => env.db.prepare('SELECT version FROM session_account WHERE user_id = ?').bind(user.userId).first();
	let row = await withSchema(env, query);
	if (!row) {
		await migrate(env, user.userId, user.email);
		row = await query();
	}
	return row?.version;
}

// 签发、检查凭证是否仍有效、淘汰最旧设备不可交错；不再回写整个用户的令牌列表。
export async function insertSession(env, user, version, id, expiresAt, details, passkeyId) {
	if (!version) return null;
	const { db } = env;
	// 签名验证与会话写入之间也可能发生凭证撤销。密码和 OAuth 登录不依赖凭证表。
	const keyCheck = passkeyId ? `AND EXISTS (SELECT 1 FROM user_passkey WHERE user_id = u.user_id AND passkey_id = ?)` : '';
	const [added, removed] = await db.batch([
		db.prepare(`INSERT INTO web_session (user_id, session_id, gen, expires_at, details)
			SELECT u.user_id, ?, ?, ?, ? FROM user u JOIN session_account a ON a.user_id = u.user_id
			WHERE u.user_id = ? AND u.email COLLATE BINARY = ? AND u.status = 0 AND u.is_del = 0
			AND a.version = ? AND u.password = ? ${keyCheck} RETURNING session_id`)
			.bind(id, constant.AUTH_GEN, expiresAt, JSON.stringify(details), user.userId, user.email, version, user.password,
				...(passkeyId ? [passkeyId] : [])),
		db.prepare(`DELETE FROM web_session WHERE user_id = ? AND rowid NOT IN (
			SELECT rowid FROM web_session WHERE user_id = ? AND gen = ? AND expires_at > ?
			ORDER BY rowid DESC LIMIT ?) RETURNING session_id`)
			.bind(user.userId, user.userId, constant.AUTH_GEN, Date.now(), MAX_SESSIONS)
	]);
	return added.results.length ? removed.results.map(row => row.session_id) : null;
}

// 仅续期仍存在的当前设备。并发请求共用第一次续期的截止时间，过期或已退出时绝不重新插入。
export async function renewSession(env, session) {
	const now = Date.now();
	const expiresAt = (Math.floor(now / 1000) + constant.TOKEN_EXPIRE) * 1000;
	const row = await env.db.prepare(`UPDATE web_session SET expires_at = CASE WHEN expires_at = ? THEN ? ELSE expires_at END
		WHERE user_id = ? AND session_id = ? AND EXISTS (
			SELECT 1 FROM web_session s JOIN user u ON u.user_id = s.user_id
			JOIN session_account a ON a.user_id = u.user_id
			WHERE s.user_id = ? AND s.session_id = ? AND a.version = ? AND ${liveSession}
		) RETURNING expires_at`).bind(session.exp * 1000, expiresAt, session.user.userId, session.id,
			session.user.userId, session.id, session.version, constant.AUTH_GEN, now).first();
	return row?.expires_at;
}

export async function activeSessions(env, userId) {
	const { results } = await env.db.prepare(`SELECT s.session_id AS sessionId, s.details, s.legacy_hash AS legacyHash
		FROM web_session s JOIN user u ON u.user_id = s.user_id
		WHERE s.user_id = ? AND ${liveSession}
		ORDER BY s.rowid DESC`).bind(userId, constant.AUTH_GEN, Date.now()).all();
	return results;
}

// 同一 hub 的多个标签页按会话合并，在发出通知前批量复核，覆盖断开 RPC 失败的情况。
export async function liveConnections(env, sessions) {
	const { results } = await env.db.prepare(`SELECT j.key AS idx FROM json_each(?) j
		CROSS JOIN web_session s ON s.user_id = json_extract(j.value, '$[0]') AND s.session_id = json_extract(j.value, '$[1]')
		JOIN user u ON u.user_id = s.user_id WHERE ${liveSession}`)
		.bind(JSON.stringify(sessions), constant.AUTH_GEN, Date.now()).all();
	return new Set(results.map(row => row.idx));
}

// 只允许活跃操作人撤销本人仍在线的设备，任一目标已变化时整批不执行。
export async function recordRevocations(env, session, ids) {
	const { user, id, version } = session;
	const required = [...new Set([id, ...ids])];
	const result = await env.db.prepare(`DELETE FROM web_session WHERE user_id = ?
		AND session_id IN (SELECT value FROM json_each(?))
		AND (SELECT COUNT(*) FROM web_session s JOIN session_account a ON a.user_id = s.user_id
			JOIN user u ON u.user_id = s.user_id WHERE s.user_id = ? AND a.version = ? AND ${liveSession}
			AND s.session_id IN (SELECT value FROM json_each(?))) = ?
		RETURNING legacy_hash`).bind(user.userId, JSON.stringify(ids), user.userId, version, constant.AUTH_GEN,
			Date.now(), JSON.stringify(required), required.length).all();
	return result.results;
}

export async function cleanupRevocations(env) {
	await ensureRevocations(env);
	await env.db.batch([
		env.db.prepare('DELETE FROM web_session WHERE expires_at <= ?').bind(Date.now()),
		env.db.prepare('DELETE FROM session_revocation WHERE revoked_at < ?')
			.bind(Date.now() - 2 * constant.TOKEN_EXPIRE * 1000)
	]);
}
