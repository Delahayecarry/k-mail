import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import KvConst from '../src/const/kv-const';
import { sessionId } from '../src/security/session-id';
import { disconnectSessions, sessionTag } from '../src/websocket/notify';

// 在 workerd 内直接接受 WebSocket，检查休眠标签、RPC 与关闭码，不依赖代理的 TCP 关闭超时。
const wranglerRequire = createRequire(createRequire(import.meta.url).resolve('wrangler'));
const { build } = wranglerRequire('esbuild');
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare');
const env = { admin: 'admin@example.com', jwt_secret: crypto.randomUUID() };
let worker;

beforeAll(async () => {
	const { outputFiles } = await build({
		bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'],
		stdin: {
			resolveDir: import.meta.dirname,
			contents: `
				import { MailHub } from '../src/websocket/hub';
				import { handleWsUpgrade } from '../src/websocket/connect';
				import { disconnectSessions, disconnectUser, SESSION_HEADER, sessionTag } from '../src/websocket/notify';
				import { sessionId } from '../src/security/session-id';
				import jwtUtils from '../src/utils/jwt-utils';
				import constant from '../src/const/constant';

				export class TestHub extends MailHub {
					async fetch(request) {
						if (request.url.endsWith('/legacy') || request.url.endsWith('/old-tag')) {
							const pair = new WebSocketPair();
							const tags = request.url.endsWith('/old-tag') ? ['1:' + await sessionId('remote')] : [];
							this.ctx.acceptWebSocket(pair[1], tags);
							return new Response(null, { status: 101, webSocket: pair[0] });
						}
						if (request.headers.has('Authorization') || new URL(request.url).search) throw Error('credential forwarded');
						// 在 Worker 已验签、hub 尚未接受连接时撤销。
						const id = await sessionId('racing');
						if (request.headers.get(SESSION_HEADER) === sessionTag(1, id)) {
							await this.env.db.prepare('INSERT INTO session_revocation VALUES (1, ?, ?)').bind(id, Date.now()).run();
						}
						return super.fetch(request);
					}
				}

				function listen({ webSocket: socket }) {
					const closed = new Promise(resolve => socket.addEventListener('close', e => {
						socket.close();
						resolve(e.code);
					}));
					const message = () => new Promise(resolve =>
						socket.addEventListener('message', e => resolve(e.data), { once: true }));
					socket.accept();
					const ping = () => { const reply = message(); socket.send('ping'); return reply; };
					return { closed, message, ping, socket };
				}

				export default {
					async fetch(req, env) {
						const connect = async (token, scope = 'inbox') => {
							const jwt = await jwtUtils.generateToken({ env }, { userId: 1, gen: constant.AUTH_GEN, token });
							const request = new Request('https://mail.example.com/realtime?scope=' + scope, {
								headers: { Upgrade: 'websocket', Authorization: jwt, [SESSION_HEADER]: '1:' + await sessionId('local') }
							});
							return listen(await handleWsUpgrade(request, env));
						};
						if (req.url.endsWith('/race')) {
							return Response.json([await (await connect('racing')).closed, await (await connect('racing')).closed]);
						}
						if (req.url.endsWith('/account')) {
							const inbox = await connect('local');
							const all = await connect('remote', 'all-email');
							await disconnectUser(env, 1);
							return Response.json(await Promise.all([inbox.closed, all.closed]));
						}
						if (req.url.endsWith('/missed')) {
							const hub = env.ws.getByName('all-email');
							const old = await connect('missed', 'all-email');
							const active = await connect('local', 'all-email');
							const messages = Promise.all([old.message(), active.message()]);
							await env.db.prepare('DELETE FROM web_session WHERE session_id = ?').bind(await sessionId('missed')).run();
							await hub.notify({ type: 'test' });
							active.socket.close();
							return Response.json([await messages, await old.closed]);
						}
						if (req.url.endsWith('/generation')) {
							const hub = env.ws.getByName('all-email');
							const old = listen(await hub.fetch('https://mail-ws/old-tag', { headers: { Upgrade: 'websocket' } }));
							const first = Promise.race([old.closed, old.message()]);
							const current = await connect('local', 'all-email');
							const received = current.message();
							await hub.notify({ type: 'test' });
							const result = [await first, await received];
							current.socket.close();
							return Response.json(result);
						}
						const id = await sessionId('remote');
						const local = await connect('local');
						const inbox = await connect('remote');
						const all = await connect('remote', 'all-email');
						await disconnectSessions(env, 2, [id]);
						const before = await all.ping();
						const legacy = listen(await env.ws.getByName('all-email').fetch('https://mail-ws/legacy', {
							headers: { Upgrade: 'websocket' }
						}));
						const messages = Promise.all([inbox.message(), all.message()]);
						await disconnectSessions(env, 1, [id]);
						const after = await local.ping();
						local.socket.close();
						return Response.json({
							before, after, messages: await messages,
							closed: await Promise.all([inbox.closed, all.closed, legacy.closed])
						});
					}
				};
			`
		}
	});
	worker = new Miniflare(convertV4MiniflareOptions({
		script: outputFiles[0].text, modules: true, cf: false, compatibilityDate: '2025-06-04',
		bindings: env, kvNamespaces: ['kv'], d1Databases: ['db'],
		durableObjects: { ws: { className: 'TestHub', useSQLite: true } }
	}));
	await worker.ready;
	const db = await worker.getD1Database('db');
	await db.prepare(`CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, active_time TEXT,
		status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0)`).run();
	await db.prepare('INSERT INTO user(user_id,email) VALUES (1,?)').bind(env.admin).run();
	const kv = await worker.getKVNamespace('kv');
	await kv.put(KvConst.AUTH_INFO + 1, JSON.stringify({
		tokens: ['local', 'remote', 'racing', 'missed'], user: { userId: 1, email: env.admin }
	}));
}, 30_000);

