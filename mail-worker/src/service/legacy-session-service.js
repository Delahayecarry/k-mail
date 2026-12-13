import constant from '../const/constant';
import reqUtils from '../utils/req-utils';

// 单独保存每个旧会话最近一次访问的信息，避免两端补录时相互覆盖或改写共享的 KV 令牌列表。
const ready = new WeakMap();
const cutoff = () => Date.now() - constant.TOKEN_EXPIRE * 1000;

async function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		const schema = [
			`CREATE TABLE IF NOT EXISTS legacy_session_device (
				user_id INTEGER NOT NULL, session_hash TEXT NOT NULL,
				device TEXT NOT NULL, os TEXT NOT NULL, browser TEXT NOT NULL, ip TEXT NOT NULL,
				login_at TEXT, observed_at INTEGER NOT NULL, PRIMARY KEY (user_id, session_hash)
			)`,
			'CREATE INDEX IF NOT EXISTS idx_legacy_session_observed ON legacy_session_device(observed_at)',
			`CREATE TRIGGER IF NOT EXISTS legacy_session_reset AFTER UPDATE OF status, is_del, email, password ON user
				WHEN NEW.status <> 0 OR NEW.is_del <> 0 OR NEW.email IS NOT OLD.email OR NEW.password IS NOT OLD.password
				BEGIN DELETE FROM legacy_session_device WHERE user_id = OLD.user_id; END`,
			`CREATE TRIGGER IF NOT EXISTS legacy_session_delete AFTER DELETE ON user
				BEGIN DELETE FROM legacy_session_device WHERE user_id = OLD.user_id; END`
		];
		ready.set(db, db.batch(schema.map(sql => db.prepare(sql))).catch(error => {
			ready.delete(db);
			throw error;
		}));
	}
	await ready.get(db);
}

async function digest(token) {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

async function observe(c) {
	const session = c.get('session');
	if (!session || c.get('apiKeyScopes')) return;
	const { token, iat, authInfo } = session;
	if (authInfo.sessions?.[token]) return;
	const { userId, email } = authInfo.user;
	const { device, os, browser } = reqUtils.getUserAgent(c);
	const ip = reqUtils.sessionIp(c);
	if (!device && !os && !browser && !ip) return;
	const loginAt = iat ? new Date(iat * 1000).toISOString() : null;
	const now = Date.now();
	await ensure(c);
	await c.env.db.prepare(`INSERT INTO legacy_session_device
		(user_id, session_hash, device, os, browser, ip, login_at, observed_at)
		SELECT user_id, ?, ?, ?, ?, ?, ?, ? FROM user
		WHERE user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0
		ON CONFLICT (user_id, session_hash) DO UPDATE SET
			device = excluded.device, os = excluded.os, browser = excluded.browser,
			ip = excluded.ip, observed_at = excluded.observed_at
		WHERE excluded.observed_at >= legacy_session_device.observed_at`)
		.bind(await digest(token), device, os, browser, ip, loginAt, now, userId, email).run();
}

// 只查当前账号在 KV 仍有效、且缺少登录快照的会话。摘要只用来匹配，不能参与鉴权或返回前端。
async function list(c, authInfo) {
	const tokens = authInfo.tokens.filter(token => !authInfo.sessions?.[token]);
	const visits = new Map();
	if (!tokens.length) return visits;
	await observe(c);
	await ensure(c);
	const tokenByHash = new Map(await Promise.all(tokens.map(async token => [await digest(token), token])));
	const { results } = await c.env.db.prepare(`SELECT session_hash, device, os, browser, ip, login_at, observed_at
		FROM legacy_session_device WHERE user_id = ? AND observed_at > ?
		AND session_hash IN (SELECT value FROM json_each(?))`)
		.bind(authInfo.user.userId, cutoff(), JSON.stringify([...tokenByHash.keys()])).all();
	for (const row of results) {
		visits.set(tokenByHash.get(row.session_hash), {
			device: row.device, os: row.os, browser: row.browser, ip: row.ip,
			loginAt: row.login_at, observedAt: new Date(row.observed_at).toISOString()
		});
	}
	return visits;
}

async function remove(c, userId, tokens) {
	if (!tokens.length) return;
	try {
		await ensure(c);
		const hashes = await Promise.all(tokens.map(digest));
		await c.env.db.prepare(`DELETE FROM legacy_session_device WHERE user_id = ?
			AND session_hash IN (SELECT value FROM json_each(?))`).bind(userId, JSON.stringify(hashes)).run();
	} catch {
		// KV 已撤销的会话不会再次列出，清理失败由到期任务兜底。
		console.warn('Unable to remove legacy session details');
	}
}

async function cleanup(c) {
	await ensure(c);
	await c.env.db.prepare('DELETE FROM legacy_session_device WHERE observed_at <= ?').bind(cutoff()).run();
}

export default { ensure, observe, list, remove, cleanup };
