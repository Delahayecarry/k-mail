import constant from '../const/constant';

// 全部邮件页共用的 Durable Object 名；个人收件箱用 userId。
export const ALL_EMAIL_HUB = 'all-email';
export const SESSION_HEADER = 'X-Mail-Session';
export const EXPIRY_HEADER = 'X-Mail-Session-Expires';
export const CLOSE_REVOKED = 4403;
export const SESSION_PREFIX = `d1-v${constant.AUTH_GEN}:`;
export const sessionTag = (userId, id) => `${SESSION_PREFIX}${userId}:${id}`;

// 两个通道独立清理。撤销已生效，即使某个 hub 不可用也不应导致登出失败。
export async function disconnectSessions(env, userId, sessionIds) {
	if (!env?.ws || !sessionIds.length) return;
	const tags = sessionIds.map(id => sessionTag(userId, id));
	await disconnect(env, userId, tags);
}

export async function disconnectUser(env, userId) {
	if (env?.ws) await disconnect(env, userId, null);
}

async function disconnect(env, userId, tags) {
	await Promise.all([String(userId), ALL_EMAIL_HUB].map(async name => {
		try {
			const hub = env.ws.getByName(name);
			if (tags) await hub.disconnectSessions(tags);
			else await hub.disconnectUser(userId);
		} catch {
			console.warn('Unable to disconnect signed-out WebSockets');
		}
	}));
}

// 新邮件入库后推送：有 userId 则通知该用户收件箱；始终通知全部邮件通道。
// 无人收件时 userId 为 0，没有个人收件箱，只推全部邮件。
// 失败不影响收信，用 waitUntil 挂到当前 Worker 生命周期。
export function notifyMailWs(env, ctx, emailRow) {
	if (!env?.ws) {
		return;
	}

	const payload = {
		type: 'new_message',
		emailId: emailRow?.emailId,
		accountId: emailRow?.accountId,
		userId: emailRow?.userId || 0
	};

	const tasks = [];
	if (emailRow?.userId) {
		tasks.push(env.ws.getByName(String(emailRow.userId)).notify(payload));
	}
	tasks.push(env.ws.getByName(ALL_EMAIL_HUB).notify(payload));

	const task = Promise.all(tasks).catch(err => {
		console.error('ws notify failed', err);
	});

	if (ctx && typeof ctx.waitUntil === 'function') {
		ctx.waitUntil(task);
	} else {
		void task;
	}
}

// Hono 请求里取 executionCtx 再推送（站内互发走 HTTP，没有独立的 email handler ctx）。
export function notifyMailWsFromContext(c, emailRow) {
	let ctx;
	try {
		ctx = c.executionCtx;
	} catch {
		ctx = undefined;
	}
	notifyMailWs(c.env, ctx, emailRow);
}
