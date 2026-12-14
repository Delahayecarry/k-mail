import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import app from '../src/hono/webs';
import { dbInit } from '../src/init/init';
import kvConst from '../src/const/kv-const';
import cryptoUtils from '../src/utils/crypto-utils';
import jwtUtils from '../src/utils/jwt-utils';
import { getSessionUser } from '../src/security/user-context';
import { sessionId } from '../src/security/session-id';
import { needsRenewal } from '../../shared/session-renewal.mts';
import userService from '../src/service/user-service';
import regKeyService from '../src/service/reg-key-service';
import accountService from '../src/service/account-service';
import proxyService from '../src/service/proxy-service';
import { imagePath } from '../../shared/mail-media.mts';
import { authenticator, localD1, origin } from './passkey-fixture';

let db, env, session, device;
const email = 'member@example.com';
const password = crypto.randomUUID();
const name = 'Personal device';

function call(path, body, token, method = body ? 'POST' : 'GET', headers = {}) {
	return app.request(origin + path, {
		method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}), ...headers },
		body: JSON.stringify(body),
	}, env).then(r => r.json());
}

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	const kv = new Map();
	kv.set(kvConst.SETTING, { emailPrefixFilter: '', githubSwitch: 0, githubClientId: 'client', githubClientSecret: 'secret' });
	env = {
		db: localD1(db), admin: 'owner@example.com', jwt_secret: crypto.randomUUID(), domain: ['example.com'],
		kv: {
			get: async key => structuredClone(kv.get(key) ?? null),
			put: async (key, value) => kv.set(key, JSON.parse(value)),
			delete: async key => kv.delete(key),
		},
	};
	await dbInit.intDB({ env });
	await dbInit.v2_4DB({ env });
	db.exec(`
		ALTER TABLE account ADD COLUMN all_receive INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN sort INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN expire_time TEXT;
		ALTER TABLE account ADD COLUMN is_temp INTEGER DEFAULT 0;
		ALTER TABLE setting ADD COLUMN github_switch INTEGER DEFAULT 0;
		ALTER TABLE setting ADD COLUMN google_switch INTEGER DEFAULT 1;
		ALTER TABLE setting ADD COLUMN linuxdo_switch INTEGER DEFAULT 1;
	`);
	const { salt, hash } = await cryptoUtils.hashPassword(password);
	db.prepare('INSERT INTO user(email,password,salt) VALUES (?,?,?)').run(email, hash, salt);
	const login = await call('/login', { email, password });
	expect(login.code).toBe(200);
	session = login.data.token;
	device = authenticator();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	db.close();
});

async function bind(token = session) {
	const opts = await call('/my/passkey/registerOptions', { name, password }, token);
	expect(opts.code).toBe(200);
	const result = await call('/my/passkey/register', { name, proof: device.register(opts.data) }, token);
	expect(result.code).toBe(200);
	return result.data.list[0];
}

async function signIn() {
	const options = await call('/login/passkey/options', {});
	expect(options.code).toBe(200);
	return call('/login/passkey', { proof: device.assert(options.data) });
}

async function presenceOnlyLogin() {
	const { data } = await call('/login/passkey/options', { userVerification: 'preferred' });
	expect(data.userVerification).toBe('preferred');
	expect(data.allowCredentials ?? []).toEqual([]);
	return { proof: device.assert(data, { flags: 1 }), userVerification: data.userVerification };
}

function expectStoredSessions(count) {
	const sessions = db.prepare('SELECT session_id, details FROM web_session WHERE user_id = 1').all();
	expect(sessions).toHaveLength(count);
	for (const row of sessions) {
		expect(row.session_id).toMatch(/^[a-f0-9]{64}$/);
		expect(JSON.parse(row.details).loginAt).toBeTruthy();
	}
}

it('登录请求格式错误时在查询账号和计数前拒绝', async () => {
	const prepare = vi.spyOn(env.db, 'prepare');
	for (const body of ['{', 'null', '{}', { email }, { email: [email], password }, { email, password: {} },
		{ email: '   ', password }, { email, password: '' }]) {
		const response = await app.request(origin + '/login', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: typeof body === 'string' ? body : JSON.stringify(body),
		}, env);
		expect(await response.json()).toEqual({ code: 400, message: 'Invalid email or password' });
	}
	expect(prepare).not.toHaveBeenCalled();
});

