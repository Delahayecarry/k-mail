import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import app from '../src/hono/webs';
import { dbInit } from '../src/init/init';
import constant from '../src/const/constant';
import kvConst from '../src/const/kv-const';
import jwtUtils from '../src/utils/jwt-utils';
import { sessionId } from '../src/security/session-id';
import cryptoUtils from '../src/utils/crypto-utils';
import legacySessions from '../src/service/legacy-session-service';
import { authenticator, localD1, origin, seedLegacyPasskey } from './passkey-fixture';
import { API_KEY_SCOPES } from '../../shared/api-key-scopes.mts';

let db, env, sessions, owner, member, primary;
const password = crypto.randomUUID();
const createFields = { name: 'Archive', scopes: ['account:query'], days: 7 };

async function session(userId, email) {
	const token = crypto.randomUUID();
	const tokens = [...(sessions.get(kvConst.AUTH_INFO + userId)?.tokens ?? []), token];
	sessions.set(kvConst.AUTH_INFO + userId, { tokens, user: { userId, email }, refreshTime: new Date().toISOString() });
	return jwtUtils.generateToken({ env }, { userId, token, gen: constant.AUTH_GEN });
}

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	primary = null;
	sessions = new Map([[kvConst.SETTING, { emailPrefixFilter: '', syncDelete: 1 }]]);
	env = {
		db: localD1(db), domain: ['example.com'], kv: {
			get: async key => structuredClone(sessions.get(key) ?? null),
			put: async (key, value) => sessions.set(key, JSON.parse(value)),
			delete: async key => sessions.delete(key),
		},
		admin: 'owner@example.com', jwt_secret: crypto.randomUUID(),
	};
	// 以还没有密钥表的旧站开始。两个账号使用相同角色，只有 env.admin 是站长。
	await dbInit.intDB({ env });
	await dbInit.v2_4DB({ env });
	db.exec(`
		ALTER TABLE account ADD COLUMN all_receive INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN sort INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN expire_time TEXT;
		ALTER TABLE account ADD COLUMN is_temp INTEGER DEFAULT 0;
		ALTER TABLE setting ADD COLUMN github_switch INTEGER DEFAULT 1;
		ALTER TABLE setting ADD COLUMN google_switch INTEGER DEFAULT 1;
		ALTER TABLE setting ADD COLUMN linuxdo_switch INTEGER DEFAULT 1;
		INSERT INTO user(email,password,salt) VALUES ('owner@example.com','secret-hash','private-salt'), ('other@example.com','x','y');
		INSERT INTO account(user_id,email) SELECT user_id,email FROM user;
	`);
	const { hash, salt } = await cryptoUtils.hashPassword(password);
	db.prepare('UPDATE user SET password=?, salt=? WHERE user_id=1').run(hash, salt);
	owner = await session(1, env.admin);
	member = await session(2, 'other@example.com');
});

afterEach(() => db.close());

async function call(credential, path, method = 'GET', body, site = origin) {
	const response = await app.request(origin + path, {
		headers: { Authorization: credential, 'Content-Type': 'application/json', Origin: site },
		method, body: JSON.stringify(body),
	}, env);
	return response.json();
}

const passkey = (path, input) => call(owner, '/my/passkey/' + path, 'POST', input);
const issueOptions = input => call(owner, '/api-key/passkey/options', 'POST', input);

async function bindFirst() {
	primary = authenticator();
	const name = 'First';
	const { data } = await passkey('registerOptions', { name, password });
	expect(data.authenticatorSelection.userVerification).toBe('required');
	const result = await passkey('register', { name, proof: primary.register(data) });
	expect(result.code).toBe(200);
	return result.data.list[0];
}

async function approval(action, input, device = primary, options) {
	const payload = { action, ...input };
	const result = ['create', 'rotate'].includes(action) ? await issueOptions(payload) : await passkey('options', payload);
	expect(result.data?.userVerification).toBe('required');
	return device.assert(result.data, options);
}

async function create(scopes = ['account:query'], days = 7) {
	if (!primary) await bindFirst();
	const input = { name: 'Archive', scopes, days };
	const proof = await approval('create', input);
	const result = await call(owner, '/api-key/create', 'POST', { ...input, proof });
	expect(result.code).toBe(200);
	return result.data;
}
const ref = ({ keyId, version }) => ({ keyId, version });
const revoke = key => call(owner, `/api-key/revoke?${new URLSearchParams(ref(key))}`, 'DELETE');
const rotate = async key => call(owner, '/api-key/rotate', 'POST', { ...ref(key), proof: await approval('rotate', ref(key)) });

it('绑定一次即可登录并签发，API 页面不再接受单独的注册与移除', async () => {
	for (const path of ['registerOptions', 'register', 'remove']) {
		expect((await call(owner, '/api-key/passkey/' + path, 'POST', { password, name: 'Separate' })).code).toBe(410);
	}
	const item = await bindFirst();
	expect(item.scope).toBe('owner');
	expect((await call(owner, '/api-key/passkey/list')).data).toEqual([item]);
	expect(db.prepare('SELECT count(*) AS n FROM api_key_passkey').get().n).toBe(0);
	const challenge = (await call('', '/login/passkey/options', 'POST', {})).data;
	const proof = primary.assert(challenge);
	const { token } = (await call('', '/login/passkey', 'POST', { proof })).data;
	expect((await call(token, '/api-key/create', 'POST', { ...createFields, proof })).code).toBe(403);
	const createOptions = (await call(token, '/api-key/passkey/options', 'POST', { action: 'create', ...createFields })).data;
	expect(createOptions.allowCredentials.map(row => row.id)).toEqual([primary.credentialId]);
	const payload = { ...createFields, proof: primary.assert(createOptions) };
	expect((await call(token, '/api-key/create', 'POST', payload)).code).toBe(200);
	expect((await call(token, '/api-key/create', 'POST', payload)).code).toBe(403);
});

