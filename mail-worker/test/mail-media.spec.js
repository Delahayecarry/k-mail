import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { imagePath } from '../../shared/mail-media.mts';
import app from '../src/hono/webs';
import { fetchImage, imageTarget } from '../src/security/image-fetch';
import { openMedia, telegramPreviewUrl } from '../src/security/mail-media';
import proxyService from '../src/service/proxy-service';
import mailShare from '../src/service/mail-share-service';
import telegram from '../src/service/telegram-service';
import securityRateLimit from '../src/service/security-rate-limit-service';
import jwtUtils from '../src/utils/jwt-utils';
import { localD1, origin } from './passkey-fixture';

const image = 'https://images.example.org/photo.png?v=1&size=2';
const mail = { emailId: 42, userId: 1, accountId: 9 };
const html = `<p>Private message</p><img src="${image.replace('&', '&amp;')}"><img width="1" height="1" src="https://stats.example.org/open">
	<a href="https://links.example.org/">Open</a><img src="{{domain}}attachments/inline.png">`;
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
const picture = () => new Response(png, { headers: { 'Content-Type': 'image/png', 'Set-Cookie': 'private=1' } });
let db, c, settings, upstream, dns;

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	db.exec(`CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0);
		CREATE TABLE account (account_id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT, is_del INTEGER DEFAULT 0, expire_time TEXT);
		CREATE TABLE email (email_id INTEGER PRIMARY KEY, account_id INTEGER, user_id INTEGER, type INTEGER DEFAULT 0,
			is_del INTEGER DEFAULT 0, content TEXT, text TEXT, name TEXT, send_email TEXT, to_email TEXT, subject TEXT, code TEXT, create_time TEXT);
		CREATE TABLE attachments (att_id INTEGER PRIMARY KEY, email_id INTEGER, type INTEGER, filename TEXT, key TEXT, size INTEGER);
		INSERT INTO user (user_id,email) VALUES (1, 'owner@example.org');
		INSERT INTO account (account_id,user_id,email) VALUES (9,1,'mail@example.org');`);
	db.prepare('INSERT INTO email (email_id, user_id, account_id, content) VALUES (42,1,9,?)').run(html);
	settings = { emailPrefixFilter: '', tgPreviewMinutes: 15 };
	c = {
		env: { db: localD1(db), domain: ['example.org'], admin: 'owner@example.org',
			jwt_secret: crypto.randomUUID(), kv: { get: async () => structuredClone(settings) } },
		req: { header: () => '192.0.2.10' }
	};
	upstream = vi.fn(picture);
	dns = vi.fn(url => url.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : []);
	vi.stubGlobal('fetch', vi.fn(async (url, options) => {
		const address = new URL(url);
		if (address.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: dns(address) });
		return upstream(address, options);
	}));
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	db.close();
});

const read = url => app.request(url.replace('/api/', '/'), {}, c.env);
const load = path => proxyService.fetchImage(c.env, new Request(new URL(path, origin)));
const preview = minutes => telegramPreviewUrl(c, origin, mail, minutes);

async function photo(minutes) {
	const response = await read(await preview(minutes));
	expect(response.status).toBe(200);
	const text = await response.text();
	const markup = JSON.parse(text.match(/const exampleHtml = (".*");/)[1]);
	const { document } = parseHTML(markup);
	expect(markup).not.toContain('stats.example.org');
	expect(document.querySelector('a').getAttribute('href')).toBe('https://links.example.org/');
	expect(document.querySelectorAll('img')[1].getAttribute('src')).toBe('/attachments/inline.png');
	return document.querySelector('img').getAttribute('src');
}

it('Telegram 预览不缓存，默认 24 小时，到期、旧版令牌及登录令牌都只显示失效页', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const url = await preview();
	const response = await read(url);
	expect(response.headers.get('cache-control')).toBe('private, no-store');
	expect(response.headers.get('referrer-policy')).toBe('no-referrer');
	const text = await response.text();
	expect(text).toContain('Private message');
	const nonce = text.match(/<script nonce="([a-f0-9]+)">/)[1];
	expect(response.headers.get('content-security-policy')).toContain(`script-src 'nonce-${nonce}'`);
	vi.advanceTimersByTime(86400_000);
	const old = await jwtUtils.generateToken(c, { emailId: mail.emailId });
	const web = await jwtUtils.generateToken(c, { userId: 1, gen: 2, token: crypto.randomUUID() });
	for (const invalid of [url, `${origin}/api/telegram/getEmail/${old}`, `${origin}/api/telegram/getEmail/${web}`, url + 'x']) {
		const expired = await read(invalid);
		expect(expired.status).toBe(410);
		const page = await expired.text();
		expect(page).toContain('前往邮箱');
		expect(page).not.toContain('Private message');
	}
});