it('未知、禁用、已删除账号与错误密码返回相同结果，并执行相同轮数的密码哈希', async () => {
	const derive = vi.spyOn(cryptoUtils, 'pbkdf2');
	const rejected = { code: 501, message: 'Invalid email or password' };
	expect(await call('/login', { email, password: 'wrong' })).toEqual(rejected);
	expect(await call('/login', { email: 'missing@example.com', password })).toEqual(rejected);
	db.exec('UPDATE user SET status = 1');
	expect(await call('/login', { email, password })).toEqual(rejected);
	db.exec('UPDATE user SET status = 0, is_del = 1');
	expect(await call('/login', { email, password })).toEqual(rejected);
	expect(derive.mock.calls.map(args => args[2])).toEqual([100000, 100000, 100000, 100000]);
	await expectStoredSessions(0);
});

it('旧摘要密码错误同样执行 PBKDF2，成功后升级摘要并清除限流', async () => {
	const salt = cryptoUtils.generateSalt();
	db.prepare('UPDATE user SET password = ?, salt = ?').run(await cryptoUtils.genHashPassword(password, salt), salt);
	const derive = vi.spyOn(cryptoUtils, 'pbkdf2');
	expect(await call('/login', { email, password: 'wrong' }, undefined, 'POST', { 'Accept-Language': 'zh-CN' }))
		.toEqual({ code: 501, message: '邮箱或密码错误' });
	expect(derive).toHaveBeenCalledOnce();
	expect(db.prepare('SELECT attempts FROM security_rate_limit ORDER BY attempts').all())
		.toEqual([{ attempts: 1 }, { attempts: 1 }, { attempts: 2 }]);
	expect((await call('/login', { email, password })).code).toBe(200);
	expect(cryptoUtils.needsRehash(db.prepare('SELECT password FROM user').get().password)).toBe(false);
	expect(db.prepare('SELECT attempts FROM security_rate_limit').all()).toEqual([{ attempts: 3 }]);
});

it('登录设备将当前会话置顶，其余按登录倒序展示设备和可信 IP，不返回会话凭据', async () => {
	expect((await call('/my/sessions')).code).toBe(401);
	const login = headers => call('/login', { email, password }, undefined, 'POST', headers);
	const ip = '2001:db8::42';
	const phone = await login({
		'CF-Connecting-IP': ip,
		'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
	});
	expect(phone.code).toBe(200);
	expect((await login({ 'X-Forwarded-For': '192.0.2.10' })).code).toBe(200);
	const { data } = await call('/my/sessions', undefined, session, 'GET', { 'CF-Connecting-IP': '192.0.2.11' });
	const missing = {
		sessionId: expect.stringMatching(/^[a-f0-9]{64}$/), current: false, legacy: false,
		device: '', os: '', browser: '', ip: '', loginAt: expect.any(String),
	};
	expect(data).toEqual([
		{ ...missing, current: true },
		missing,
		{
			...missing, ip, device: expect.stringContaining('iPhone'),
			os: expect.stringContaining('iOS'), browser: expect.stringContaining('Safari'),
		},
	]);
	for (const row of data) expect(new Date(row.loginAt).toISOString()).toBe(row.loginAt);
	expect((await call('/my/sessions', undefined, phone.data.token)).data[0]).toEqual({ ...data[2], current: true });
});

it('并发登录与跨日活跃更新不会丢失设备，凭据过期时 HTTP 和可选登录态都拒绝访问', async () => {
	db.exec("UPDATE user SET active_time='2000-01-01 00:00:00'");
	const login = () => call('/login', { email, password });
	const [first, second, visit] = await Promise.all([login(), login(), call('/my/sessions', undefined, session)]);
	expect(visit.code).toBe(200);
	for (const token of [first.data.token, second.data.token, session]) {
		expect((await call('/my/sessions', undefined, token)).data).toHaveLength(3);
	}
	const claims = await jwtUtils.verifyToken({ env }, first.data.token);
	expect(claims.exp - claims.iat).toBe(30 * 86400);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(claims.exp * 1000);
	expect(await getSessionUser(env, first.data.token)).toBeNull();
	expect((await call('/my/sessions', undefined, first.data.token)).code).toBe(401);
});

