import { DurableObject } from 'cloudflare:workers';
import { isRevoked } from '../security/session-revocation';
import { CLOSE_REVOKED, SESSION_HEADER } from './notify';

// 每个用户一个实例（按 userId 命名），全部邮件共用 ALL_EMAIL_HUB。
// 使用 Hibernation WebSocket：空闲可休眠，连接仍保持。
export class MailHub extends DurableObject {

	// 接受浏览器的 WebSocket 升级，接入当前 hub。
	async fetch(request) {
		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
			return new Response('Expected WebSocket upgrade', { status: 426 });
		}

		const tag = request.headers.get(SESSION_HEADER);
		if (!tag || !/^[1-9]\d*:[0-9a-f]{64}$/.test(tag)) return new Response(null, { status: 403 });
		const [userId, id] = tag.split(':');
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], [tag]);
		// 先加入可被撤销的集合，再复核握手途中发生的登出。通过前不交出客户端连接。
		try {
			if (await isRevoked(this.env, Number(userId), id) || pair[1].readyState !== WebSocket.OPEN) {
				pair[1].close(CLOSE_REVOKED, 'Signed out');
				return new Response(null, { status: 403 });
			}
		} catch (error) {
			pair[1].close(1011, 'Session check failed');
			throw error;
		}
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async disconnectSessions(tags) {
		const removed = new Set(tags);
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			const [tag] = this.ctx.getTags(socket);
			// 旧版没有标记，无法判断归属。让旧连接自动重连并重新鉴权，不登出无关账号。
			if (!tag) socket.close(1012, 'Please reconnect');
			else if (removed.has(tag)) {
				// 某些客户端在等待关闭握手结束时会延迟触发 onclose。
				try {
					socket.send(JSON.stringify({ type: 'session_revoked' }));
				} catch {
					// 即使传输失败，仍关闭服务端连接。
				}
				socket.close(CLOSE_REVOKED, 'Signed out');
			}
		}
	}

	// 向本 hub 上所有连接推送新邮件摘要。出站消息不计请求。
	async notify(payload) {
		const message = JSON.stringify(payload);
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			try {
				socket.send(message);
			} catch {
				socket.close(1011, 'Delivery failed');
			}
		}
	}

	// 处理客户端心跳：ping / { type: 'ping' } 回 pong，避免中间代理掐线。
	async webSocketMessage(socket, message) {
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
