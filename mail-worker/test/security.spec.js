import { describe, it, expect, vi, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import cryptoUtils from '../src/utils/crypto-utils';
import securityRateLimit from '../src/service/security-rate-limit-service';
import { isSecureSecret } from '../src/utils/secret-policy';
import { secureResponse, allowedApiOrigin } from '../src/security/response-headers';
import { dbInit } from '../src/init/init';

// 用内存 SQLite 模拟 D1 的 prepare / bind / run / first 接口。
function fakeD1() {
	const db = new DatabaseSync(':memory:');
	const prepare = (sql, params = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...params) }),
		first: async () => db.prepare(sql).get(...params) || null
	});
	return { prepare, raw: db };
}

function fakeContext(ip = '203.0.113.7') {
	return {
		env: { db: fakeD1() },
		req: { header: name => (name === 'CF-Connecting-IP' ? ip : undefined) }
	};
}

describe('password hashing', () => {
	it('stores PBKDF2 hashes and verifies them', async () => {
		const { salt, hash } = await cryptoUtils.hashPassword('correct horse');
		expect(hash).toMatch(/^pbkdf2\$100000\$[A-Za-z0-9+/]+=*$/);
		expect(await cryptoUtils.verifyPassword('correct horse', salt, hash)).toBe(true);
		expect(await cryptoUtils.verifyPassword('wrong horse', salt, hash)).toBe(false);
		expect(cryptoUtils.needsRehash(hash)).toBe(false);
	});

	it('still verifies legacy SHA-256 hashes and flags them for upgrade', async () => {
		const salt = cryptoUtils.generateSalt();
		const legacy = await cryptoUtils.genHashPassword('old-password', salt);
		expect(await cryptoUtils.verifyPassword('old-password', salt, legacy)).toBe(true);
		expect(await cryptoUtils.verifyPassword('other', salt, legacy)).toBe(false);
		expect(cryptoUtils.needsRehash(legacy)).toBe(true);
	});

	it('rejects malformed input instead of throwing', async () => {
		const { salt, hash } = await cryptoUtils.hashPassword('pw');
		expect(await cryptoUtils.verifyPassword(undefined, salt, hash)).toBe(false);
		expect(await cryptoUtils.verifyPassword('pw', salt, 'pbkdf2$0$AAAA')).toBe(false);
		expect(await cryptoUtils.verifyPassword('pw', salt, 'pbkdf2$999999999$AAAA')).toBe(false);
		expect(await cryptoUtils.verifyPassword('pw', null, null)).toBe(false);
	});

	it('generates random passwords containing every character class', () => {
		const seen = new Set();
		for (let i = 0; i < 50; i++) {
			const pwd = cryptoUtils.genRandomPwd();
			expect(pwd).toHaveLength(16);
			expect(pwd).toMatch(/[A-Z]/);
			expect(pwd).toMatch(/[a-z]/);
			expect(pwd).toMatch(/[0-9]/);
			expect(pwd).toMatch(/[^A-Za-z0-9]/);
			seen.add(pwd);
		}
		expect(seen.size).toBe(50);
	});
});