it('旧版站长凭证逐把验证后迁移，登录标识、签名计数和已签发的 API Token 均保留', async () => {
	const old = seedLegacyPasskey(db, 'api', { name: 'Legacy', counter: 3 });
	const spare = seedLegacyPasskey(db, 'api', { name: 'Spare' });
	const login = seedLegacyPasskey(db, 'login');
	// 旧版曾通过触发器禁止两张表出现相同的凭证，升级需兼容已有触发器。
	db.exec(`CREATE TRIGGER user_passkey_distinct BEFORE INSERT ON user_passkey
		WHEN EXISTS (SELECT 1 FROM api_key_passkey WHERE credential_id = NEW.credential_id)
		BEGIN SELECT RAISE(IGNORE); END;
		CREATE TRIGGER api_key_passkey_distinct BEFORE INSERT ON api_key_passkey
		WHEN EXISTS (SELECT 1 FROM user_passkey WHERE credential_id = NEW.credential_id)
		BEGIN SELECT RAISE(IGNORE); END`);
	await call(owner, '/api-key/list');
	const token = 'km_' + crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
	const digest = createHash('sha256').update(token).digest('hex');
	db.prepare(`INSERT INTO api_key (key_id, user_id, name, token_hash, hint, scopes, created_at)
		VALUES (?, 1, 'Existing', ?, 'hint', '["account:query"]', ?)`).run(crypto.randomUUID(), digest, Date.now());
	expect((await call(token, '/account/list')).code).toBe(200);
	const id = { passkeyId: old.passkeyId };
	const existing = (await call(owner, '/my/passkey/list')).data.list;
	expect(existing).toHaveLength(3);
	expect(existing.filter(row => row.scope === 'legacy')).toHaveLength(2);
	expect(existing.find(row => row.passkeyId === login.passkeyId).scope).toBe('login');
	expect((await issueOptions({ action: 'create', ...createFields })).code).toBe(428);
	expect((await passkey('registerOptions', { name: 'Extra', password })).code).not.toBe(200);
	const options = () => passkey('options', { ...id, action: 'migrate' });
	const migrate = proof => passkey('migrate', { ...id, proof });
	expect((await migrate(login.device.assert((await options()).data))).code).toBe(403);
	expect((await migrate(old.device.assert((await options()).data, { counter: 2 }))).code).toBe(403);
	const proof = old.device.assert((await options()).data, { counter: 4 });
	expect((await passkey('migrate', { passkeyId: spare.passkeyId, proof })).code).toBe(403);
	expect((await call(member, '/my/passkey/migrate', 'POST', { ...id, proof })).code).toBe(403);
	const result = await migrate(proof);
	expect(result.data?.list).toEqual(expect.arrayContaining([
		expect.objectContaining({ ...id, name: 'Legacy', scope: 'owner', createdAt: 123 }),
		expect.objectContaining({ passkeyId: spare.passkeyId, scope: 'legacy' }),
		expect.objectContaining({ passkeyId: login.passkeyId, scope: 'login' }),
	]));
	expect((await migrate(proof)).code).not.toBe(200);
	expect(db.prepare('SELECT passkey_id FROM api_key_passkey').all()).toEqual([{ passkey_id: spare.passkeyId }]);
	expect(db.prepare('SELECT * FROM user_passkey WHERE passkey_id = ?').get(old.passkeyId)).toMatchObject({
		credential_id: old.device.credentialId, user_handle: old.handle, counter: 4, public_key: old.device.publicKey,
	});
	const auth = (await call('', '/login/passkey/options', 'POST', {})).data;
	expect((await call('', '/login/passkey', 'POST', { proof: old.device.assert(auth, { counter: 5 }) })).code).toBe(200);
	const signing = await issueOptions({ action: 'create', ...createFields });
	expect(signing.data.allowCredentials.map(row => row.id)).toEqual([old.device.credentialId]);
	expect((await call(owner, '/api-key/create', 'POST', {
		...createFields, proof: old.device.assert(signing.data, { counter: 6 }),
	})).code).toBe(200);
	expect((await call(token, '/account/list')).code).toBe(200);
	expect(db.prepare("SELECT token_hash FROM api_key WHERE name = 'Existing'").get().token_hash).toBe(digest);
});

it('站长注销需针对本次操作验证，不能复用签发证明，也不能由批量删除接口绕过', async () => {
	await bindFirst();
	const remove = proof => call(owner, '/my/delete', 'DELETE', { proof });
	expect((await remove()).code).toBe(403);
	expect((await remove(await approval('create', createFields))).code).toBe(403);
	expect((await call(owner, '/user/delete?userIds=2,1', 'DELETE')).code).toBe(403);
	expect(db.prepare('SELECT count(*) AS n FROM user WHERE is_del = 0').get().n).toBe(2);
	const proof = await approval('deleteAccount');
	expect((await remove(proof)).code).toBe(200);
	expect(db.prepare('SELECT is_del FROM user WHERE user_id = 1').get().is_del).toBe(1);
	expect((await call(owner, '/api-key/list')).code).toBe(401);
});