it('站点机器人遵循自定义期限，纯文本正文转义后展示', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	db.exec("UPDATE email SET content = NULL, text = 'hello <world>'");
	Object.assign(settings, { tgBotToken: 'local', customDomain: origin });
	upstream.mockReturnValueOnce(Response.json({ ok: true }));
	await telegram.sendEmailToChats(c, { ...mail, text: 'hello <world>' }, ['100']);
	const body = JSON.parse(upstream.mock.calls[0][1].body);
	const link = body.reply_markup.inline_keyboard[0][0].web_app.url;
	expect(await (await read(link)).text()).toContain('hello &lt;world&gt;');
	vi.advanceTimersByTime(15 * 60_000);
	expect((await read(link)).status).toBe(410);
});

it.each([
	'UPDATE email SET is_del=1', 'UPDATE email SET user_id=2', 'UPDATE account SET user_id=2',
	'UPDATE account SET is_del=1', "UPDATE account SET expire_time='2020-01-01'",
	'UPDATE user SET status=1', 'UPDATE user SET is_del=1'
])('邮件、账号或归属失效时立即阻止预览和出站请求：%s', async change => {
	const url = await preview();
	const path = await photo();
	db.exec(change);
	expect((await read(url)).status).toBe(410);
	expect((await load(path)).status).toBe(403);
	expect(dns).not.toHaveBeenCalled();
});