describe('login rate limit', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('blocks the 9th attempt from one IP on one mailbox', async () => {
		const c = fakeContext();
		for (let i = 0; i < 8; i++) {
			await securityRateLimit.loginCredentials(c, 'User@Example.com');
		}
		const error = await securityRateLimit.loginCredentials(c, ' user@example.com ').catch(e => e);
		expect(error.name).toBe('BizError');
		expect(error.code).toBe(429);
		expect(error.retryAfter).toBeGreaterThan(0);
		expect(error.retryAfter).toBeLessThanOrEqual(900);
	});

	it('does not count other mailboxes or other IPs against the pair limit', async () => {
		const c = fakeContext();
		for (let i = 0; i < 8; i++) {
			await securityRateLimit.loginCredentials(c, 'a@example.com');
		}
		await expect(securityRateLimit.loginCredentials(c, 'b@example.com')).resolves.toBeUndefined();

		const other = { env: c.env, req: { header: () => '198.51.100.9' } };
		await expect(securityRateLimit.loginCredentials(other, 'a@example.com')).resolves.toBeUndefined();
	});

	it('caps one mailbox at 20 attempts across different IPs', async () => {
		const env = { db: fakeD1() };
		for (let i = 0; i < 20; i++) {
			await securityRateLimit.loginCredentials({ env, req: { header: () => `198.51.100.${i}` } }, 'a@example.com');
		}
		const error = await securityRateLimit
			.loginCredentials({ env, req: { header: () => '198.51.100.200' } }, 'a@example.com')
			.catch(e => e);
		expect(error.code).toBe(429);
	});

	it('跨邮箱共享 IP 总额度，成功登录只重置本邮箱，其他 IP 仍可用', async () => {
		const c = fakeContext();
		for (let i = 0; i < 60; i++) {
			await securityRateLimit.loginCredentials(c, `member${i}@example.com`);
		}
		await securityRateLimit.loginSuccess(c, 'member59@example.com');
		await expect(securityRateLimit.loginCredentials(c, 'new@example.com')).rejects.toMatchObject({ code: 429 });
		const other = { env: c.env, req: { header: () => '198.51.100.8' } };
		await expect(securityRateLimit.loginCredentials(other, 'new@example.com')).resolves.toBeUndefined();
	});

	it('注册与邀请码各自原子计数，不占用登录额度，窗口到期后恢复', async () => {
		vi.useFakeTimers();
		const c = fakeContext();
		for (const kind of ['register', 'invite']) {
			const results = await Promise.allSettled(Array.from({ length: 12 }, () => securityRateLimit[kind](c)));
			expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(10);
			expect(results.filter(row => row.reason?.code === 429)).toHaveLength(2);
		}
		await expect(securityRateLimit.loginCredentials(c, 'new@example.com')).resolves.toBeUndefined();
		vi.advanceTimersByTime(900_000);
		await expect(securityRateLimit.register(c)).resolves.toBeUndefined();
		await expect(securityRateLimit.invite(c)).resolves.toBeUndefined();
	});

	it('resets after a successful login', async () => {
		const c = fakeContext();
		for (let i = 0; i < 8; i++) {
			await securityRateLimit.loginCredentials(c, 'a@example.com');
		}
		await securityRateLimit.loginSuccess(c, 'a@example.com');
		await expect(securityRateLimit.loginCredentials(c, 'a@example.com')).resolves.toBeUndefined();
	});

	it('opens a new window after 15 minutes and cleanup removes expired rows', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
		const c = fakeContext();
		for (let i = 0; i < 8; i++) {
			await securityRateLimit.loginCredentials(c, 'a@example.com');
		}
		await expect(securityRateLimit.loginCredentials(c, 'a@example.com')).rejects.toMatchObject({ code: 429 });

		vi.setSystemTime(new Date('2026-12-10T00:15:01Z'));
		await securityRateLimit.cleanup(c);
		const count = c.env.db.raw.prepare('SELECT COUNT(*) AS total FROM security_rate_limit').get();
		expect(count.total).toBe(0);
		await expect(securityRateLimit.loginCredentials(c, 'a@example.com')).resolves.toBeUndefined();
	});

	it('stores hashed bucket names, not the mailbox or IP', async () => {
		const c = fakeContext('203.0.113.7');
		await securityRateLimit.loginCredentials(c, 'a@example.com');
		const rows = c.env.db.raw.prepare('SELECT bucket FROM security_rate_limit').all();
		expect(rows).toHaveLength(3);
		for (const { bucket } of rows) {
			expect(bucket).toMatch(/^[0-9a-f]{64}$/);
		}
	});
});