it('只有站长登录会话可管理，完整授权也不能签发密钥、修改设置或调用未列入的接口', async () => {
	const { token, key } = await create(API_KEY_SCOPES);
	for (const auth of [member, token]) {
		for (const [method, path] of [
			['GET', 'list'], ['POST', 'create'], ['PUT', 'update'], ['PUT', 'setPaused'], ['POST', 'rotate'], ['DELETE', 'revoke'],
			['GET', 'passkey/list'], ['POST', 'passkey/registerOptions'], ['POST', 'passkey/register'],
			['POST', 'passkey/options'], ['POST', 'passkey/remove'],
		]) {
			const response = await call(auth, `/api-key/${path}`, method, method === 'GET' || method === 'DELETE' ? undefined : ref(key));
			expect(response.code).toBe(403);
		}
	}
	for (const [method, path] of [
		['GET', '/my/sessions'], ['POST', '/my/sessions/revoke'], ['PUT', '/my/resetPassword'],
		['POST', '/account/random'], ['GET', '/email/detail'],
		['GET', '/my/passkey/list'], ['POST', '/my/passkey/options'], ['POST', '/my/passkey/register'],
		['POST', '/my/passkey/enable'], ['POST', '/my/passkey/migrate'], ['POST', '/my/passkey/remove'],
		['GET', '/setting/query'], ['GET', '/user/allAccount'], ['GET', '/public/emailList'],
		['GET', '/email/list/extra'], ['DELETE', '/account/list'], ['GET', '/allEmail/batchDelete/preview'],
	]) expect((await call(token, path, method)).code).toBe(403);
	expect((await call(member, '/my/loginUserInfo')).data.permKeys).not.toContain('*');
	expect((await call(owner, '/my/loginUserInfo')).data.permKeys).toEqual(['*']);
	expect((await call(token, '/my/loginUserInfo')).data.permKeys).toEqual(API_KEY_SCOPES);
	expect((await call('', '/api-key/list')).code).toBe(401);
});

it('同一 IP 的旧会话在两端访问后可互相识别，未访问的会话仍未知，退出后清除记录', async () => {
	const mobile = await session(1, env.admin);
	await session(1, env.admin); // 升级后未再访问的第三个会话
	const authBefore = structuredClone(sessions.get(kvConst.AUTH_INFO + 1));
	const { iat } = await jwtUtils.verifyToken({ env }, owner);
	const computer = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36';
	const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
	const ip = '192.0.2.41';
	const visit = (token, ua, path = '/my/sessions') => app.request(origin + path, {
		headers: { Authorization: token, Origin: origin, 'User-Agent': ua, 'CF-Connecting-IP': ip },
	}, env).then(r => r.json());

	expect((await visit(owner, computer, '/my/loginUserInfo')).code).toBe(200);
	const { data: onPhone } = await visit(mobile, phone, '/my/sessions?userId=2');
	expect(onPhone).toHaveLength(3);
	expect(onPhone[0]).toMatchObject({ current: true, legacy: true, ip, device: expect.stringContaining('iPhone') });
	const mac = onPhone.find(row => row.os.includes('macOS'));
	expect(mac).toMatchObject({
		current: false, legacy: true, ip, browser: expect.stringContaining('Chrome'), loginAt: new Date(iat * 1000).toISOString(),
	});
	expect(new Date(mac.observedAt).toISOString()).toBe(mac.observedAt);
	const unknown = onPhone.find(row => !row.observedAt);
	expect(unknown).toMatchObject({ current: false, legacy: true, ip: '', os: '', browser: '', device: '', loginAt: null });

	const { data: onComputer } = await visit(owner, computer);
	expect(onComputer).toContainEqual({ ...onPhone[0], current: false });
	expect(sessions.get(kvConst.AUTH_INFO + 1)).toEqual(authBefore);
	expect((await call(mobile, '/logout', 'DELETE')).code).toBe(200);
	expect((await visit(owner, computer)).data).toHaveLength(2);
	expect(db.prepare('SELECT count(*) AS n FROM legacy_session_device').get().n).toBe(1);
	expect((await call(member, '/my/sessions?userId=1')).data).toHaveLength(1);
});

it('新登录保留原会话，访问旧会话前无法推测设备信息', async () => {
	const login = await call('', '/login', 'POST', { email: env.admin, password });
	expect(login.code).toBe(200);
	const { data } = await call(login.data.token, '/my/sessions');
	expect(data).toMatchObject([
		{ current: true, legacy: false },
		{ current: false, legacy: true, ip: '', os: '', browser: '', device: '', loginAt: null },
	]);
	expect((await call(owner, '/my/sessions')).data).toContainEqual({ ...data[0], current: false });
});

it('批量退出只处理确认时选中的本人旧会话，包含未识别会话，保留后来的登录', async () => {
	const phone = await session(1, env.admin);
	const unknown = await session(1, env.admin);
	await app.request(origin + '/my/sessions', {
		headers: { Authorization: phone, 'CF-Connecting-IP': '192.0.2.42' },
	}, env);
	const read = auth => call(auth, '/my/sessions');
	const remove = sessionIds => call(owner, '/my/sessions/revoke', 'POST', { sessionIds });
	const [current, pending, recorded] = (await read(owner)).data;
	const foreign = (await read(member)).data[0];
	expect(pending.observedAt).toBeUndefined();
	expect(recorded.ip).toBe('192.0.2.42');
	expect((await remove([recorded.sessionId, foreign.sessionId])).code).toBe(409);
	expect((await read(member)).code).toBe(200);
	const later = (await call('', '/login', 'POST', { email: env.admin, password })).data.token;
	const result = await remove([recorded.sessionId, pending.sessionId]);
	expect(result.code).toBe(200);
	expect(result.data.map(row => row.sessionId)).toEqual([current.sessionId, (await read(later)).data[0].sessionId]);
	expect((await read(phone)).code).toBe(401);
	expect((await read(unknown)).code).toBe(401);
	expect(db.prepare('SELECT 1 FROM legacy_session_device WHERE ip = ?').get(recorded.ip)).toBeUndefined();
});

