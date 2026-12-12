import { DatabaseSync } from 'node:sqlite';
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KvConst from '../src/const/kv-const';
import setting from '../src/entity/setting';
import settingService, { ensureSettingColumns } from '../src/service/setting-service';
import userPasskeys from '../src/service/user-passkey-service';
import verifyRecordService from '../src/service/verify-record-service';

const origin = 'https://mail.example.com';
const owner = { userId: 1, email: 'owner@example.com' };
const defaults = { passkeyLogin: 0, passkeyRegister: 0, passkeyMax: 10, passwordLogin: 0 };
let db, c, kv;

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	const columns = Object.values(getTableColumns(setting))
		.filter(col => !['passkey_login', 'passkey_register', 'passkey_max', 'password_login'].includes(col.name))
		.map(col => `"${col.name}" ${col.getSQLType()}`);
	db.exec(`CREATE TABLE setting (${columns.join(', ')});
		INSERT INTO setting (resend_tokens, email_prefix_filter, register) VALUES ('{}', '', 0);
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, password TEXT, is_del INTEGER DEFAULT 0, status INTEGER DEFAULT 0);
		INSERT INTO user(user_id,email) VALUES (1,'owner@example.com');
		CREATE TABLE oauth (user_id INTEGER, platform TEXT, oauth_user_id TEXT);`);
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...args) }),
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		first: async () => db.prepare(sql).get(...args) ?? null,
		raw: async () => {
			const query = db.prepare(sql);
			query.setReturnArrays(true);
			return query.all(...args);
		},
	});
	kv = new Map([[KvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', resendTokens: {} })]]);
	c = {
		req: { url: origin + '/api/setting/set', header: key => key === 'Origin' ? origin : undefined },
		get: key => key === 'user' ? owner : undefined,
		env: {
			admin: owner.email, domain: ['example.com'],
			db: { prepare: vi.fn(prepare), batch: statements => Promise.all(statements.map(s => s.run())) },
			kv: {
				get: async (key, opts) => opts?.type === 'json' ? JSON.parse(kv.get(key) ?? null) : kv.get(key),
				put: async (key, value) => kv.set(key, value),
			},
		},
	};
	vi.spyOn(verifyRecordService, 'selectListByIP').mockResolvedValue([]);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

const save = params => settingService.set(c, params);
const policy = () => settingService.loginPolicy(c);

async function addPasskey(userId, lastLogin = Date.now(), site = origin) {
	await userPasskeys.ensure(c);
	db.prepare(`INSERT INTO user_passkey
		(passkey_id, user_id, name, origin, user_handle, credential_id, public_key, counter, created_at, last_used_at, last_login_at)
		VALUES (?, ?, 'Device', ?, 'handle', ?, 'key', 0, 1, 10, ?)`)
		.run(crypto.randomUUID(), userId, site, crypto.randomUUID(), lastLogin);
}

it('旧 KV 与旧 D1 默认开启三项功能，网站配置、管理查询与登录策略保持一致', async () => {
	expect(await settingService.websiteConfig(c)).toMatchObject(defaults);
	expect(c.env.db.prepare).not.toHaveBeenCalled();
	expect(await policy()).toEqual(defaults);
	await save({ passkeyLogin: 1, passkeyMax: 1 });
	expect(await settingService.get(c)).toMatchObject({ ...defaults, passkeyLogin: 1, passkeyMax: 1 });
	await save({ passkeyLogin: 0, passkeyRegister: 1, passkeyMax: 20 });
	const expected = { ...defaults, passkeyRegister: 1, passkeyMax: 20 };
	expect(await settingService.websiteConfig(c)).toMatchObject(expected);
	await ensureSettingColumns({ ...c.env.db });
	expect(await policy()).toEqual(expected);
	kv.set(KvConst.SETTING, JSON.stringify(defaults));
	expect(await policy()).toEqual(expected);
});

it('校验开关和配额，非法请求不修改其他字段和缓存', async () => {
	const previous = kv.get(KvConst.SETTING);
	for (const field of ['passkeyLogin', 'passkeyRegister', 'passwordLogin', 'passkeyMax']) {
		const invalid = field === 'passkeyMax' ? [-1, 0, 21, 1.5, '5', true, null] : [-1, 2, 1.5, '0', false, null];
		for (const value of invalid) {
			await expect(save({ [field]: value, title: 'changed' })).rejects.toMatchObject({ code: 400 });
		}
	}
	expect(kv.get(KvConst.SETTING)).toBe(previous);
	expect(db.prepare('SELECT title FROM setting').get().title).toBeNull();
});

it('切换登录策略不会把缓存里过期的发件配置覆盖到 D1', async () => {
	const tokens = { 'example.com': 'rotated' };
	db.prepare('UPDATE setting SET resend_tokens = ?').run(JSON.stringify(tokens));
	await save({ passkeyRegister: 1 });
	expect(JSON.parse(db.prepare('SELECT resend_tokens FROM setting').get().resend_tokens)).toEqual(tokens);
});

it('只有正常站长的个人会话能修改密码登录，需在相同来源用过个人通行密钥登录', async () => {
	for (const get of [
		key => key === 'user' ? { userId: 2, email: 'user@example.com' } : undefined,
		key => key === 'user' ? owner : ['settings'],
		key => key === 'user' ? { ...owner, userId: 99 } : undefined,
	]) {
		await expect(settingService.set({ ...c, get }, { passwordLogin: 0 })).rejects.toMatchObject({ code: 403 });
	}
	await expect(save({ passwordLogin: 1 })).rejects.toMatchObject({ code: 409 });
	await addPasskey(1, null);
	await addPasskey(1, 123, 'https://another.example.com');
	await expect(save({ passwordLogin: 1 })).rejects.toMatchObject({ code: 409 });
	expect(await policy()).toEqual(defaults);
	await addPasskey(1);
	await save({ passwordLogin: 1 });
	expect(await settingService.websiteConfig(c)).toMatchObject({ ...defaults, passwordLogin: 1 });
	await save({ passwordLogin: 0 });
	expect(await policy()).toEqual(defaults);
});

it('并发或组合切换也不会同时禁用密码与通行密钥登录或绑定', async () => {
	await addPasskey(1);
	for (const field of ['passkeyLogin', 'passkeyRegister']) {
		await expect(save({ passwordLogin: 1, [field]: 1 })).rejects.toMatchObject({ code: 409 });
		const writes = await Promise.allSettled([save({ passwordLogin: 1 }), save({ [field]: 1 })]);
		expect(writes.filter(w => w.status === 'fulfilled')).toHaveLength(1);
		const latest = await policy();
		expect(latest.passwordLogin + latest[field]).toBe(1);
		await save({ passwordLogin: 0, [field]: 0 });
	}
});

it('保留所有正常账号的登录入口，第三方登录必须已绑定且配置完整', async () => {
	await addPasskey(1);
	db.exec(`INSERT INTO user(user_id, email, is_del, status) VALUES
		(2,'two@example.com',0,0), (3,'three@example.com',1,0), (4,'four@example.com',0,1)`);
	await expect(save({ passwordLogin: 1 })).rejects.toMatchObject({ code: 409 });
	db.exec("INSERT INTO oauth VALUES(2,'github','77')");
	await save({ githubSwitch: 0, githubClientId: 'sample', githubClientSecret: '' });
	await expect(save({ passwordLogin: 1 })).rejects.toMatchObject({ code: 409 });
	await save({ passwordLogin: 1, githubClientSecret: 'configured' });
	await expect(save({ githubSwitch: 1 })).rejects.toMatchObject({ code: 409 });
	await expect(save({ githubClientId: '   ' })).rejects.toMatchObject({ code: 409 });
	expect(await settingService.websiteConfig(c)).toMatchObject({ githubSwitch: 0, githubClientId: 'sample', passwordLogin: 1 });
	await addPasskey(2, null);
	await save({ githubSwitch: 1 });
	expect(await settingService.websiteConfig(c)).toMatchObject({ githubSwitch: 1, passwordLogin: 1 });
});