it('封禁时所有会话入口在权限和参数判断前返回 401，解封不恢复旧登录', async () => {
	const close = vi.fn();
	env.ws = { getByName: hub => ({ disconnectUser: id => close(hub, id) }) };
	await userService.setStatus({ env }, { userId: 1, status: 1 });
	expect(close.mock.calls).toEqual([['1', 1], ['all-email', 1]]);
	for (const path of ['/account/list', '/my/loginUserInfo', '/my/sessions']) {
		expect((await call(path, undefined, session)).code).toBe(401);
	}
	expect((await call('/my/sessions/revoke', {}, session)).code).toBe(401);
	expect(await getSessionUser(env, session)).toBeNull();
	await userService.setStatus({ env }, { userId: 1, status: 0 });
	expect(await getSessionUser(env, session)).toBeNull();
	const fresh = await call('/login', { email, password });
	expect(await getSessionUser(env, fresh.data.token)).toEqual({ userId: 1, email });
});

it('临近过期只续期当前设备，旧 JWT 按期失效，退出后新旧凭据都不能续期', async () => {
	const refresh = token => call('/my/sessions/refresh', {}, token);
	const first = await jwtUtils.verifyToken({ env }, session);
	expect(needsRenewal(session)).toBe(false);
	expect((await refresh(session)).data).toBeNull();
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime((first.exp - 86400) * 1000);
	expect(needsRenewal(session)).toBe(true);
	const renewed = (await refresh(session)).data.token;
	expect(needsRenewal(renewed)).toBe(false);
	const next = await jwtUtils.verifyToken({ env }, renewed);
	expect(next.exp - next.iat).toBe(30 * 86400);
	expect((await call('/my/sessions', undefined, renewed)).data).toHaveLength(1);
	vi.setSystemTime(first.exp * 1000);
	expect((await refresh(session)).code).toBe(401);
	expect((await call('/logout', undefined, renewed, 'DELETE')).code).toBe(200);
	expect((await refresh(renewed)).code).toBe(401);
});

it('只有可阅读的邮件详情带图片授权，撤销网页会话后旧图片链接不再出站', async () => {
	db.exec(`ALTER TABLE email ADD COLUMN sender_email TEXT;
		ALTER TABLE email ADD COLUMN code TEXT;
		ALTER TABLE email ADD COLUMN unread INTEGER DEFAULT 0;
		INSERT INTO account (email, user_id) VALUES ('member@example.com', 1), ('other@example.com', 2);
		INSERT INTO email (account_id, user_id, content) VALUES
			(1, 1, '<img src="https://images.example.org/banner.png">'),
			(2, 2, '<img src="https://images.example.org/other.png">')`);
	expect((await call('/email/detail?emailId=2', undefined, session)).code).toBe(404);
	const { data } = await call('/email/detail?emailId=1', undefined, session);
	const url = 'https://images.example.org/banner.png';
	expect(Object.keys(data.remoteImages.tokens)).toEqual([url]);
	expect(data.content).toBe(`<img src="${url}">`);
	const path = imagePath(url, data.remoteImages.tokens[url]);
	const fetcher = vi.fn();
	vi.stubGlobal('fetch', fetcher);
	expect((await call('/logout', undefined, session, 'DELETE')).code).toBe(200);
	const denied = await proxyService.fetchImage(env, new Request(new URL(path, origin)));
	expect(denied.status).toBe(403);
	expect(fetcher).not.toHaveBeenCalled();
});

it('管理员重置密码撤销全部设备，已通过旧密码校验的并发登录不能补签新会话', async () => {
	const update = userService.updateUserInfo.bind(userService);
	const next = crypto.randomUUID();
	vi.spyOn(userService, 'updateUserInfo').mockImplementationOnce(async (...args) => {
		await userService.setPwd({ env, get: key => key === 'user' ? { userId: 2 } : undefined }, { userId: 1, password: next });
		return update(...args);
	});
	expect((await call('/login', { email, password })).code).toBe(401);
	expect(await getSessionUser(env, session)).toBeNull();
	await expectStoredSessions(0);
	expect((await call('/login', { email, password: next })).code).toBe(200);
});