it('旧会话并发补录互不覆盖，过期信息不可见，禁用账号清除剩余记录', async () => {
	const other = await session(1, env.admin);
	const visit = (token, ip) => app.request(origin + '/my/sessions', {
		headers: { Authorization: token, 'CF-Connecting-IP': ip },
	}, env).then(r => r.json());
	const count = () => db.prepare('SELECT count(*) AS n FROM legacy_session_device').get().n;
	await Promise.all([visit(owner, '192.0.2.1'), visit(other, '192.0.2.2')]);
	const { data } = await visit(owner, '192.0.2.3');
	expect(data.map(row => row.ip)).toEqual(['192.0.2.3', '192.0.2.2']);
	expect(count()).toBe(2);
	db.exec("UPDATE legacy_session_device SET observed_at = 0 WHERE ip = '192.0.2.2'");
	expect((await visit(owner, '192.0.2.3')).data[1]).toMatchObject({ ip: '', loginAt: null });
	await legacySessions.cleanup({ env });
	expect(count()).toBe(1);
	db.exec('UPDATE user SET status = 1 WHERE user_id = 1');
	expect((await visit(owner, '192.0.2.3')).code).toBe(401);
	expect(count()).toBe(0);
});

it('管理员删除账号后清除该账号的会话和设备记录', async () => {
	const { hash, salt } = await cryptoUtils.hashPassword(password);
	db.prepare('UPDATE user SET password=?, salt=? WHERE user_id=2').run(hash, salt);
	const login = await call('', '/login', 'POST', { email: 'other@example.com', password });
	expect(login.code).toBe(200);
	expect((await call(owner, '/user/delete?userIds=2', 'DELETE')).code).toBe(200);
	expect(sessions.has(kvConst.AUTH_INFO + 2)).toBe(false);
	expect((await call(login.data.token, '/my/sessions')).code).toBe(401);
	expect((await call(owner, '/my/sessions')).code).toBe(200);
});

it('旧 KV 只迁移一次，撤销记录不会导入，软删除后即使恢复账号也不能恢复旧凭据', async () => {
	const stale = structuredClone(sessions.get(kvConst.AUTH_INFO + 2));
	const extra = await session(2, 'other@example.com');
	const claims = await jwtUtils.verifyToken({ env }, extra);
	const id = await sessionId(claims.token);
	await call(owner, '/my/sessions');
	db.prepare('INSERT INTO session_revocation VALUES (2,?,?)').run(id, Date.now());
	expect((await call(extra, '/my/sessions')).code).toBe(401);
	expect((await call(member, '/my/sessions')).data).toHaveLength(1);
	expect((await call(member, '/my/delete', 'DELETE')).code).toBe(200);
	sessions.set(kvConst.AUTH_INFO + 2, stale);
	expect((await call(member, '/account/list')).code).toBe(401);
	expect((await call(owner, '/user/restore', 'PUT', { userId: 2 })).code).toBe(200);
	expect((await call(member, '/my/sessions')).code).toBe(401);
	expect((await call(member, '/my/sessions/revoke', 'POST', {})).code).toBe(401);
});

const appearance = {
	mode: 'system', visualStyle: 'liquidGlass', darkColorTheme: 'midnight', lightColorTheme: 'raycastLight',
	accentColor: 'theme', glassIntensity: 'balanced', ambientGlow: false,
	uiDensity: 'comfortable', fontScale: 'default', readerTheme: 'auto',
};

it('个人外观跨会话恢复，首次导入不覆盖已保存的值，账号之间独立且随账号彻底删除', async () => {
	const read = async auth => (await call(auth, '/my/loginUserInfo')).data.appearance;
	const updated = { ...appearance, mode: 'dark', darkColorTheme: 'nordDark', ambientGlow: true };
	const initial = '/my/appearance?initial=1';
	const otherSession = await session(2, 'other@example.com');
	expect(await read(member)).toBeNull();
	expect((await call(member, initial, 'PUT', appearance)).data).toEqual(appearance);
	expect(await read(otherSession)).toEqual(appearance);
	expect((await call(otherSession, '/my/appearance', 'PUT', updated)).data).toEqual(updated);
	expect((await call(member, initial, 'PUT', appearance)).data).toEqual(updated);
	expect(await read(owner)).toBeNull();
	expect((await call(owner, '/my/appearance', 'PUT', appearance)).data).toEqual(appearance);
	expect(await read(member)).toEqual(updated);
	db.exec('DELETE FROM user WHERE user_id = 2');
	expect((await call(member, '/my/appearance', 'PUT', updated)).code).toBe(401);
	expect(db.prepare('SELECT user_id FROM user_appearance').all()).toEqual([{ user_id: 1 }]);
	expect(await read(owner)).toEqual(appearance);
});

it('个人外观拒绝未登录、API 密钥和非法字段，读取外观失败不阻断登录', async () => {
	const save = (auth, body) => call(auth, '/my/appearance', 'PUT', body);
	expect((await save('', appearance)).code).toBe(401);
	expect((await save(owner, appearance)).code).toBe(200);
	const { token } = await create(API_KEY_SCOPES);
	expect((await save(token, appearance)).code).toBe(403);
	const info = await call(token, '/my/loginUserInfo');
	expect(info.code).toBe(200);
	expect(info.data).not.toHaveProperty('appearance');
	for (const patch of [
		{ userId: 2 }, { mailSplitWidth: 300 }, { mode: 'invalid' }, { ambientGlow: 'true' },
		{ darkColorTheme: 'raycastLight' }, { lightColorTheme: 'midnight' }, { fontScale: undefined },
	]) expect((await save(owner, { ...appearance, ...patch })).code).toBe(400);
	expect((await call(owner, '/my/loginUserInfo')).data.appearance).toEqual(appearance);
	db.exec("UPDATE user_appearance SET appearance = 'invalid json'");
	const fallback = await call(owner, '/my/loginUserInfo');
	expect(fallback.code).toBe(200);
	expect(fallback.data).not.toHaveProperty('appearance');
});

