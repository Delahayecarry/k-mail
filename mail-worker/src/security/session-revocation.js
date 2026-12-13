import constant from '../const/constant';
import { sessionId } from './session-id';

// KV 跨节点可读到旧列表。撤销先写 D1，鉴权与每次 KV 续期均检查，避免旧请求恢复已退出的会话。
export async function ensureRevocations(env) {
	await env.db.prepare(`CREATE TABLE IF NOT EXISTS session_revocation (
		user_id INTEGER NOT NULL, session_id TEXT NOT NULL, revoked_at INTEGER NOT NULL,
		PRIMARY KEY (user_id, session_id)
	)`).run();
	await env.db.prepare('CREATE INDEX IF NOT EXISTS idx_session_revocation_time ON session_revocation(revoked_at)').run();
}

async function revokedIds(env, userId, ids) {
	const query = () => env.db.prepare(`SELECT session_id FROM session_revocation
		WHERE user_id = ? AND session_id IN (SELECT value FROM json_each(?))`)
		.bind(userId, JSON.stringify(ids)).all();
	const { results } = await query().catch(async error => {
		// 旧站首次访问才补表，其他数据库错误不能放行会话。
		if (!error.message?.includes('no such table: session_revocation')) throw error;
		await ensureRevocations(env);
		return query();
	});
	return new Set(results.map(row => row.session_id));
}

export async function isRevoked(env, userId, id) {
	return (await revokedIds(env, userId, [id])).has(id);
}

export async function activeSessions(env, userId, tokens) {
	const ids = await Promise.all(tokens.map(sessionId));
	const revoked = await revokedIds(env, userId, ids);
	const active = new Map();
	tokens.forEach((token, index) => {
		if (!revoked.has(ids[index])) active.set(token, ids[index]);
	});
	return active;
}

// 调用方已核对目标属于本人。操作人或任一目标已被并发撤销时，整批不写入。
export async function recordRevocations(env, user, actorId, ids) {
	const result = await env.db.prepare(`INSERT INTO session_revocation (user_id, session_id, revoked_at)
		SELECT ?, value, ? FROM json_each(?)
		WHERE EXISTS (SELECT 1 FROM user WHERE user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0)
		AND NOT EXISTS (SELECT 1 FROM session_revocation WHERE user_id = ?
			AND session_id IN (SELECT value FROM json_each(?)))`)
		.bind(user.userId, Date.now(), JSON.stringify(ids), user.userId, user.email,
			user.userId, JSON.stringify([actorId, ...ids])).run();
	return result.meta.changes === ids.length;
}

export async function cleanupRevocations(env) {
	await ensureRevocations(env);
	// 保留两个 KV 有效期，覆盖撤销前已发起但稍后才完成的写入。
	await env.db.prepare('DELETE FROM session_revocation WHERE revoked_at < ?')
		.bind(Date.now() - 2 * constant.TOKEN_EXPIRE * 1000).run();
}
