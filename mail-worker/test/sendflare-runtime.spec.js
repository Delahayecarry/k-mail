import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

// 使用当前 Wrangler 配套的 esbuild 和 workerd，保留 Worker 原生 fetch 的参数校验。
const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler'));
const { build } = wranglerRequire('esbuild');
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare');

let worker;
let upstream;
const requests = [];

beforeAll(async () => {
	const { outputFiles } = await build({
		bundle: true, format: 'esm', write: false,
		stdin: {
			resolveDir: import.meta.dirname,
			contents: `
				import { sendViaSendflare } from '../src/service/sendflare-service.js';
				export default {
					async fetch(request) {
						try {
							return Response.json(await sendViaSendflare('sf_local', await request.json()));
						} catch (error) {
							return Response.json({ name: error.name, code: error.code });
						}
					}
				};
			`
		}
	});
	worker = new Miniflare(convertV4MiniflareOptions({
		script: outputFiles[0].text, modules: true, cf: false,
		compatibilityDate: '2025-06-04', compatibilityFlags: ['global_fetch_strictly_public'],
		// 所有出站请求都在本地截获，包括意外的重定向。
		async outboundService(request) {
			requests.push({
				url: request.url, method: request.method,
				auth: request.headers.get('authorization'), body: await request.json().catch(() => null)
			});
			return requests.length === 1 ? upstream : new Response(null, { status: 500 });
		}
	}));
	// 在初始化阶段等 workerd 就绪，避免冷启动占用单项测试的超时额度，导致请求跨用例串入。
	await worker.ready;
}, 30_000);

beforeEach(() => { requests.length = 0; });
afterAll(async () => { await worker?.dispose(); });

async function send(options = {}) {
	const response = await worker.dispatchFetch('https://worker.test/', {
		method: 'POST',
		body: JSON.stringify({
			accountEmail: 'from@site.test', receiveEmail: ['a@other.test'], subject: 'Hello', text: 'World',
			ccEmail: [], bccEmail: [], attachments: [], ...options
		})
	});
	return response.json();
}

it('workerd 可发出 Sendflare 单封请求，回复使用 replyTo', async () => {
	upstream = Response.json({ success: true, code: 0, data: { emailId: 'id1' } });
	expect(await send({ sendType: 'reply', messageId: '<orig@other.test>' })).toBe('sendflare:id1');
	expect(requests).toHaveLength(1);
	expect(requests[0]).toMatchObject({
		url: 'https://api.sendflare.com/v1/send', method: 'POST', auth: 'Bearer sf_local',
		body: { to: 'a@other.test', replyTo: ['from@site.test'] }
	});
	expect(requests[0].body).not.toHaveProperty('header');
});

it('Sendflare 批量受理未返回逐封 ID 时保留 requestId', async () => {
	upstream = Response.json({ success: true, code: 0, requestId: 'batch1' });
	const receiveEmail = ['a@other.test', 'b@other.test'];
	expect(await send({ receiveEmail })).toBe('sendflare:request:batch1');
	expect(requests).toMatchObject([{ url: 'https://api.sendflare.com/v1/batchSend', body: { to: receiveEmail } }]);
});

it('Sendflare 返回 307 时不跟随重定向，不转发凭据和邮件', async () => {
	upstream = Response.redirect('https://unexpected.test/', 307);
	expect(await send()).toEqual({ name: 'BizError', code: 502 });
	expect(requests.map(request => request.url)).toEqual(['https://api.sendflare.com/v1/send']);
});