it('仅签发时返回明文，按站长身份精确授权，独立于登录会话，旧 public 密钥失效', async () => {
	const { token, key } = await create();
	const stored = db.prepare('SELECT * FROM api_key').get();
	expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
	expect(JSON.stringify(stored)).not.toContain(token);
	expect(key.expiresAt - key.createdAt).toBe(7 * 86400_000);
	expect(key.hint.endsWith(token.slice(-4))).toBe(true);
	expect((await call(token, '/user/list')).code).toBe(403);
	expect((await call(`Bearer ${token}`, '/account/list')).code).toBe(401);
	expect((await call(owner, '/api-key/list')).data[0].lastUsedAt).toBeNull();
	expect((await call(token, '/account/list?userId=2')).data).toMatchObject([{ userId: 1, email: env.admin }]);
	const listed = (await call(owner, '/api-key/list')).data;
	expect(listed[0].lastUsedAt).toBeGreaterThan(0);
	expect(JSON.stringify(listed)).not.toContain(token);
	expect(JSON.stringify(listed)).not.toContain(stored.token_hash);
	const legacy = crypto.randomUUID();
	sessions.set('public_key:', legacy);
	expect((await call(owner, '/logout', 'DELETE')).code).toBe(200);
	expect((await call(owner, '/api-key/list')).code).toBe(401);
	expect((await call(token, '/account/list')).code).toBe(200);
	expect((await call(legacy, '/account/list')).code).toBe(401);
	const signedIn = await call('', '/login', 'POST', { email: env.admin, password });
	for (const credential of ['', legacy, member, signedIn.data.token]) {
		for (const path of ['/public/emailList', '/public/addUser']) {
			expect((await call(credential, path, 'POST', {})).code).toBe(401);
		}
	}
});

it('停用旧签发入口，任何输入均返回相同的迁移提示且不读取凭据或写入 KV', async () => {
	const disabled = { ...env, db: undefined, kv: undefined };
	for (const body of ['{', '{}', JSON.stringify({ email: env.admin, password }),
		JSON.stringify({ email: 'other@example.com', password })]) {
		const response = await app.request(origin + '/public/genToken', {
			method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Accept-Language': 'zh-CN' },
		}, disabled);
		expect(response.status).toBe(410);
		expect(await response.json()).toEqual({ code: 410, message: '旧版令牌签发已停用，请在管理中心创建按接口授权的 API 密钥' });
	}
});

it('批量建号和正文检索单独授权，旧权限不可用，撤销后立即拒绝', async () => {
	const add = '/public/addUser';
	const read = '/public/emailList';
	const prior = await create(API_KEY_SCOPES.filter(s => !['user:batch-add', 'all-email:search'].includes(s)));
	const writer = await create(['user:batch-add']);
	const reader = await create(['all-email:search']);
	const email = "o'brien@example.com";
	const input = { list: [{ email, password: crypto.randomUUID() }] };
	for (const credential of [prior.token, reader.token]) {
		expect((await call(credential, add, 'POST', input)).code).toBe(403);
	}
	for (const credential of [prior.token, writer.token]) {
		expect((await call(credential, read, 'POST', {})).code).toBe(403);
	}
	expect((await call(writer.token, add, 'POST', { list: [{ email, roleName: 'staff' }] })).code).toBe(403);
	expect((await call(writer.token, add, 'POST', input)).code).toBe(200);
	expect(db.prepare('SELECT email FROM user WHERE email=?').get(email)).toEqual({ email });
	db.prepare('INSERT INTO email(account_id,user_id,to_email,text) VALUES(2,2,?,?)').run(email, 'local fixture');
	expect((await call(reader.token, read, 'POST', { toEmail: email, size: '1', num: 1 })).data)
		.toEqual([expect.objectContaining({ toEmail: email, text: 'local fixture' })]);
	for (const params of [null, { size: -1 }, { size: 51 }, { num: 0 }, { toEmail: [] }]) {
		expect((await call(reader.token, read, 'POST', params)).code).toBe(400);
	}
	expect((await revoke(reader.key)).code).toBe(200);
	expect((await call(reader.token, read, 'POST', {})).code).toBe(401);
});

it('旧版 JWT 和旧 KV 会话不再能访问后台，旧 token 也不进入新设备列表', async () => {
	const sessionToken = crypto.randomUUID();
	const old = await jwtUtils.generateToken({ env }, { userId: 1, gen: 1, token: sessionToken });
	sessions.set('auth-uid:1', { user: { userId: 1, email: env.admin }, tokens: [sessionToken] });
	expect((await call(old, '/my/loginUserInfo')).code).toBe(401);
	const signedIn = await call('', '/login', 'POST', { email: env.admin, password });
	expect(signedIn.code).toBe(200);
	const auth = sessions.get(kvConst.AUTH_INFO + 1);
	expect(auth.tokens).not.toContain(sessionToken);
	expect(auth.user).toEqual({ userId: 1, email: env.admin });
	expect((await call(signedIn.data.token, '/my/loginUserInfo')).data.permKeys).toEqual(['*']);
	auth.tokens.push(sessionToken);
	expect((await call(old, '/my/loginUserInfo')).code).toBe(401);
});