it('邀请码错误统一提示，超过 IP 额度时返回 HTTP 429，拒绝前不再查邀请码', async () => {
	await env.kv.put(kvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', regKey: 0, registerVerify: 1 }));
	db.exec(`INSERT INTO reg_key (code, count, role_id, expire_time) VALUES
		('empty', 0, 1, '2099-01-01 00:00:00'), ('old', 1, 1, '2000-01-01 00:00:00')`);
	const check = vi.spyOn(regKeyService, 'selectByCode');
	const send = (code, ip = '192.0.2.3') => app.request(origin + '/register', {
		method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': crypto.randomUUID() },
		body: JSON.stringify({ email: 'new@example.com', password: 'test-password', code })
	}, env);
	for (const code of ['empty', 'old', ...Array(8).fill('invalid')]) {
		expect(await (await send(code)).json()).toEqual({ code: 501, message: 'Invite code is invalid or expired' });
	}
	const blocked = await send('invalid');
	expect(blocked.status).toBe(429);
	expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
	expect((await blocked.json()).code).toBe(429);
	expect(check).toHaveBeenCalledTimes(10);
	expect((await (await send('old', '192.0.2.4')).json()).code).toBe(501);
	db.exec("INSERT INTO oauth(user_id,platform,oauth_user_id) VALUES(0,'github','unbound')");
	const bind = await call('/oauth/bindUser', { email: 'new@example.com', code: 'old', oauthUserId: 'unbound' },
		undefined, 'PUT', { 'CF-Connecting-IP': '192.0.2.3' });
	expect(bind.code).toBe(429);
	expect(check).toHaveBeenCalledTimes(11);
});

it('邀请码可选时保留默认角色注册，达到人机验证阈值后下次先验证', async () => {
	await env.kv.put(kvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', regKey: 2, registerVerify: 2, regVerifyCount: 1 }));
	const register = name => call('/register', {
		email: `${name}@example.com`, password: 'test-password', code: 'invalid'
	}, undefined, 'POST', { 'CF-Connecting-IP': '192.0.2.45' });
	expect(await register('optional')).toMatchObject({ code: 200, data: { regVerifyOpen: true } });
	expect(db.prepare("SELECT type, reg_key_id FROM user WHERE email = 'optional@example.com'").get())
		.toEqual({ type: 1, reg_key_id: 0 });
	expect((await register('another')).code).toBe(400);
});

it('Turnstile 测试仅允许设置管理员使用已保存的密钥，不改变业务验证次数', async () => {
	const path = '/setting/turnstileTest';
	const body = { token: 'local-response', secretKey: 'ignored' };
	const verify = vi.fn(async () => Response.json({ success: true }));
	vi.stubGlobal('fetch', verify);
	expect((await call(path, body)).code).toBe(401);
	expect((await call(path, body, session)).code).toBe(403);
	env.admin = email;
	expect((await call(path, body, session)).code).toBe(400);
	expect(verify).not.toHaveBeenCalled();
	await env.kv.put(kvConst.SETTING, JSON.stringify({
		emailPrefixFilter: '', siteKey: 'test-site', secretKey: 'saved-test-secret'
	}));
	const result = await call(path, body, session);
	expect(result).toEqual({ code: 200, message: 'success', data: null });
	const [url, options] = verify.mock.calls[0];
	expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
	expect(Object.fromEntries(options.body)).toEqual({ response: body.token, secret: 'saved-test-secret' });
	expect(db.prepare('SELECT COUNT(*) AS n FROM verify_record').get().n).toBe(0);
	verify.mockResolvedValueOnce(Response.json({ success: false, 'error-codes': ['invalid-input-secret'] }));
	expect(await call(path, body, session)).toEqual({ code: 400, message: 'Cloudflare rejected the saved secret key. Check your widget keys.' });
	verify.mockRejectedValueOnce(new Error('internal detail'));
	expect((await call(path, body, session)).code).toBe(503);
});

it('密码登录必须通过 Turnstile，通行密钥使用独立的凭证验证流程', async () => {
	await bind();
	await env.kv.put(kvConst.SETTING, JSON.stringify({
		emailPrefixFilter: '', loginVerify: 0, siteKey: 'test-site', secretKey: 'saved-test-secret'
	}));
	const verify = vi.fn().mockResolvedValueOnce(Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] }))
		.mockResolvedValueOnce(Response.json({ success: true }));
	vi.stubGlobal('fetch', verify);
	expect((await signIn()).code).toBe(200);
	expect((await call('/login', { email, password })).code).toBe(400);
	expect(verify).not.toHaveBeenCalled();
	expect((await call('/login', { email, password, token: 'stale' })).code).toBe(400);
	expect((await call('/login', { email, password, token: 'fresh' })).code).toBe(200);
	expect(verify).toHaveBeenCalledTimes(2);
});