afterAll(async () => { await worker?.dispose(); });

it('只关闭同一账号目标会话的个人和全部邮件连接，未标记的旧连接重新鉴权', async () => {
	const response = await worker.dispatchFetch('https://mail.example.com/revoke');
	const event = JSON.stringify({ type: 'session_revoked' });
	expect(await response.json()).toEqual({
		before: 'pong', after: 'pong', messages: [event, event], closed: [4403, 4403, 1012]
	});
});

it('握手中的撤销令连接立即关闭，带旧令牌重连也会被拒绝', async () => {
	const response = await worker.dispatchFetch('https://mail.example.com/race');
	expect(await response.json()).toEqual([4403, 4401]);
});

it('账号停用时关闭该账号的个人及全部邮件通道', async () => {
	const response = await worker.dispatchFetch('https://mail.example.com/account');
	expect(await response.json()).toEqual([4403, 4403]);
});

it('漏掉断开 RPC 的会话在推送前被关闭，其他会话照常收信', async () => {
	const response = await worker.dispatchFetch('https://mail.example.com/missed');
	expect(await response.json()).toEqual([[JSON.stringify({ type: 'session_revoked' }), JSON.stringify({ type: 'test' })], 4403]);
});

it('休眠中的旧版带标签连接在收到下一条通知之前断开，新连接能收到通知', async () => {
	const response = await worker.dispatchFetch('https://mail.example.com/generation');
	expect(await response.json()).toEqual([1012, JSON.stringify({ type: 'test' })]);
});

it('单个通道故障不影响另一个通道或已完成的登出', async () => {
	const close = vi.fn();
	const ws = { getByName: name => {
		if (name === '1') throw new Error('unavailable');
		return { disconnectSessions: close };
	} };
	const id = await sessionId('remote');
	await disconnectSessions({ ws }, 1, [id]);
	expect(close).toHaveBeenCalledWith([sessionTag(1, id)]);
});