it('编辑、停用、恢复、轮换和撤销即时生效，旧页面不能覆盖新版本或复活密钥', async () => {
	const first = await create();
	const other = await create(['account:query'], 0);
	expect(other.key.expiresAt).toBeNull();
	const edited = (await call(owner, '/api-key/update', 'PUT', { ...ref(first.key), name: 'Reader', scopes: ['my:query'] })).data;
	expect((await call(first.token, '/account/list')).code).toBe(403);
	expect((await call(first.token, '/my/loginUserInfo')).code).toBe(200);
	expect((await rotate(first.key)).code).toBe(409);
	const pause = (key, paused) => call(owner, '/api-key/setPaused', 'PUT', { ...ref(key), paused });
	const stopped = (await pause(edited, true)).data;
	expect((await call(first.token, '/my/loginUserInfo')).code).toBe(401);
	expect((await rotate(stopped)).code).toBe(409);
	const resumed = (await pause(stopped, false)).data;
	expect((await call(first.token, '/my/loginUserInfo')).code).toBe(200);
	expect((await call(owner, '/api-key/rotate', 'POST', ref(resumed))).code).toBe(403);
	const rotated = (await rotate(resumed)).data;
	expect(rotated.key).toMatchObject({ name: 'Reader', scopes: ['my:query'], expiresAt: first.key.expiresAt, lastUsedAt: null });
	expect((await call(first.token, '/my/loginUserInfo')).code).toBe(401);
	expect((await call(rotated.token, '/my/loginUserInfo')).code).toBe(200);
	const revoked = (await revoke(rotated.key)).data;
	expect(revoked.revokedAt).toBeGreaterThan(0);
	expect((await pause(revoked, false)).code).toBe(409);
	expect((await call(rotated.token, '/my/loginUserInfo')).code).toBe(401);
	expect((await call(other.token, '/account/list')).code).toBe(200);
	expect((await call(owner, '/api-key/list')).data).toContainEqual(revoked);
});

it('轮换验证只能用于指定密钥和版本一次，不能用于签发其他密钥', async () => {
	const first = await create();
	const second = await create();
	const proof = await approval('rotate', ref(first.key));
	const confirm = args => call(owner, '/api-key/rotate', 'POST', { ...args, proof });
	expect((await call(owner, '/api-key/create', 'POST', { ...createFields, proof })).code).toBe(403);
	expect((await confirm(ref(second.key))).code).toBe(403);
	expect((await confirm({ ...ref(first.key), version: first.key.version + 1 })).code).toBe(403);
	const results = await Promise.all([confirm(ref(first.key)), confirm(ref(first.key))]);
	expect(results.map(row => row.code).sort()).toEqual([200, 403]);
	expect((await call(second.token, '/account/list')).code).toBe(200);
});

it('到期、切换站长或账号停用后不再放行，恢复账号不会恢复旧密钥', async () => {
	const expired = await create();
	db.prepare('UPDATE api_key SET expires_at = ?').run(Date.now());
	expect((await call(expired.token, '/account/list')).code).toBe(401);
	expect((await rotate(expired.key)).code).toBe(409);
	expect((await revoke(expired.key)).code).toBe(200);
	const { token, key } = await create();
	env.admin = 'other@example.com';
	expect((await call(token, '/account/list')).code).toBe(401);
	expect((await call(member, '/api-key/list')).data).toEqual([]);
	expect((await call(member, '/api-key/setPaused', 'PUT', { ...ref(key), paused: true })).code).toBe(409);
	env.admin = 'owner@example.com';
	db.exec('UPDATE user SET status=1 WHERE user_id=1');
	expect((await call(owner, '/api-key/list')).code).toBe(401);
	db.exec('UPDATE user SET status=0 WHERE user_id=1');
	expect((await call(owner, '/api-key/list')).code).toBe(401);
	expect((await call(token, '/account/list')).code).toBe(401);
});

it('用户列表不返回密码材料，用户管理授权不能禁用或删除站长', async () => {
	const { token } = await create(['user:query', 'user:set-status', 'user:delete']);
	const users = await call(token, '/user/list');
	expect(users.data.list).toHaveLength(2);
	for (const row of users.data.list) {
		expect(row).not.toHaveProperty('password');
		expect(row).not.toHaveProperty('salt');
		expect(row).not.toHaveProperty('passkeyCount');
	}
	expect((await call(token, '/user/list?passkey=bound')).code).toBe(403);
	expect((await call(token, '/user/passkeys?userId=2')).code).toBe(403);
	expect((await call(token, '/user/passkeys/revoke', 'POST', {})).code).toBe(403);
	expect((await call(token, '/user/setStatus', 'PUT', { userId: 1, status: 1 })).code).toBe(403);
	expect((await call(token, '/user/delete?userIds=2,1', 'DELETE')).code).toBe(403);
});

it('用户身份、邮箱片段、状态和 Passkey 筛选在分页前组合，站长与同一默认身份分开统计', async () => {
	db.exec(`INSERT INTO user(email,password,salt,type,status,is_del,active_time) VALUES
		('sales@example.com','x','y',2,0,0,'2026-12-03'),
		('support@example.com','x','y',2,1,0,'2026-12-02'),
		('deleted@example.com','x','y',2,1,1,'2026-12-01');
		INSERT INTO oauth(user_id,platform,oauth_user_id) VALUES (3,'google','10'),(3,'github','11')`);
	const read = async params => (await call(owner, `/user/list?${params}`)).data;
	expect((await read('roleId=0')).list.map(row => row.userId)).toEqual([1]);
	expect((await read('roleId=1')).list.map(row => row.userId)).toEqual([2]);
	seedLegacyPasskey(db, 'login', { userId: 3 });
	seedLegacyPasskey(db, 'login', { userId: 3 });
	seedLegacyPasskey(db, 'login', { userId: 4 });
	const data = await read('roleId=2&keyword=AMPLE&passkey=bound&size=1&num=2');
	expect(data).toMatchObject({ total: 2, counts: { all: 2, active: 1, banned: 1, deleted: 0 } });
	expect(data.list).toMatchObject([{ userId: 3, passkeyCount: 2, platform: 'github' }]);
	expect((await read('roleId=2&sort=activity')).list.map(row => row.userId)).toEqual([3, 4, 5]);
	expect((await read('roleId=2&status=1')).list.map(row => row.userId)).toEqual([4]);
	expect((await read('roleId=2&passkey=unbound&isDel=1')).list.map(row => row.userId)).toEqual([5]);
	expect((await read('keyword=%233')).list.map(row => row.userId)).toEqual([3]);
	expect((await read('keyword=%25')).total).toBe(0);
	expect((await read('roleId=2&num=4&size=1')).list).toEqual([]);
	for (const input of ['roleId=oops', 'passkey=unknown', 'size=-1', 'num=0']) {
		expect((await call(owner, '/user/list?' + input)).code).toBe(400);
	}
});

