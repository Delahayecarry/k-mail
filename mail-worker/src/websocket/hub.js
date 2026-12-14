import { DurableObject } from 'cloudflare:workers';
import { liveConnections, readSession } from '../security/session-revocation';
import { CLOSE_REVOKED, EXPIRY_HEADER, SESSION_HEADER, SESSION_PREFIX, sessionTag } from './notify';

// 休眠连接可能跨版本保留。旧会话在下一次活动时关闭，不再接收邮件通知。
function currentTag(ctx, socket, includePending = false) {
	const [tag] = ctx.getTags(socket);
	if (tag?.startsWith(SESSION_PREFIX)) {
		const state = socket.deserializeAttachment();
		// 正在等待握手复核的连接可以被撤销，但不能收到通知。
		if (!state) return includePending ? tag : null;
		if (state.expiresAt > Date.now()) return tag;
		closeSession(socket);
		return null;
	}
	socket.close(1012, 'Please reconnect');
	return null;
}

function closeSession(socket) {
	try {
		socket.send(JSON.stringify({ type: 'session_revoked' }));
	} catch {
		// 即使传输失败，仍关闭服务端连接。
	}
	socket.close(CLOSE_REVOKED, 'Signed out');
}

// 每个用户一个实例（按 userId 命名），全部邮件共用 ALL_EMAIL_HUB。
// 使用 Hibernation WebSocket：空闲可休眠，连接仍保持。
export class MailHub extends DurableObject {

	// 接受浏览器的 WebSocket 升级，接入当前 hub。
	async fetch(request) {
		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
			return new Response('Expected WebSocket upgrade', { status: 426 });
		}

		const tag = request.headers.get(SESSION_HEADER);
		const expiresAt = Number(request.headers.get(EXPIRY_HEADER));
		if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() ||
			!tag?.startsWith(SESSION_PREFIX) || !/^[1-9]\d*:[0-9a-f]{64}$/.test(tag.slice(SESSION_PREFIX.length))) {
			return new Response(null, { status: 403 });
		}
		const [, userId, id] = tag.split(':');
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [tag]);
		// 先加入可被撤销的集合，再复核握手途中发生的登出。通过前不交出客户端连接。
		try {
			const session = await readSession(this.env, Number(userId), id);
			if (!session || pair[1].readyState !== WebSocket.OPEN) {
				pair[1].close(CLOSE_REVOKED, 'Signed out');
				return new Response(null, { status: 403 });
			}
			pair[1].serializeAttachment({ expiresAt: Math.min(expiresAt, session.expiresAt) });
		} catch (error) {
			pair[1].close(1011, 'Session check failed');
			throw error;
		}
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async disconnectSessions(tags) {
		const removed = new Set(tags);
		this.#closeMatching(tag => removed.has(tag));
	}

	async disconnectUser(userId) {
		const prefix = sessionTag(userId, '');
		this.#closeMatching(tag => tag.startsWith(prefix));
	}

	#closeMatching(matches) {
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			const tag = currentTag(this.ctx, socket, true);
			if (tag && matches(tag)) closeSession(socket);
		}
	}

	// 向本 hub 上所有连接推送新邮件摘要。出站消息不计请求。
	async notify(payload) {
		const message = JSON.stringify(payload);
		const groups = new Map();
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			const tag = currentTag(this.ctx, socket);
			if (!tag) continue;
			if (!groups.has(tag)) groups.set(tag, []);
			groups.get(tag).push(socket);
		}
		const entries = [...groups];
		for (let i = 0; i < entries.length; i += 200) {
			const page = entries.slice(i, i + 200);
			const live = await liveConnections(this.env, page.map(([tag]) => {
				const [, userId, id] = tag.split(':');
				return [Number(userId), id];
			}));
			for (const [index, [, sockets]] of page.entries()) {
				for (const socket of sockets) {
					if (socket.readyState !== WebSocket.OPEN) continue;
					if (!live.has(index)) {
						closeSession(socket);
						continue;
					}
					try {
						socket.send(message);
					} catch {
						socket.close(1011, 'Delivery failed');
					}
				}
			}
		}
	}

	// 处理客户端心跳：ping / { type: 'ping' } 回 pong，避免中间代理掐线。
	async webSocketMessage(socket, message) {
		if (!currentTag(this.ctx, socket)) return;
		if (message === 'ping') {
			socket.send('pong');
			return;
		}
		if (typeof message !== 'string') {
			return;
		}
		try {
			const parsed = JSON.parse(message);
			if (parsed?.type === 'ping') {
				socket.send('pong');
			}
		} catch {
			// ignore malformed client frames
		}
	}

	// 客户端断开时关闭服务端套接字，便于对象休眠。
	async webSocketClose(socket) {
		socket.close();
	}
}
