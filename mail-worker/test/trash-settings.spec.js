import { DatabaseSync } from 'node:sqlite';
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KvConst from '../src/const/kv-const';
import setting from '../src/entity/setting';
import { dbInit } from '../src/init/init';
import settingService, { ensureSettingColumns } from '../src/service/setting-service';
import verifyRecordService from '../src/service/verify-record-service';
import constant from '../src/const/constant';
import jwtUtils from '../src/utils/jwt-utils';

let db, c;
const save = trashRetentionDays => settingService.set(c, { trashRetentionDays });
const stored = () => db.prepare('SELECT trash_retention_days, auto_clean_days FROM setting').get();

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	const columns = Object.values(getTableColumns(setting))
		.filter(column => !['trash_retention_days', 'login_domains'].includes(column.name))
		.map(column => `"${column.name}" ${column.getSQLType()}`);
	db.exec(`CREATE TABLE setting (${columns.join(', ')});
		INSERT INTO setting (email_prefix_filter, resend_tokens, auto_clean_days) VALUES ('', '{}', 7);
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, active_time TEXT, status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0);
		INSERT INTO user(user_id,email) VALUES (1,'user@a.test')`);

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
	const kv = new Map([[KvConst.SETTING, JSON.stringify({ emailPrefixFilter: '', resendTokens: {} })]]);
	const env = {
		domain: ['a.test'], jwt_secret: crypto.randomUUID(),
		db: { prepare: vi.fn(prepare), batch: statements => Promise.all(statements.map(s => s.run())) },
		kv: {
			get: async (key, opts) => opts?.type === 'json' ? JSON.parse(kv.get(key) ?? null) : kv.get(key),
			put: async (key, value) => kv.set(key, value)
		}
	};
	const token = crypto.randomUUID();
	const jwt = await jwtUtils.generateToken({ env }, { userId: 1, gen: constant.AUTH_GEN, token });
	await env.kv.put(KvConst.AUTH_INFO + 1, JSON.stringify({ user: { userId: 1, email: 'user@a.test' }, tokens: [token] }));
	c = { env, req: { header: name => name === constant.TOKEN_HEADER ? jwt : undefined } };
	vi.spyOn(verifyRecordService, 'selectListByIP').mockResolvedValue([]);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

it('旧缓存直接使用 30 天，刷新时补齐设置列且保留原自动清理天数', async () => {
	expect(await settingService.websiteConfig({ env: c.env })).not.toHaveProperty('trashRetentionDays');
	expect(c.env.db.prepare).not.toHaveBeenCalled();
	expect(await settingService.websiteConfig(c)).toMatchObject({ trashRetentionDays: 30 });
	await settingService.refresh(c);
	expect(stored()).toEqual({ trash_retention_days: 30, auto_clean_days: 7 });
	expect(await settingService.get(c)).toMatchObject({ trashRetentionDays: 30, loginDomains: null });
});

it('v4.4 不回填旧删除记录，修改设置及重新升级不改写已有到期时间', async () => {
	db.exec(`CREATE TABLE email (email_id INTEGER PRIMARY KEY, is_del INTEGER);
		CREATE TABLE attachments (email_id INTEGER, key TEXT);
		CREATE TABLE star (email_id INTEGER);
		INSERT INTO email VALUES (1, 1), (2, 0)`);
	await dbInit.v4_4DB(c);
	expect(db.prepare('SELECT * FROM email_trash').all()).toEqual([]);
	db.exec(`INSERT INTO email_trash (email_id, account_id, user_id, deleted_at, expires_at)
		VALUES (2, 1, 1, 1800000000000, 1802592000000)`);
	await save(1);
	await dbInit.v4_4DB({ env: { ...c.env, db: { ...c.env.db } } });
	expect(stored().trash_retention_days).toEqual(1);
	expect(db.prepare('SELECT email_id, expires_at FROM email_trash').all()).toEqual([
		{ email_id: 2, expires_at: 1802592000000 }
	]);
});

it('已有域名设置的站点可首次保存自定义天数，后台与网站配置保持一致', async () => {
	db.exec('ALTER TABLE setting ADD COLUMN login_domains TEXT');
	for (const days of [44, 1, 3650]) {
		await save(days);
		expect(stored()).toEqual({ trash_retention_days: days, auto_clean_days: 7 });
		expect((await settingService.get(c)).trashRetentionDays).toEqual(days);
		expect((await settingService.websiteConfig(c)).trashRetentionDays).toEqual(days);
	}
});

it('拒绝无效回收站期限，不改写数据库或缓存', async () => {
	await save(15);
	for (const invalid of [0, -1, 3651, 1.5, '7', null, true, {}, []]) {
		await expect(save(invalid)).rejects.toMatchObject({ code: 400 });
	}
	expect(stored().trash_retention_days).toBe(15);
	expect((await settingService.websiteConfig(c)).trashRetentionDays).toBe(15);
});

it('并发升级或多次初始化都不重置已保存的期限', async () => {
	await Promise.all([ensureSettingColumns(c.env.db), ensureSettingColumns(c.env.db)]);
	await save(60);
	await ensureSettingColumns({ ...c.env.db });
	expect(stored().trash_retention_days).toBe(60);
});

it('非并发引起的迁移错误可重试，不提前标记为已升级', async () => {
	const original = c.env.db.prepare;
	const failing = {
		prepare: sql => sql.includes('ADD COLUMN trash_retention_days')
			? { run: async () => { throw new Error('migration failed'); } }
			: original(sql)
	};
	await expect(ensureSettingColumns(failing)).rejects.toThrow('migration failed');
	failing.prepare = original;
	await ensureSettingColumns(failing);
	expect(stored().trash_retention_days).toBe(30);
});
