import { canWatchAllEmail, getWsSession, hasValidWsOrigin } from './auth';
import { ALL_EMAIL_HUB, CLOSE_REVOKED, SESSION_HEADER, sessionTag } from './notify';
import { sessionId } from '../security/session-id';
import constant from '../const/constant';

// 鉴权失败用 WebSocket 关闭码 4401，前端可据此停止重连（浏览器读不到握手阶段的 HTTP 401）。
const CLOSE_UNAUTHORIZED = 4401;

// Worker 入口：先完成 Upgrade，再校验 Origin / 登录态 / 全部邮件权限。
// 失败则发错误信息并以 4401 关闭；成功则转到对应 Durable Object。
// scope=inbox（默认）→ 用户自己的 hub；scope=all-email → 全部邮件共享 hub。
export async function handleWsUpgrade(request, env) {
	if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
		return new Response('Expected WebSocket upgrade', { status: 426 });
	}

	if (!env.ws) {
		return new Response('WebSocket unavailable', { status: 503 });
	}

	const url = new URL(request.url);
	const token = url.searchParams.get('token') || request.headers.get(constant.TOKEN_HEADER);
	const session = await getWsSession(env, token);
	const user = session?.user;
	const scope = url.searchParams.get('scope') || 'inbox';

	// Origin 不合法、未登录、无全部邮件权限，一律按 401 用 4401 关掉。
	if (!hasValidWsOrigin(request) || !user?.userId) {
		return rejectUnauthorized();
	}
	if (scope === 'all-email' && !await canWatchAllEmail(env, user)) {
		return rejectUnauthorized();
	}

	const hubName = scope === 'all-email' ? ALL_EMAIL_HUB : String(user.userId);
	const stub = env.ws.getByName(hubName);
	// 只把已验证的会话标记传给 hub，客户端请求中的同名头、JWT 和查询参数不转发。
	const tag = sessionTag(user.userId, await sessionId(session.token));
	const response = await stub.fetch('https://mail-ws/connect', {
		headers: { Upgrade: 'websocket', [SESSION_HEADER]: tag }
	});
	return response.status === 403 ? rejectUnauthorized(CLOSE_REVOKED) : response;
}

// 先 Upgrade 再告诉客户端失败，区分未获授权与已撤销的会话。
function rejectUnauthorized(code = CLOSE_UNAUTHORIZED) {
	const pair = new WebSocketPair();
	const client = pair[0];
	const server = pair[1];
	server.accept();
	try {
		server.send(JSON.stringify(code === CLOSE_REVOKED ? { type: 'session_revoked' } : { type: 'error', code: 401 }));
	} catch {
		// ignore
	}
	server.close(code, 'Unauthorized');
	return new Response(null, { status: 101, webSocket: client });
}
