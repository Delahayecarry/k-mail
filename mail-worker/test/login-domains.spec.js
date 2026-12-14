import { DatabaseSync } from 'node:sqlite';
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import constant from '../src/const/constant';
import KvConst from '../src/const/kv-const';
import setting from '../src/entity/setting';
import settingService from '../src/service/setting-service';
import verifyRecordService from '../src/service/verify-record-service';
import jwtUtils from '../src/utils/jwt-utils';
import mailDomainStore from '../src/utils/mail-domain-store';
import subWorkerStore from '../src/utils/sub-worker-store';

const allDomains = ['@a.test', '@b.test', '@extra.test', '@sub.test'];
let db, env;

function context(jwt = '') {
	const values = new Map();
	return {
		env, get: k => values.get(k), set: (k, v) => values.set(k, v),
		req: { header: name => name === constant.TOKEN_HEADER ? jwt : undefined }
	};
}

const save = loginDomains => settingService.set(context(), { loginDomains });
const website = jwt => settingService.websiteConfig(context(jwt));
const stored = () => db.prepare('SELECT login_domains FROM setting').get().login_domains;

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	// 以旧站结构开始，保留 Drizzle 查询需要的所有旧列，但不预建 login_domains。
	const columns = Object.values(getTableColumns(setting))
		.filter(column => column.name !== 'login_domains')
		.map(column => `"${column.name}" ${column.getSQLType()}`);
	db.exec(`CREATE TABLE setting (${columns.join(', ')});
		INSERT INTO setting (email_prefix_filter, resend_tokens, login_domain) VALUES ('', '{}', 0);
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, active_time TEXT, status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0);
		INSERT INTO user (user_id, email) VALUES (1, 'user@a.test')`);
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...args) }),
		first: async () => db.prepare(sql).get(...args) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		raw: async () => {
			const stmt = db.prepare(sql);
			stmt.setReturnArrays(true);
			return stmt.all(...args);
		}
	});
	const kv = new Map();
	env = {
		domain: ['A.test', 'b.test'], db: { prepare, batch: statements => Promise.all(statements.map(s => s.all())) }, jwt_secret: 'login-domains-test-only',
		kv: {
			get: async (key, options) => options?.type === 'json' ? JSON.parse(kv.get(key) ?? null) : kv.get(key),
			put: async (key, value) => kv.set(key, value),
			delete: async key => kv.delete(key)
		}
	};
	await env.kv.put(KvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', resendTokens: {}, loginDomain: 0 }));
	await mailDomainStore.add(context(), 'extra.test');
	await subWorkerStore.add(context(), {
		name: 'test', url: 'https://child.test', apiToken: 'test', domains: ['sub.test'], instanceId: crypto.randomUUID()
	});
	vi.spyOn(verifyRecordService, 'selectListByIP').mockResolvedValue([]);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

it('旧缓存默认显示全域，刷新自动补列并合并部署、后台和子站域名', async () => {
	expect(await website()).toMatchObject({ loginDomains: ['@a.test', '@b.test'], domainList: ['@a.test', '@b.test'] });
	await settingService.refresh(context());
	expect(stored()).toBeNull();
	expect(await settingService.get(context())).toMatchObject({ loginDomains: null, domainList: allDomains });
	expect(await website()).toMatchObject({ loginDomains: allDomains, domainList: allDomains });
});

it('旧站预览和图片配置自动迁移，替换默认值后无效配置不能覆盖已保存值', async () => {
	db.exec(`ALTER TABLE setting DROP COLUMN tg_preview_minutes;
		ALTER TABLE setting DROP COLUMN image_proxy;
		ALTER TABLE setting DROP COLUMN image_max_mb;`);
	expect(await settingService.query(context())).toMatchObject({ tgPreviewMinutes: 1440, imageProxy: 0, imageMaxMb: 10 });
	await settingService.set(context(), { tgPreviewMinutes: 30, imageProxy: 1, imageMaxMb: 5 });
	for (const patch of [{ tgPreviewMinutes: 0 }, { imageProxy: 2 }, { imageMaxMb: -1 }, { imageMaxMb: 1000 }]) {
		await expect(settingService.set(context(), patch)).rejects.toMatchObject({ code: 400 });
	}
	expect(await settingService.query(context())).toMatchObject({ tgPreviewMinutes: 30, imageProxy: 1, imageMaxMb: 5 });
});

it('旧站直接保存可补列，域名规范化去重后保留首选顺序，清除选择恢复全域', async () => {
	const selected = ['@b.test', '@a.test'];
	await save(['@B.test', 'a.test', 'b.TEST']);
	expect(JSON.parse(stored())).toEqual(selected);
	await settingService.set(context(), { title: 'Renamed' });
	expect(await website()).toMatchObject({ loginDomains: selected, domainList: selected });
	expect(await settingService.get(context())).toMatchObject({ loginDomains: selected, domainList: allDomains });
	await save(null);
	expect(stored()).toBeNull();
	expect(await website()).toMatchObject({ loginDomains: allDomains, domainList: allDomains });
});

it('限制展示不影响站内域名判断，移除选中域名不会自动公开其它域名', async () => {
	await settingService.refresh(context());
	await save(['sub.test', '@extra.test']);
	expect(await website()).toMatchObject({ domainList: ['@sub.test', '@extra.test'] });
	expect(await settingService.domains(context())).toEqual(['a.test', 'b.test', 'extra.test', 'sub.test']);
	expect(await settingService.hasDomain(context(), 'user@a.test')).toBe(true);
	db.exec('UPDATE sub_worker SET status = 0');
	await settingService.refresh(context());
	expect(await website()).toMatchObject({ loginDomains: ['@extra.test'], domainList: ['@extra.test'] });
	await mailDomainStore.remove(context(), 'extra.test');
	await settingService.refresh(context());
	expect(await website()).toMatchObject({ loginDomains: [], domainList: [] });
	expect(await settingService.get(context())).toMatchObject({
		loginDomains: ['@sub.test', '@extra.test'], domainList: ['@a.test', '@b.test']
	});
});

it('只给有效 JWT 且会话仍活跃的用户返回完整域名，隐藏开关优先于所选列表', async () => {
	await save(['b.test']);
	const claims = { userId: 1, token: 'active', gen: constant.AUTH_GEN };
	const jwt = await jwtUtils.generateToken(context(), claims);
	const guest = { loginDomains: ['@b.test'], domainList: ['@b.test'] };
	expect(await website(jwt)).toMatchObject(guest);
	await env.kv.put(KvConst.AUTH_INFO + 1, JSON.stringify({ user: { userId: 1, email: 'user@a.test' }, tokens: ['active'] }));
	expect(await website(jwt)).toMatchObject({ loginDomains: ['@b.test'], domainList: allDomains });
	expect(await website(await jwtUtils.generateToken(context(), claims, -60))).toMatchObject(guest);
	expect(await website(await jwtUtils.generateToken(context(), { ...claims, token: 'revoked' }))).toMatchObject(guest);
	expect(await website(await jwtUtils.generateToken(context(), { ...claims, gen: claims.gen - 1 }))).toMatchObject(guest);
	await settingService.set(context(), { loginDomain: 1 });
	expect(await website()).toMatchObject({ loginDomains: [], domainList: [] });
	expect(await website(jwt)).toMatchObject({ loginDomains: [], domainList: allDomains });
	db.exec('UPDATE user SET status = 1');
	expect(await website(jwt)).toMatchObject({ loginDomains: [], domainList: [] });
	await settingService.set(context(), { loginDomain: 0 });
	expect(await website()).toMatchObject(guest);
});

it('非法选择返回 400，不覆盖已保存的展示列表', async () => {
	await save(['a.test']);
	const previous = stored();
	for (const invalid of [[], 'a.test', {}, false, [''], [null], ['b.test', 'foreign.test']]) {
		await expect(save(invalid)).rejects.toMatchObject({ code: 400 });
	}
	expect(stored()).toBe(previous);
	expect(await website()).toMatchObject({ loginDomains: ['@a.test'], domainList: ['@a.test'] });
});

it('登录页不返回工作台字段和密钥，只在需要人机验证时提供公钥', async () => {
	const conf = {
		emailPrefixFilter: '', resendTokens: { 'a.test': 'private-resend' }, loginDomain: 1,
		loginVerify: 1, registerVerify: 1, addEmailVerify: 0, siteKey: 'site-public', secretKey: 'private-turnstile',
		githubClientId: 'disabled-app', githubClientSecret: 'private-oauth', githubSwitch: 1,
		send: 0, manyEmail: 0, addEmail: 0, autoRefresh: 1, tgBotToken: 'private-bot', webhookSecret: 'private-webhook',
	};
	await env.kv.put(KvConst.SETTING, JSON.stringify(conf));
	const guest = await website();
	expect(guest).toMatchObject({ siteKey: null, domainList: [], githubClientId: '' });
	for (const key of ['send', 'manyEmail', 'autoRefresh', 'addEmail', 'addEmailVerify', 'addVerifyOpen',
		'tgBotToken', 'secretKey', 'resendTokens', 'githubClientSecret', 'webhookSecret', 'translate']) {
		expect(guest).not.toHaveProperty(key);
	}
	await env.kv.put(KvConst.SETTING, JSON.stringify({ ...conf, loginVerify: 2 }));
	expect(await website()).toMatchObject({ siteKey: 'site-public' });
	await env.kv.put(KvConst.AUTH_INFO + 1, JSON.stringify({ user: { userId: 1, email: 'user@a.test' }, tokens: ['active'] }));
	const jwt = await jwtUtils.generateToken(context(), { userId: 1, token: 'active', gen: constant.AUTH_GEN });
	const loggedIn = await website(jwt);
	expect(loggedIn).toMatchObject({ send: 0, addEmailVerify: 0, siteKey: 'site-public' });
	expect(JSON.stringify(loggedIn)).not.toContain('private-');
});

it('管理设置不回显密钥，回传占位符不覆盖 OAuth 和 Webhook 的真实值', async () => {
	db.exec(`UPDATE setting SET github_client_secret = 'private-oauth', webhook_secret = 'private-hook',
		tg_bot_token = 'private-bot', s3_secret_key = 'private-s3', secret_key = 'private-site',
		resend_tokens = '{"a.test":"private-mail"}'`);
	await settingService.refresh(context());
	const c = context();
	const settings = await settingService.get(c);
	expect(JSON.stringify(settings)).not.toContain('private-');
	expect((await settingService.query(c)).githubClientSecret).toBe('private-oauth');
	await settingService.set(context(), { githubClientSecret: settings.githubClientSecret });
	await settingService.set(context(), { title: 'Changed', githubClientSecret: settings.githubClientSecret,
		webhookSecret: settings.webhookSecret, secretKey: settings.secretKey, tgBotToken: settings.tgBotToken,
		s3SecretKey: settings.s3SecretKey, resendTokens: settings.resendTokens });
	expect(await settingService.query(context())).toMatchObject({
		githubClientSecret: 'private-oauth', webhookSecret: 'private-hook', title: 'Changed', secretKey: 'private-site',
		s3SecretKey: 'private-s3', tgBotToken: 'private-bot', resendTokens: { 'a.test': 'private-mail' }
	});
	await settingService.set(context(), { webhookSecret: '' });
	expect((await settingService.query(context())).webhookSecret).toBe('');
});
