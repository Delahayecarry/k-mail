import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import app from '../src/hono/webs';
import { dbInit } from '../src/init/init';
import kvConst from '../src/const/kv-const';
import cryptoUtils from '../src/utils/crypto-utils';
import jwtUtils from '../src/utils/jwt-utils';
import { getSessionUser } from '../src/security/user-context';
import userService from '../src/service/user-service';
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

async function expectStoredSessions(count) {
	const { tokens, sessions } = await env.kv.get(kvConst.AUTH_INFO + 1);
	expect(tokens).toHaveLength(count);
	expect(Object.keys(sessions).sort()).toEqual(tokens.sort());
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
	await expectStoredSessions(1);
});

it('旧摘要密码错误同样执行 PBKDF2，成功后升级摘要并清除限流', async () => {
	const salt = cryptoUtils.generateSalt();
	db.prepare('UPDATE user SET password = ?, salt = ?').run(await cryptoUtils.genHashPassword(password, salt), salt);
	const derive = vi.spyOn(cryptoUtils, 'pbkdf2');
	expect(await call('/login', { email, password: 'wrong' }, undefined, 'POST', { 'Accept-Language': 'zh-CN' }))
		.toEqual({ code: 501, message: '邮箱或密码错误' });
	expect(derive).toHaveBeenCalledOnce();
	expect(db.prepare('SELECT attempts FROM security_rate_limit').all()).toEqual([{ attempts: 1 }, { attempts: 1 }]);
	expect((await call('/login', { email, password })).code).toBe(200);
	expect(cryptoUtils.needsRehash(db.prepare('SELECT password FROM user').get().password)).toBe(false);
	expect(db.prepare('SELECT attempts FROM security_rate_limit').all()).toEqual([]);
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
	const stale = await env.kv.get(key);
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

it('退出时 KV 写入失败也不能继续使用旧凭证，跨日续期会移除残留记录', async () => {
	const other = (await call('/login', { email, password })).data.token;
	const key = kvConst.AUTH_INFO + 1;
	const list = () => call('/my/sessions', undefined, session);
	const before = (await list()).data;
	const put = vi.spyOn(env.kv, 'put').mockRejectedValueOnce(new Error('KV unavailable'));
	expect((await call('/logout', undefined, other, 'DELETE')).code).toBe(200);
	put.mockRestore();
	const stale = await env.kv.get(key);
	expect(stale.tokens).toHaveLength(2);
	expect((await call('/my/sessions', undefined, other)).code).toBe(401);
	expect(await getSessionUser(env, other)).toBeNull();
	stale.refreshTime = '2000-01-01T00:00:00Z';
	await env.kv.put(key, JSON.stringify(stale));
	expect((await list()).data).toEqual([before[0]]);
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
	const authInfo = await env.kv.get(kvConst.AUTH_INFO + 1);
	expect(authInfo.tokens).toContain(payload.token);
	expect(authInfo.user).not.toHaveProperty('password');
	expect(authInfo.user).not.toHaveProperty('salt');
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
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(1);

	const login = await call('/login/passkey', await presenceOnlyLogin());
	expect(login.code).toBe(200);
	expect((await call('/my/passkey/list', undefined, login.data.token)).code).toBe(200);
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(2);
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
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(2);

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
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(1);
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
	await expectStoredSessions(2);
});