it('跨用户凭证管理仅站长可用，授权绑定目标用户、精确凭证及是否下线，不能重放', async () => {
	await bindFirst();
	const a = seedLegacyPasskey(db, 'login', { userId: 2, name: 'Laptop' });
	const b = seedLegacyPasskey(db, 'login', { userId: 2, name: 'Mobile' });
	const path = '/user/passkeys?userId=2';
	const revoke = (input, auth = owner) => call(auth, '/user/passkeys/revoke', 'POST', input);
	const intent = { userId: 2, passkeyIds: [a.passkeyId], signOut: false };
	expect((await call('', path)).code).toBe(401);
	expect((await call(member, path)).code).toBe(403);
	expect((await call(owner, '/user/passkeys?userId=1')).code).toBe(403);
	db.exec(`INSERT INTO role_perm (role_id,perm_id) SELECT 1,perm_id FROM perm WHERE perm_key='user:query';
		INSERT INTO user(email,password,salt) VALUES ('third@example.com','x','y')`);
	expect((await call(member, '/user/list')).code).toBe(200);
	expect((await call(member, '/user/passkeys?userId=3')).code).toBe(403);
	expect((await revoke({ ...intent, userId: 3 }, member)).code).toBe(403);
	const data = (await call(owner, path)).data;
	expect(data.list).toHaveLength(2);
	expect(data.list.map(k => k.name).sort()).toEqual(['Laptop', 'Mobile']);
	for (const item of data.list) {
		expect(Object.keys(item).sort()).toEqual(['createdAt', 'lastLoginAt', 'lastUsedAt', 'name', 'origin', 'passkeyId']);
	}
	expect((await revoke(intent)).code).toBe(403);
	expect((await revoke(intent, member)).code).toBe(403);
	const noUserVerification = await approval('revokeUserPasskeys', intent, primary, { flags: 1 });
	expect((await revoke({ ...intent, proof: noUserVerification })).code).toBe(403);
	const proof = await approval('revokeUserPasskeys', intent);
	for (const changed of [{ signOut: true }, { userId: 1 }, { passkeyIds: [b.passkeyId] }]) {
		expect((await revoke({ ...intent, proof, ...changed })).code).toBe(403);
	}
	expect((await revoke({ ...intent, proof })).data.list).toMatchObject([{ passkeyId: b.passkeyId }]);
	expect((await revoke({ ...intent, proof })).code).toBe(403);
	expect((await call(member, '/my/sessions')).code).toBe(200);
	const options = await call('', '/login/passkey/options', 'POST', {});
	expect((await call('', '/login/passkey', 'POST', { proof: a.device.assert(options.data) })).code).toBe(403);
});

it('批量设置身份沿用权限检查，用户不存在、站长、已删除或重复选择时不部分写入', async () => {
	db.exec(`INSERT INTO role(role_id,name) VALUES (2,'Group');
		INSERT INTO user(email, password, salt, is_del) VALUES ('new@example.com','x','y',0), ('deleted@example.com','x','y',1)`);
	const change = (userIds, auth = owner, type = 2) => call(auth, '/user/setType', 'PUT', { userIds, type });
	const roles = () => db.prepare('SELECT type FROM user ORDER BY user_id').all().map(row => row.type);
	expect((await change([2, 3], member)).code).toBe(403);
	for (const ids of [[2, 1], [2, 4], [2, 88], [2, 2], []]) {
		expect((await change(ids)).code).not.toBe(200);
	}
	expect((await change([2, 3], owner, 99)).code).toBe(409);
	expect(roles()).toEqual([1, 1, 1, 1]);
	expect((await change([2, 3])).code).toBe(200);
	expect(roles()).toEqual([1, 2, 2, 1]);
	expect((await call(owner, '/user/setType', 'PUT', { userId: 3, type: 1 })).code).toBe(200);
	expect(roles()).toEqual([1, 2, 1, 1]);
});

it('撤销目标变更或关闭密码登录时不误删凭证、不误退设备；成功后按选择下线', async () => {
	await bindFirst();
	const a = seedLegacyPasskey(db, 'login', { userId: 2 });
	const b = seedLegacyPasskey(db, 'login', { userId: 2 });
	const intent = { userId: 2, passkeyIds: [a.passkeyId, b.passkeyId], signOut: true };
	const revoke = async input => call(owner, '/user/passkeys/revoke', 'POST', {
		...input, proof: await approval('revokeUserPasskeys', input),
	});
	expect((await call(member, '/my/sessions')).code).toBe(200);
	expect((await revoke({ ...intent, passkeyIds: [a.passkeyId, crypto.randomUUID()] })).code).toBe(409);
	db.exec('UPDATE setting SET password_login=1');
	expect((await revoke(intent)).code).toBe(409);
	expect((await call(member, '/my/sessions')).code).toBe(200);
	expect((await call(owner, '/user/passkeys?userId=2')).data.list).toHaveLength(2);
	db.exec('UPDATE setting SET password_login=0');
	expect((await revoke(intent)).data.list).toEqual([]);
	expect((await call(member, '/my/sessions')).code).toBe(401);
	expect((await call(owner, '/my/sessions')).code).toBe(200);
});

it('拒绝空名称、无权限、通配符、未知接口、重复授权和非法有效期', async () => {
	const valid = { name: 'Inbox', scopes: ['email:query'], days: 30 };
	for (const invalid of [
		{ name: ' ' }, { name: 'a'.repeat(41) }, { scopes: [] }, { scopes: ['*'] }, { scopes: ['setting:query'] },
		{ scopes: ['email:query', 'email:query'] }, { days: -1 }, { days: '0' }, { days: null },
	]) {
		expect((await call(owner, '/api-key/create', 'POST', { ...valid, ...invalid })).code).toBe(400);
	}
	expect((await call(owner, '/api-key/list')).data).toEqual([]);
});