describe('secret policy and init guard', () => {
	const strong = 'f3a9c1e5b2d48a67c0e9d1f2a3b4c5d6e7f80912';

	it('accepts long random secrets and rejects weak or placeholder ones', () => {
		expect(isSecureSecret(strong)).toBe(true);
		expect(isSecureSecret('short')).toBe(false);
		expect(isSecureSecret('a'.repeat(40))).toBe(false);
		expect(isSecureSecret('${INIT_SECRET}-padding-padding-padding-123456')).toBe(false);
		expect(isSecureSecret(undefined)).toBe(false);
	});

	function initContext(env, secret) {
		return {
			env,
			req: { param: () => secret },
			text: (message, status = 200) => ({ message, status })
		};
	}

	it('refuses to run when init_secret is missing, weak, or equal to jwt_secret', async () => {
		const jwt = 'b7f29a1d-18e2-4d3b-941f-f6b2c97c02fd';
		expect((await dbInit.init(initContext({ jwt_secret: jwt }, jwt))).status).toBe(503);
		expect((await dbInit.init(initContext({ jwt_secret: jwt, init_secret: 'weak' }, 'weak'))).status).toBe(503);
		expect((await dbInit.init(initContext({ jwt_secret: strong, init_secret: strong }, strong))).status).toBe(503);
	});

	it('rejects a wrong secret, including the jwt_secret', async () => {
		const env = { jwt_secret: 'b7f29a1d-18e2-4d3b-941f-f6b2c97c02fd', init_secret: strong };
		expect((await dbInit.init(initContext(env, env.jwt_secret))).status).toBe(403);
		expect((await dbInit.init(initContext(env, strong + 'x'))).status).toBe(403);
	});
});

describe('response headers', () => {
	const https = new URL('https://mail.example.com/api/login');

	it('adds security headers to API responses', () => {
		const res = secureResponse(new Response('{}', { headers: { 'Content-Type': 'application/json' } }), https, { api: true });
		expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(res.headers.get('X-Frame-Options')).toBe('DENY');
		expect(res.headers.get('Cache-Control')).toBe('no-store');
		expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
		expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=31536000');
		expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
	});

	it('keeps headers a route set itself and the original status and body', async () => {
		const res = secureResponse(new Response('file', {
			status: 206,
			headers: { 'Cache-Control': 'public, max-age=14400', 'Content-Security-Policy': 'sandbox' }
		}), https, { api: true });
		expect(res.status).toBe(206);
		expect(await res.text()).toBe('file');
		expect(res.headers.get('Cache-Control')).toBe('public, max-age=14400');
		expect(res.headers.get('Content-Security-Policy')).toBe('sandbox');
	});

	it('leaves frameable pages embeddable and skips HSTS on http', () => {
		const res = secureResponse(new Response('<html></html>'), new URL('http://127.0.0.1:8787/api/telegram/getEmail/x'), { api: true, frameable: true });
		expect(res.headers.has('X-Frame-Options')).toBe(false);
		expect(res.headers.has('Strict-Transport-Security')).toBe(false);
	});

	it('does not add API-only headers to file responses', () => {
		const res = secureResponse(new Response('img'), new URL('https://mail.example.com/oss/a.png'));
		expect(res.headers.has('Cache-Control')).toBe(false);
		expect(res.headers.has('Content-Security-Policy')).toBe(false);
		expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
	});
});

describe('CORS origin whitelist', () => {
	const api = 'https://mail.example.com/login';

	it('allows the same origin and configured origins only', () => {
		expect(allowedApiOrigin('https://mail.example.com', api)).toBe('https://mail.example.com');
		expect(allowedApiOrigin('https://evil.example.net', api)).toBeUndefined();
		expect(allowedApiOrigin('https://app.example.org', api, 'https://a.example.org, https://app.example.org'))
			.toBe('https://app.example.org');
		expect(allowedApiOrigin('https://app.example.org.evil.net', api, 'https://app.example.org')).toBeUndefined();
		expect(allowedApiOrigin('', api)).toBeUndefined();
		expect(allowedApiOrigin('null', api)).toBeUndefined();
	});

	it('allows localhost across ports only when the API itself is local', () => {
		expect(allowedApiOrigin('http://localhost:3001', 'http://127.0.0.1:8787/login')).toBe('http://localhost:3001');
		expect(allowedApiOrigin('http://localhost:3001', api)).toBeUndefined();
	});
});
