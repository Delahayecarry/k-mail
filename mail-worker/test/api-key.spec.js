import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import app from '../src/hono/webs';
import { dbInit } from '../src/init/init';
import constant from '../src/const/constant';
import kvConst from '../src/const/kv-const';
import jwtUtils from '../src/utils/jwt-utils';
import cryptoUtils from '../src/utils/crypto-utils';
import { authenticator, origin } from './passkey-fixture';
import { API_KEY_SCOPES } from '../../shared/api-key-scopes.mts';

let db, env, sessions, owner, member, primary;
const password = crypto.randomUUID();
const createFields = { name: 'Archive', scopes: ['account:query'], days: 7 };

function localD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		first: async () => db.prepare(sql).get(...args) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		run: async () => ({ meta: db.prepare(sql).run(...args) }),
		raw: async () => {
			const stmt = db.prepare(sql);
			stmt.setReturnArrays(true);
			return stmt.all(...args);
		},
	});
	return { prepare, batch: statements => Promise.all(statements.map(s => s.all())) };
}

async function session(userId, email) {
	const token = crypto.randomUUID();
	const tokens = [...(sessions.get(kvConst.AUTH_INFO + userId)?.tokens ?? []), token];
	sessions.set(kvConst.AUTH_INFO + userId, { tokens, user: { userId, email }, refreshTime: new Date().toISOString() });
	return jwtUtils.generateToken({ env }, { userId, token, gen: constant.AUTH_GEN });
}

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	primary = null;
	sessions = new Map();
	env = {
		db: localD1(db), kv: {
			get: async key => sessions.get(key) ?? null,
			put: async (key, value) => sessions.set(key, JSON.parse(value)),
		},
		admin: 'owner@example.com', jwt_secret: crypto.randomUUID(),
	};
	// 以还没有密钥表的旧站开始。两个账号使用相同角色，只有 env.admin 是站长。
	await dbInit.intDB({ env });
	db.exec(`
		ALTER TABLE account ADD COLUMN all_receive INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN sort INTEGER DEFAULT 0;
		ALTER TABLE account ADD COLUMN expire_time TEXT;
		ALTER TABLE account ADD COLUMN is_temp INTEGER DEFAULT 0;
		CREATE TABLE oauth(user_id INTEGER, username TEXT, trust_level INTEGER, avatar TEXT, name TEXT, platform TEXT);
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

const passkey = (path, input) => call(owner, '/api-key/passkey/' + path, 'POST', input);
async function bindFirst() {
	primary = authenticator();
	const name = 'First';
	const { data } = await passkey('registerOptions', { name, password });
	expect(data.authenticatorSelection.userVerification).toBe('required');
	const result = await passkey('register', { name, proof: primary.register(data) });
	expect(result.code).toBe(200);
	return result.data[0];
}

async function approval(action, input, device = primary, options) {
	const result = await passkey('options', { action, ...input });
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
		['PUT', '/my/resetPassword'], ['POST', '/account/random'], ['GET', '/email/detail'],
		['GET', '/setting/query'], ['GET', '/user/allAccount'], ['POST', '/public/emailList'],
		['GET', '/email/list/extra'], ['DELETE', '/account/list'], ['GET', '/allEmail/batchDelete/preview'],
	]) expect((await call(token, path, method)).code).toBe(403);
	expect((await call(member, '/my/loginUserInfo')).data.permKeys).not.toContain('*');
	expect((await call(owner, '/my/loginUserInfo')).data.permKeys).toEqual(['*']);
	expect((await call(token, '/my/loginUserInfo')).data.permKeys).toEqual(API_KEY_SCOPES);
	expect((await call('', '/api-key/list')).code).toBe(401);
});

it('仅签发时返回明文，按站长身份精确授权，独立于登录会话和旧 public 密钥', async () => {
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
	sessions.set(kvConst.PUBLIC_KEY, legacy);
	sessions.delete(kvConst.AUTH_INFO + 1);
	expect((await call(owner, '/api-key/list')).code).toBe(401);
	expect((await call(token, '/account/list')).code).toBe(200);
	expect((await call(legacy, '/account/list')).code).toBe(401);
	expect((await call(legacy, '/public/emailList', 'POST', {})).code).toBe(200);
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
	expect((await call(owner, '/api-key/list')).code).toBe(403);
	db.exec('UPDATE user SET status=0 WHERE user_id=1');
	expect((await call(token, '/account/list')).code).toBe(401);
});

it('用户列表不返回密码材料，用户管理授权不能禁用或删除站长', async () => {
	const { token } = await create(['user:query', 'user:set-status', 'user:delete']);
	const users = await call(token, '/user/list');
	expect(users.data.list).toHaveLength(2);
	for (const row of users.data.list) {
		expect(row).not.toHaveProperty('password');
		expect(row).not.toHaveProperty('salt');
	}
	expect((await call(token, '/user/setStatus', 'PUT', { userId: 1, status: 1 })).code).toBe(403);
	expect((await call(token, '/user/delete?userIds=2,1', 'DELETE')).code).toBe(403);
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
	expect((await passkey('options', { action: 'create', ...createFields })).code).toBe(428);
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
	const second = await session(1, env.admin);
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

it('站长用原密码改密后保留已绑定凭证，改密前的待验证请求作废', async () => {
	await bindFirst();
	const proof = await approval('create', createFields);
	const result = await call(owner, '/my/resetPassword', 'PUT', { password: crypto.randomUUID(), currentPassword: password });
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
	db.exec('UPDATE api_key_challenge SET expires_at = 0');
	expect((await submit(stale)).code).toBe(403);
	expect((await submit(await approval('create', createFields, primary, { counter: 5 }))).code).toBe(200);
	expect((await submit(await approval('create', createFields, primary, { counter: 4 }))).code).toBe(403);
	expect((await call(owner, '/api-key/list')).data).toHaveLength(1);
});

it('备份凭证要由已绑定的 Passkey 授权，不能从另一个站点重新首绑，移除后至少留一把', async () => {
	const first = await bindFirst();
	const otherOrigin = 'https://frontend.example.com';
	env.cors_allowed_origins = otherOrigin;
	expect((await call(owner, '/api-key/passkey/registerOptions', 'POST', { name: 'Alt', password }, otherOrigin)).code).toBe(403);
	const name = 'Spare';
	const backup = authenticator();
	const opts = await passkey('registerOptions', { name, proof: await approval('add', { name }) });
	const added = await passkey('register', { name, proof: backup.register(opts.data) });
	expect(added.data).toHaveLength(2);
	const target = { passkeyId: first.passkeyId };
	expect((await passkey('remove', { ...target, proof: await approval('remove', target, primary) })).code).toBe(403);
	const removed = await passkey('remove', { ...target, proof: await approval('remove', target, backup) });
	expect(removed.data).toMatchObject([{ name }]);
	expect((await passkey('options', { action: 'remove', passkeyId: removed.data[0].passkeyId })).code).toBe(403);
	expect((await call(owner, '/api-key/create', 'POST', { ...createFields, proof: await approval('create', createFields, primary) })).code).toBe(403);
});