it('仅有站长会话无法签发或先改密码再首绑，首绑需要当前密码和经过用户验证的凭证', async () => {
	expect((await call(owner, '/api-key/create', 'POST', createFields)).code).toBe(403);
	expect((await issueOptions({ action: 'create', ...createFields })).code).toBe(428);
	expect((await call(owner, '/my/resetPassword', 'PUT', { password: 'new-pwd' })).code).toBe(403);
	expect((await call(owner, '/user/setPwd', 'PUT', { password: 'new-pwd', userId: 1 })).code).toBe(403);
	expect((await passkey('registerOptions', { name: 'First', password: 'wrong' })).code).toBe(403);
	const pending = await passkey('registerOptions', { name: 'First', password });
	const device = authenticator();
	const noUV = device.register(pending.data, 0x41);
	expect((await passkey('register', { name: 'First', proof: noUV })).code).toBe(403);
	const other = await passkey('registerOptions', { name: 'Other', password });
	const item = await bindFirst();
	expect(item).not.toHaveProperty('publicKey');
	expect((await passkey('register', { name: 'Other', proof: device.register(other.data) })).code).toBe(409);
	expect((await passkey('registerOptions', { name: 'Other', password })).code).toBe(403);
	expect((await call(owner, '/api-key/create', 'POST', createFields)).code).toBe(403);
	expect((await call(owner, '/api-key/list')).data).toEqual([]);
});

it('签名绑定站长会话、来源、用途和具体授权内容，零计数器凭证也只能使用一次', async () => {
	await bindFirst();
	const proof = await approval('create', createFields);
	const request = { ...createFields, proof };
	const second = (await call('', '/login', 'POST', { email: env.admin, password })).data.token;
	expect((await call(second, '/api-key/create', 'POST', request)).code).toBe(403);
	expect((await call(owner, '/api-key/create', 'POST', request, 'https://other.example.com')).code).toBe(403);
	expect((await call(owner, '/api-key/rotate', 'POST', { keyId: crypto.randomUUID(), version: 1, proof })).code).toBe(403);
	for (const change of [{ name: 'Changed' }, { scopes: ['user:query'] }, { days: 0 }]) {
		expect((await call(owner, '/api-key/create', 'POST', { ...request, ...change })).code).toBe(403);
	}
	const results = await Promise.all([1, 2].map(() => call(owner, '/api-key/create', 'POST', request)));
	expect(results.map(r => r.code).sort()).toEqual([200, 403]);
	expect((await call(owner, '/api-key/list')).data).toHaveLength(1);
});

it('站长已绑定时改密同时要求原密码与当次凭证，改密前的待验证请求作废', async () => {
	await bindFirst();
	const proof = await approval('create', createFields);
	const change = input => call(owner, '/my/resetPassword', 'PUT', { password: crypto.randomUUID(), ...input });
	expect((await change({ currentPassword: password })).code).toBe(403);
	expect((await change({ proof: await approval('password') })).code).toBe(403);
	expect((await change({ currentPassword: password, proof })).code).toBe(403);
	const result = await change({ currentPassword: password, proof: await approval('password') });
	expect(result.code).toBe(200);
	expect((await call(owner, '/api-key/create', 'POST', { ...createFields, proof })).code).toBe(403);
	expect((await create()).key.scopes).toEqual(['account:query']);
});

it('拒绝无用户验证、错误网站、错误签名、过期挑战和倒退的签名计数器', async () => {
	await bindFirst();
	const submit = proof => call(owner, '/api-key/create', 'POST', { ...createFields, proof });
	for (const args of [{ flags: 1 }, { flags: 4 }, { rpID: 'another.example.com' }, { site: 'https://another.example.com' }]) {
		expect((await submit(await approval('create', createFields, primary, args))).code).toBe(403);
	}
	const invalid = await approval('create', createFields);
	invalid.response.response.signature = (await approval('create', createFields)).response.response.signature;
	expect((await submit(invalid)).code).toBe(403);
	const stale = await approval('create', createFields);
	db.exec('UPDATE user_passkey_challenge SET expires_at = 0');
	expect((await submit(stale)).code).toBe(403);
	expect((await submit(await approval('create', createFields, primary, { counter: 5 }))).code).toBe(200);
	expect((await submit(await approval('create', createFields, primary, { counter: 4 }))).code).toBe(403);
	expect((await call(owner, '/api-key/list')).data).toHaveLength(1);
});

it('备份凭证要由已绑定的 Passkey 授权，不能从另一个站点重新首绑，移除后至少留一把', async () => {
	const first = await bindFirst();
	const otherOrigin = 'https://frontend.example.com';
	env.cors_allowed_origins = otherOrigin;
	expect((await call(owner, '/my/passkey/registerOptions', 'POST', { name: 'Alt', password }, otherOrigin)).code).toBe(403);
	const name = 'Spare';
	const backup = authenticator();
	const opts = await passkey('registerOptions', { name, proof: await approval('add', { name }) });
	const added = await passkey('register', { name, proof: backup.register(opts.data) });
	expect(added.data.list).toHaveLength(2);
	const target = { passkeyId: first.passkeyId };
	expect((await passkey('remove', { ...target, proof: await approval('remove', target, primary) })).code).toBe(403);
	const removed = await passkey('remove', { ...target, proof: await approval('remove', target, backup) });
	expect(removed.data.list).toMatchObject([{ name }]);
	expect((await passkey('options', { action: 'remove', passkeyId: removed.data.list[0].passkeyId })).code).toBe(403);
	expect((await call(owner, '/api-key/create', 'POST', { ...createFields, proof: await approval('create', createFields, primary) })).code).toBe(403);
});
