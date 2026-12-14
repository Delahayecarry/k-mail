import { DatabaseSync } from 'node:sqlite';
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KvConst from '../src/const/kv-const';
import setting from '../src/entity/setting';
import settingService, { ensureSettingColumns } from '../src/service/setting-service';
import userPasskeys from '../src/service/user-passkey-service';
import verifyRecordService from '../src/service/verify-record-service';
import { localD1, origin, seedLegacyPasskey } from './passkey-fixture';
import constant from '../src/const/constant';
import jwtUtils from '../src/utils/jwt-utils';

const owner = { userId: 1, email: 'owner@example.com' };
const defaults = { passkeyLogin: 0, passkeyRegister: 0, passkeyMax: 10, passwordLogin: 0 };
let db, c, kv, approver;

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	const columns = Object.values(getTableColumns(setting))
		.filter(col => !['passkey_login', 'passkey_register', 'passkey_max', 'password_login'].includes(col.name))
		.map(col => `"${col.name}" ${col.getSQLType()}`);
	db.exec(`CREATE TABLE setting (${columns.join(', ')});
		INSERT INTO setting (resend_tokens, email_prefix_filter, register) VALUES ('{}', '', 0);
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, password TEXT, active_time TEXT, is_del INTEGER DEFAULT 0, status INTEGER DEFAULT 0);
		INSERT INTO user(user_id,email) VALUES (1,'owner@example.com');
		CREATE TABLE oauth (user_id INTEGER, platform TEXT, oauth_user_id TEXT);`);
	approver = null;
	const d1 = localD1(db);
	kv = new Map([[KvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', resendTokens: {} })]]);
	const jwt_secret = crypto.randomUUID();
	const token = crypto.randomUUID();
	const jwt = await jwtUtils.generateToken({ env: { jwt_secret } }, { userId: owner.userId, gen: constant.AUTH_GEN, token });
	kv.set(KvConst.AUTH_INFO + owner.userId, JSON.stringify({ user: owner, tokens: [token] }));
	c = {
		req: { url: origin + '/api/setting/set', header: key => ({ Origin: origin, Authorization: jwt })[key] },
		get: key => key === 'user' ? owner : undefined,
		env: {
			admin: owner.email, domain: ['example.com'], jwt_secret,
			db: { ...d1, prepare: vi.fn(d1.prepare) },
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

async function confirmDisable() {
	return approver.assert(await userPasskeys.options(c, owner.userId, { action: 'disablePassword' }));
}
const save = async params => {
	if (params.passwordLogin === 1 && approver) params = { ...params, proof: await confirmDisable() };
	return settingService.set(c, params);
};
const policy = () => settingService.loginPolicy(c);

async function addPasskey(userId, lastLogin = Date.now(), site = origin) {
	await userPasskeys.ensure(c);
	const { device, passkeyId } = seedLegacyPasskey(db, 'login', { userId, site });
	const privileged = userId === owner.userId;
	db.prepare('UPDATE user_passkey SET owner_email = ?, last_login_at = ? WHERE passkey_id = ?')
		.run(privileged ? owner.email : null, lastLogin, passkeyId);
	if (privileged && site === origin) approver = device;
}

it('旧 KV 与旧 D1 默认开启三项功能，访客只获得登录开关，登录后与管理查询和登录策略保持一致', async () => {
	const guest = await settingService.websiteConfig({ ...c, req: { header: () => undefined } });
	expect(guest).toMatchObject({ passkeyLogin: 0, passwordLogin: 0 });
	expect(guest).not.toHaveProperty('passkeyRegister');
	expect(guest).not.toHaveProperty('passkeyMax');
	expect(c.env.db.prepare).not.toHaveBeenCalled();
	expect(await settingService.websiteConfig(c)).toMatchObject(defaults);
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

it('站长关闭密码登录需在相同来源成功登录过，且必须重新验证凭证', async () => {
	for (const get of [
		key => key === 'user' ? { userId: 2, email: 'user@example.com' } : undefined,
		key => key === 'user' ? owner : ['settings'],
		key => key === 'user' ? { ...owner, userId: 99 } : undefined,
	]) {
		await expect(settingService.set({ ...c, get }, { passwordLogin: 0 })).rejects.toMatchObject({ code: 403 });
	}
	await expect(save({ passwordLogin: 1 })).rejects.toMatchObject({ code: 403 });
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

it('登录会话、其他操作的签名与已使用的签名都不能关闭密码登录', async () => {
	await addPasskey(1);
	const disable = proof => settingService.set(c, { passwordLogin: 1, proof });
	await expect(disable()).rejects.toMatchObject({ code: 403 });
	const other = approver.assert(await userPasskeys.options(c, 1, { action: 'deleteAccount' }));
	await expect(disable(other)).rejects.toMatchObject({ code: 403 });
	const proof = await confirmDisable();
	await disable(proof);
	await save({ passwordLogin: 0 });
	await expect(disable(proof)).rejects.toMatchObject({ code: 403 });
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
	await save({ githubClientSecret: 'configured' });
	await save({ passwordLogin: 1 });
	await expect(save({ githubSwitch: 1 })).rejects.toMatchObject({ code: 409 });
	await expect(save({ githubClientId: '   ' })).rejects.toMatchObject({ code: 409 });
	expect(await settingService.websiteConfig(c)).toMatchObject({ githubSwitch: 0, githubClientId: 'sample', passwordLogin: 1 });
	await addPasskey(2, null);
	await save({ githubSwitch: 1 });
	expect(await settingService.websiteConfig(c)).toMatchObject({ githubSwitch: 1, passwordLogin: 1 });
});
