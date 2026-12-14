import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { imagePath } from '../../shared/mail-media.mts';
import constant from '../src/const/constant';
import KvConst from '../src/const/kv-const';
import { dbInit } from '../src/init/init';
import jwtUtils from '../src/utils/jwt-utils';

// mock 全局 fetch 会绕过 workerd 的 Request 参数校验。只模拟出站网络，实际执行详情签发和图片读取。
const requireWrangler = createRequire(createRequire(import.meta.url).resolve('wrangler'));
const { build } = requireWrangler('esbuild');
const { Miniflare, convertV4MiniflareOptions } = requireWrangler('miniflare');

it('当前 Worker 兼容日期下可以读取邮件外链图片，DNS 接口重定向时拒绝跟随', async () => {
	const { outputFiles } = await build({
		entryPoints: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
		bundle: true, format: 'esm', write: false, external: ['cloudflare:*']
	});
	const image = 'https://images.example.org/covers/book.png?width=300&quality=90';
	const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
	const origin = 'https://mail.example.org';
	const env = { jwt_secret: crypto.randomUUID(), domain: ['example.org'] };
	const requests = [];
	let redirectDns = false;
	const worker = new Miniflare(convertV4MiniflareOptions({
		script: outputFiles[0].text, modules: true, cf: false, compatibilityDate: '2025-06-04',
		compatibilityFlags: ['global_fetch_strictly_public'], bindings: env, kvNamespaces: ['kv'], d1Databases: ['db'],
		outboundService(request) {
			const url = new URL(request.url);
			if (url.hostname === 'cloudflare-dns.com') {
				if (redirectDns) return Response.redirect('https://other.example.org/lookup');
				return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A'
					? [{ type: 1, data: '93.184.216.34' }] : [] });
			}
			requests.push(url.href);
			return new Response(png, { headers: { 'Content-Type': 'image/png' } });
		}
	}));
	try {
		const db = await worker.getD1Database('db');
		const kv = await worker.getKVNamespace('kv');
		await dbInit.intDB({ env: { db } });
		await db.batch([
			db.prepare('ALTER TABLE account ADD COLUMN expire_time TEXT'),
			db.prepare('ALTER TABLE email ADD COLUMN sender_email TEXT'),
			db.prepare('ALTER TABLE email ADD COLUMN code TEXT'),
			db.prepare('ALTER TABLE email ADD COLUMN unread INTEGER DEFAULT 0'),
			db.prepare("INSERT INTO user (email,password,salt) VALUES ('reader@example.org','x','y')"),
			db.prepare("INSERT INTO account (user_id,email) VALUES (1,'reader@example.org')"),
			db.prepare('INSERT INTO email (email_id,account_id,user_id,content) VALUES (1,1,1,?)')
				.bind(`<img src="${image.replace('&', '&amp;')}" alt="Cover">`)
		]);
		const token = crypto.randomUUID();
		await kv.put(KvConst.AUTH_INFO + 1, JSON.stringify({ user: { userId: 1, email: 'reader@example.org' }, tokens: [token] }));
		await kv.put(KvConst.SETTING, JSON.stringify({ emailPrefixFilter: '' }));
		const Authorization = await jwtUtils.generateToken({ env }, { userId: 1, token, gen: constant.AUTH_GEN });
		const detail = await worker.dispatchFetch(`${origin}/api/email/detail?emailId=1`, { headers: { Authorization } });
		const { data } = await detail.json();
		const path = origin + imagePath(image, data.remoteImages.tokens[image]);
		const res = await worker.dispatchFetch(path);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(Buffer.from(await res.arrayBuffer())).toEqual(png);
		redirectDns = true;
		expect((await worker.dispatchFetch(path)).status).toBe(502);
		expect(requests).toEqual([image]);
	} finally {
		await worker.dispose();
	}
}, 30_000);