it('图片授权绑定目标和独立用途，不能超过预览剩余期限，错误请求不出站', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const path = await photo(15);
	const link = new URL(path, origin);
	expect(link.searchParams.get('url')).toBe(image);
	const token = link.searchParams.get('grant');
	expect(await openMedia(c.env, 'telegram', token)).toBeNull();
	expect((await load('/proxy?emailId=42&url=' + encodeURIComponent(image))).status).toBe(403);
	expect((await load(imagePath(image + '3', token))).status).toBe(403);
	expect(dns).not.toHaveBeenCalled();
	const result = await load(path);
	expect(result.headers.get('content-type')).toBe('image/png');
	expect(result.headers.get('set-cookie')).toBeNull();
	expect(new Uint8Array(await result.arrayBuffer())).toEqual(png);
	settings.imageProxy = 1;
	expect(await photo()).toBeNull();
	expect((await load(path)).status).toBe(403);
	settings.imageProxy = 0;
	vi.advanceTimersByTime(900_000);
	expect((await load(path)).status).toBe(403);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('分享链接仅签发图片资源，不暴露分享令牌，撤销后图片同步失效', async () => {
	const link = await mailShare.create(c, { accountId: 9, hours: 2 }, 1);
	db.prepare('INSERT INTO email (email_id, user_id, account_id, content) VALUES (43,1,9,?)').run(html);
	const detail = await mailShare.content(c, { token: link.token, emailId: 43 });
	expect(Object.keys(detail.remoteImages.tokens)).toEqual([image]);
	expect(detail.remoteImages.expiresAt).toBeLessThanOrEqual(Date.now() + 3600_000);
	expect(JSON.stringify(detail)).not.toContain(link.token);
	const path = imagePath(image, detail.remoteImages.tokens[image]);
	expect((await load(path)).status).toBe(200);
	await mailShare.revoke(c, { shareId: link.shareId }, 1);
	expect((await load(path)).status).toBe(403);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('代理只向上游发送固定请求头，按用户及 IP 限流，在上限内仍受 1 小时时效限制', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const path = await photo();
	const url = new URL(path, origin);
	const headers = { Cookie: 'private=1', Authorization: 'private', 'CF-Connecting-IP': '192.0.2.10' };
	const request = () => proxyService.fetchImage(c.env, new Request(url, { headers }));
	expect((await request()).status).toBe(200);
	expect(JSON.stringify(upstream.mock.calls[0][1].headers)).not.toMatch(/private|192\.0\.2\.10/);
	for (const [kind, key, limit] of [['image-user', '1', 180], ['image-ip', '192.0.2.10', 300]]) {
		const hash = await securityRateLimit.key(kind, key);
		db.prepare('UPDATE security_rate_limit SET attempts = ? WHERE bucket = ?').run(limit, hash);
		expect((await request()).status).toBe(429);
		db.prepare('UPDATE security_rate_limit SET attempts = 0 WHERE bucket = ?').run(hash);
	}
	vi.advanceTimersByTime(3600_000);
	expect((await request()).status).toBe(403);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('检查每次跳转的 DNS，拒绝混合地址、本地别名、非标准端口和过多跳转', async () => {
	const target = imageTarget(image);
	for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'https://user@cdn.example.org/', 'https://cdn.example.org:7777/']) {
		expect(imageTarget(url)).toBeNull();
	}
	for (const [type, data] of [[1, '10.0.0.1'], [1, '169.254.0.1'], [28, '::ffff:127.0.0.1'], [28, 'fc00::1'], [5, 'server.internal.']]) {
		dns.mockReturnValueOnce([{ type: 1, data: '93.184.216.34' }, { type, data }]);
		expect((await fetchImage(target, 1024)).status).toBe(403);
	}
	expect(upstream).not.toHaveBeenCalled();
	upstream.mockImplementation(() => Response.redirect('https://other.example.org/next'));
	dns.mockImplementation(url => [{ type: 1, data: url.searchParams.get('name') === 'other.example.org' ? '192.168.1.1' : '93.184.216.34' }]);
	expect((await fetchImage(target, 1024)).status).toBe(403);
	expect(upstream).toHaveBeenCalledTimes(1);
	dns.mockReturnValue([{ type: 1, data: '93.184.216.34' }]);
	upstream.mockClear().mockImplementation(url => Response.redirect(url.href + 'a'));
	expect((await fetchImage(target, 1024)).status).toBe(502);
	expect(upstream).toHaveBeenCalledTimes(4);
});

it('兼容 CDN 的通用二进制类型、缺失类型和图片别名，只返回文件头确认的图片格式', async () => {
	for (const type of ['application/octet-stream', 'binary/octet-stream', 'image/x-png', 'image/apng', null]) {
		upstream.mockReturnValueOnce(new Response(png, { headers: type ? { 'Content-Type': type } : {} }));
		const res = await fetchImage(imageTarget(image), 1024);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
	}
	for (const type of ['image/jpeg', 'text/html', 'image/svg+xml']) {
		upstream.mockReturnValueOnce(new Response(png, { headers: { 'Content-Type': type } }));
		expect((await fetchImage(imageTarget(image), 1024)).status).toBe(415);
	}
	upstream.mockReturnValueOnce(new Response('<html>Not an image</html>', { headers: { 'Content-Type': 'application/octet-stream' } }));
	expect((await fetchImage(imageTarget(image), 1024)).status).toBe(415);
});

it('不透传错误响应、非图片格式、伪造图片头或超过大小限制的内容', async () => {
	for (const [status, type, expected] of [[404, 'text/html', 502], [200, 'application/json', 415],
		[200, 'image/svg+xml', 415], [200, 'image/jpeg', 415], [200, 'image/png', 415]]) {
		upstream.mockReturnValueOnce(new Response('private upstream body', { status, headers: { 'Content-Type': type, 'Set-Cookie': 'private' } }));
		const response = await fetchImage(imageTarget(image), 1024);
		expect(response.status).toBe(expected);
		expect(response.headers.get('set-cookie')).toBeNull();
		expect(await response.text()).toBe('');
	}
	expect((await fetchImage(imageTarget(image), 16)).status).toBe(413);
	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(png.slice(0, 5));
			controller.enqueue(png.slice(5, 16));
			controller.enqueue(png.slice(16));
			controller.close();
		}
	});
	upstream.mockReturnValueOnce(new Response(stream, { headers: { 'Content-Type': 'image/png' } }));
	const limited = await fetchImage(imageTarget(image), 24);
	await expect(limited.arrayBuffer()).rejects.toThrow();
});
