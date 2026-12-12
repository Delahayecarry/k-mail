import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import app from '../src/hono/webs';
import { dbInit } from '../src/init/init';
import kvConst from '../src/const/kv-const';
import cryptoUtils from '../src/utils/crypto-utils';
import jwtUtils from '../src/utils/jwt-utils';
import userService from '../src/service/user-service';
import { authenticator, localD1, origin } from './passkey-fixture';

let db, env, session, device;
const email = 'member@example.com';
const password = crypto.randomUUID();
const name = 'Personal device';

function call(path, body, token, method = body ? 'POST' : 'GET') {
	return app.request(origin + path, {
		method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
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

	const { data } = await call('/login/passkey/options', { userVerification: 'preferred' });
	expect(data.userVerification).toBe('preferred');
	expect(data.allowCredentials ?? []).toEqual([]);
	const login = await call('/login/passkey', {
		proof: device.assert(data, { flags: 1 }), userVerification: data.userVerification,
	});
	expect(login.code).toBe(200);
	expect(login.data).not.toHaveProperty('retryOptions');
	expect((await call('/my/passkey/list', undefined, login.data.token)).code).toBe(200);
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(2);
});

it('站长缺少用户验证时仅凭有效签名获取同一凭证的重试请求，验证成功后才建立会话', async () => {
	await bind();
	const options = () => call('/login/passkey/options', { userVerification: 'preferred' });
	const { data: first } = await options();
	env.admin = email;
	const invalid = device.assert(first, { flags: 1 });
	invalid.response.response.signature = device.assert(first).response.response.signature;
	const denied = await call('/login/passkey', { proof: invalid, userVerification: first.userVerification });
	expect(denied.code).toBe(403);
	expect(denied.data?.retryOptions).toBeUndefined();

	const { data } = await options();
	const pending = await call('/login/passkey', {
		proof: device.assert(data, { flags: 1 }), userVerification: data.userVerification,
	});
	expect(pending.code).toBe(200);
	expect(pending.data).toEqual({ retryOptions: expect.any(Object) });
	const { retryOptions } = pending.data;
	expect(retryOptions.challenge).not.toBe(data.challenge);
	expect(retryOptions.userVerification).toBe('required');
	expect(retryOptions.allowCredentials.map(item => item.id)).toEqual([device.credentialId]);
	const lastLogin = () => db.prepare('SELECT last_login_at FROM user_passkey').get().last_login_at;
	expect(lastLogin()).toBeNull();
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(1);

	const proof = device.assert(retryOptions);
	delete proof.response.response.userHandle;
	const login = await call('/login/passkey', { proof, userVerification: retryOptions.userVerification });
	expect(login.code).toBe(200);
	expect((await call('/my/passkey/list', undefined, login.data.token)).code).toBe(200);
	expect(lastLogin()).toBeGreaterThan(0);
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(2);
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
	expect((await env.kv.get(kvConst.AUTH_INFO + 1)).tokens).toHaveLength(2);
});