it('Passkey 校验通过后、签发会话前撤销凭证，阻止已在途的登录', async () => {
	const key = await bind();
	const update = userService.updateUserInfo.bind(userService);
	vi.spyOn(userService, 'updateUserInfo').mockImplementationOnce(async (...args) => {
		db.prepare('DELETE FROM user_passkey WHERE passkey_id = ?').run(key.passkeyId);
		return update(...args);
	});
	expect((await signIn()).code).toBe(401);
	expectStoredSessions(1);
});

it('人机验证先于邀请码和邮箱查询，成功注册后最后一个名额不能重复使用', async () => {
	await env.kv.put(kvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', regKey: 0, registerVerify: 0 }));
	db.exec(`INSERT INTO reg_key (code, count, role_id, expire_time) VALUES ('invite', 1, 1, '2099-01-01 00:00:00')`);
	const check = vi.spyOn(regKeyService, 'selectByCode');
	const lookup = vi.spyOn(accountService, 'selectByEmailIncludeDel');
	const register = (name, token) => call('/register', {
		email: `${name}@example.com`, password: 'test-password', code: 'invite', token
	});
	expect((await register('new')).code).toBe(400);
	expect(check).not.toHaveBeenCalled();
	expect(lookup).not.toHaveBeenCalled();
	vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
	const results = await Promise.all([register('new', 'verified'), register('another', 'verified')]);
	expect(results.map(row => row.code).sort()).toEqual([200, 501]);
	expect(results.find(row => row.code === 501).message).toBe('Invite code is invalid or expired');
	expect(db.prepare('SELECT count FROM reg_key').get().count).toBe(0);
	expect(db.prepare('SELECT COUNT(*) AS n FROM user WHERE reg_key_id = 1').get().n).toBe(1);
});

it('只能退出指定的其他会话，回写旧 KV 也不能恢复其 HTTP、实时连接和可选登录态', async () => {
	const path = '/my/sessions/revoke';
	const revoke = sessionIds => call(path, { sessionIds }, session);
	const login = async () => (await call('/login', { email, password })).data.token;
	const target = await login();
	const kept = await login();
	const list = async () => (await call('/my/sessions', undefined, session)).data;
	const [current, other, removed] = await list();
	const id = removed.sessionId;
	expect((await call(path, { sessionIds: [id] })).code).toBe(401);
	for (const invalid of [undefined, [], id, ['invalid'], [id, id], [id, current.sessionId]]) {
		expect((await revoke(invalid)).code).toBe(400);
	}
	expect((await revoke([id, '0'.repeat(64)])).code).toBe(409);
	expect((await getSessionUser(env, target)).userId).toBe(1);

	const key = kvConst.AUTH_INFO + 1;
	const stale = { user: { userId: 1, email }, tokens: [(await jwtUtils.verifyToken({ env }, target)).token] };
	expect(await revoke([id])).toMatchObject({ code: 200, data: [current, other] });
	await expectStoredSessions(2);
	// 模拟另一个请求用撤销前的会话列表完成跨日续期。
	await env.kv.put(key, JSON.stringify(stale));
	expect((await call('/my/passkey/list', undefined, target)).code).toBe(401);
	expect(await getSessionUser(env, target)).toBeNull();
	expect(await list()).toEqual([current, other]);
	expect((await revoke([other.sessionId, id])).code).toBe(409);
	expect((await call('/my/sessions', undefined, kept)).code).toBe(200);
});

it('达到会话上限时淘汰最早登录及其设备记录', async () => {
	await bind();
	for (let i = 0; i < 11; i++) expect((await signIn()).code).toBe(200);
	await expectStoredSessions(11);
	expect((await call('/my/sessions', undefined, session)).code).toBe(401);
});

it('KV 不可用时仍能登出，跨日更新活跃时间不再写回会话列表', async () => {
	const other = (await call('/login', { email, password })).data.token;
	const list = () => call('/my/sessions', undefined, session);
	const before = (await list()).data;
	const put = vi.spyOn(env.kv, 'put').mockRejectedValue(new Error('KV unavailable'));
	vi.spyOn(env.kv, 'get').mockRejectedValue(new Error('KV unavailable'));
	expect((await call('/logout', undefined, other, 'DELETE')).code).toBe(200);
	expect((await call('/my/sessions', undefined, other)).code).toBe(401);
	expect(await getSessionUser(env, other)).toBeNull();
	db.exec("UPDATE user SET active_time='2000-01-01 00:00:00'");
	expect((await list()).data).toEqual([before[0]]);
	expect(put).not.toHaveBeenCalled();
	expect(db.prepare('SELECT active_time FROM user').get().active_time).not.toContain('2000-01-01');
	await expectStoredSessions(1);
});

it('匿名登录只按凭证归属建立会话，访问个人接口和退出均沿用原有会话流程', async () => {
	const key = await bind();
	expect((await call('/my/passkey/list')).code).toBe(401);
	const options = await call('/login/passkey/options', { email: env.admin });
	expect(options.data.allowCredentials ?? []).toEqual([]);
	const proof = device.assert(options.data);
	const login = await call('/login/passkey', { proof, userId: 999, email: env.admin });
	expect(login.code).toBe(200);
	const { token } = login.data;
	const payload = await jwtUtils.verifyToken({ env }, token);
	expect(payload.userId).toBe(1);
	const stored = db.prepare('SELECT * FROM web_session WHERE session_id = ?').get(await sessionId(payload.token));
	expect(stored.expires_at).toBe(payload.exp * 1000);
	expect(JSON.stringify(stored)).not.toContain(payload.token);
	expect(await env.kv.get(kvConst.AUTH_INFO + 1)).toBeNull();
	expect((await call('/login/passkey', { proof })).code).toBe(403);
	expect((await call('/my/passkey/list', undefined, token)).data.list[0].passkeyId).toBe(key.passkeyId);
	expect((await call('/api-key/passkey/list', undefined, token)).code).toBe(403);
	expect((await call('/logout', undefined, token, 'DELETE')).code).toBe(200);
	await expectStoredSessions(1);
	expect((await call('/my/passkey/list', undefined, token)).code).toBe(401);
	expect((await call('/my/passkey/list', undefined, session)).code).toBe(200);
});

it('普通用户选择优先验证时仅确认在场即可登录，旧客户端仍须完成用户验证', async () => {
	await bind();
	const legacy = await call('/login/passkey/options', {});
	expect(legacy.data.userVerification).toBe('required');
	const denied = await call('/login/passkey', { proof: device.assert(legacy.data, { flags: 1 }) });
	expect(denied.code).toBe(403);
	await expectStoredSessions(1);

	const login = await call('/login/passkey', await presenceOnlyLogin());
	expect(login.code).toBe(200);
	expect((await call('/my/passkey/list', undefined, login.data.token)).code).toBe(200);
	await expectStoredSessions(2);
});

it('站长仅确认在场可直接登录，创建 API 密钥仍须完成用户验证', async () => {
	env.admin = email;
	const key = await bind();
	expect(key.scope).toBe('owner');
	const invalid = await presenceOnlyLogin();
	const input = await presenceOnlyLogin();
	invalid.proof.response.response.signature = input.proof.response.response.signature;
	expect((await call('/login/passkey', invalid)).code).toBe(403);
	expect(db.prepare('SELECT last_login_at FROM user_passkey').get().last_login_at).toBeNull();

	const login = await call('/login/passkey', input);
	expect(login.data).toEqual({ token: expect.any(String) });
	const { token } = login.data;
	const keys = await call('/my/passkey/list', undefined, token);
	expect(keys.data.list[0].lastLoginAt).toBeGreaterThan(0);
	expect((await call('/login/passkey', input)).code).toBe(403);
	await expectStoredSessions(2);

	const fields = { name: 'Archive', scopes: ['account:query'], days: 7 };
	const { data } = await call('/api-key/passkey/options', { action: 'create', ...fields }, token);
	expect(data.userVerification).toBe('required');
	const proof = device.assert(data, { flags: 1 });
	expect((await call('/api-key/create', { ...fields, proof }, token)).code).toBe(403);
	expect((await call('/api-key/list', undefined, token)).data).toEqual([]);
});

it('密码开关立即阻止密码登录、注册和后台新增，但允许已有凭证登录；关闭通行密钥后密码仍可用', async () => {
	await bind();
	db.exec('UPDATE setting SET password_login = 1');
	expect((await call('/login', { email, password, noVerifyPwd: true })).code).toBe(403);
	expect((await call('/register', { email, password })).code).toBe(403);
	const params = { email: 'new@example.com', password };
	await expect(userService.add({ env }, params)).rejects.toMatchObject({ code: 403 });
	const { hash, salt } = await cryptoUtils.hashPassword(password);
	const fields = { ...params, password: hash, salt, type: 1 };
	await expect(userService.insertPasswordUser({ env }, fields)).rejects.toMatchObject({ code: 403 });
	expect((await signIn()).code).toBe(200);
	db.exec('UPDATE setting SET password_login = 0, passkey_login = 1');
	expect(await userService.insertPasswordUser({ env }, fields)).toBe(2);
	expect((await call('/login/passkey/options', {})).code).toBe(403);
	expect((await call('/login', { email, password })).code).toBe(200);
});

it('普通用户改密不能仅依赖已登录会话，可使用个人凭证二次确认并撤销其他会话', async () => {
	await bind();
	const next = crypto.randomUUID();
	const change = auth => call('/my/resetPassword', { password: next, ...auth }, session, 'PUT');
	expect((await change({})).code).toBe(403);
	expect((await change({ currentPassword: 'wrong' })).code).toBe(403);
	const other = (await signIn()).data.token;
	const { data } = await call('/my/passkey/options', { action: 'password' }, session);
	const proof = device.assert(data);
	expect((await change({ proof })).code).toBe(200);
	await expectStoredSessions(1);
	expect((await change({ proof })).code).toBe(403);
	expect((await call('/my/passkey/list', undefined, other)).code).toBe(401);
	expect((await call('/my/passkey/list', undefined, session)).code).toBe(200);
	expect((await call('/login', { email, password: next })).code).toBe(200);
});

it('未绑定通行密钥的普通账号仍能用当前密码确认改密', async () => {
	const next = crypto.randomUUID();
	const result = await call('/my/resetPassword', { password: next, currentPassword: password }, session, 'PUT');
	expect(result.code).toBe(200);
	expect((await call('/login', { email, password: next })).code).toBe(200);
});

it('第三方重新授权必须匹配登录用户已关联的提供商与主体，不写关联、不签发会话', async () => {
	db.exec("INSERT INTO oauth(user_id,platform,oauth_user_id,username) VALUES(1,'github','42','before')");
	const oauth = { provider: 'github', code: 'local-code', redirectUri: origin + '/login' };
	const reauth = input => call('/my/passkey/registerOptions', { name, oauth: input }, session);
	const fetcher = vi.fn();
	vi.stubGlobal('fetch', fetcher);
	expect((await reauth({ ...oauth, provider: 'google' })).code).toBe(403);
	expect((await reauth({ ...oauth, redirectUri: 'https://other.example.com/login' })).code).toBe(403);
	expect(fetcher).not.toHaveBeenCalled();
	const reply = id => fetcher.mockResolvedValueOnce(Response.json({ access_token: 'local' }))
		.mockResolvedValueOnce(Response.json({ login: 'after', id }));
	reply(100);
	expect((await reauth(oauth)).code).toBe(403);
	reply(42);
	const { data, code } = await reauth(oauth);
	expect(code).toBe(200);
	expect((await call('/my/passkey/register', { name, proof: device.register(data) }, session)).code).toBe(200);
	expect(db.prepare('SELECT username FROM oauth').all()).toEqual([{ username: 'before' }]);
	await expectStoredSessions(1);
});

it('关闭密码后，已关联的第三方账号仍可正常登录，禁用账号不能建立会话', async () => {
	db.exec(`INSERT INTO oauth(user_id,platform,oauth_user_id) VALUES(1,'github','42');
		UPDATE setting SET password_login = 1`);
	const fetcher = vi.fn(async url => Response.json(url.endsWith('/user')
		? { login: 'member', id: 42 } : { access_token: 'local' }));
	vi.stubGlobal('fetch', fetcher);
	const signIn = () => call('/oauth/github/login', { code: 'local-only', redirectUri: origin + '/login' });
	const login = await signIn();
	expect(login.code).toBe(200);
	expect((await jwtUtils.verifyToken({ env }, login.data.token)).userId).toBe(1);
	db.exec('UPDATE user SET status = 1');
	expect((await signIn()).code).not.toBe(200);
	expect((await call('/my/sessions', undefined, login.data.token)).code).toBe(401);
	await expectStoredSessions(0);
});
