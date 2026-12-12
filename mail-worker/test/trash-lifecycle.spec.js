import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import trash from '../src/service/trash-service';
import emailService from '../src/service/email-service';
import settingService from '../src/service/setting-service';
import attService from '../src/service/att-service';
import s3Service from '../src/service/s3-service';
import jwtUtils from '../src/utils/jwt-utils';

const DAY = 86400_000;
const start = Date.parse('2026-12-01T11:12:13.123Z');
let db, c, settings, clock, removeObjects;

function localD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		first: async () => db.prepare(sql).get(...args) ?? null,
		run: async () => ({ meta: db.prepare(sql).run(...args) }),
		all: async () => ({ results: db.prepare(sql).all(...args) }),
	});
	return {
		prepare,
		async batch(statements) {
			db.exec('BEGIN');
			try {
				const rows = [];
				for (const statement of statements) rows.push(await statement.all());
				db.exec('COMMIT');
				return rows;
			} catch (error) {
				db.exec('ROLLBACK');
				throw error;
			}
		}
	};
}

function ids(table) {
	return db.prepare(`SELECT email_id FROM ${table} ORDER BY email_id`).all().map(row => row.email_id);
}

async function fillTrash(size) {
	const insert = db.prepare('INSERT INTO email(user_id, account_id) VALUES (1,1)');
	const emails = Array.from({ length: size }, () => Number(insert.run().lastInsertRowid));
	for (let i = 0; i < emails.length; i += 95) await trash.move(c, emails.slice(i, i + 95), 1);
	return emails;
}

beforeEach(() => {
	clock = vi.spyOn(Date, 'now').mockReturnValue(start);
	db = new DatabaseSync(':memory:');
	db.exec(`
		CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT, is_del INTEGER DEFAULT 0, status INTEGER DEFAULT 0);
		CREATE TABLE account(account_id INTEGER PRIMARY KEY, user_id INTEGER, is_del INTEGER DEFAULT 0, expire_time TEXT);
		CREATE TABLE email(email_id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, account_id INTEGER,
			is_del INTEGER DEFAULT 0, type INTEGER DEFAULT 0, status INTEGER DEFAULT 0, unread INTEGER DEFAULT 0,
			create_time TEXT DEFAULT '2020-01-01 00:00:00');
		CREATE TABLE attachments(email_id INTEGER, key TEXT);
		CREATE TABLE star(email_id INTEGER);
		INSERT INTO user(user_id,email) VALUES (1,'first@example.net'),(2,'other@example.net');
		INSERT INTO account(account_id,user_id,is_del,expire_time) VALUES
			(1,1,0,NULL),(2,2,0,NULL),(3,1,1,NULL),(4,1,0,'2025-01-01 00:00:00'),(5,1,0,'2026-12-02 00:00:00');
		INSERT INTO email(email_id,user_id,account_id,is_del,type,status) VALUES
			(1,1,1,0,0,0), (2,1,1,0,1,1), (3,2,2,0,0,0), (4,1,1,1,0,0), (5,1,3,0,0,0),
			(6,1,4,0,0,0), (7,1,1,0,0,6), (8,1,1,0,0,7), (9,1,2,0,0,0), (10,1,5,0,0,0);
		INSERT INTO star VALUES (1),(2),(3);
		INSERT INTO attachments VALUES (1,'shared'),(1,'one'),(1,'one'),(2,'shared'),(3,'other');
	`);
	c = { env: { db: localD1(db), jwt_secret: crypto.randomUUID() }, get: () => ({ userId: 1 }) };
	settings = { syncDelete: 0 };
	vi.spyOn(settingService, 'query').mockResolvedValue(settings);
	removeObjects = vi.spyOn(attService, 'batchDelete').mockResolvedValue();
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

describe('个人邮件回收站', () => {
	it('只移入本人正常邮箱的收发件，保留原星标、附件、未读和投递状态，按移入时间计期', async () => {
		const { moved } = await emailService.delete(c, { emailIds: '1,1,2,3,4,5,6,7,8,9,999' }, 1);
		expect(moved).toEqual([1, 2].map(id => ({
			emailId: id, trashId: id, deletedAt: start, expiresAt: start + 30 * DAY
		})));
		await emailService.read(c, { emailIds: [1] }, 1);
		settings.trashRetentionDays = 1;
		clock.mockReturnValue(start + 111);
		expect(await trash.move(c, [1, 2], 1)).toEqual({ moved: [] });
		expect(db.prepare('SELECT DISTINCT expires_at FROM email_trash').all()).toEqual([{ expires_at: start + 30 * DAY }]);
		expect(await trash.restore(c, [1, 2], 2)).toEqual({ restored: [] });
		expect(await trash.restore(c, [2, 1, 1], 1)).toEqual({ restored: [1, 2] });
		expect(ids('email_trash')).toEqual([]);
		expect(ids('star')).toEqual([1, 2, 3]);
		expect(ids('attachments')).toEqual([1, 1, 1, 2, 3]);
		expect(db.prepare('SELECT type, status, unread, is_del FROM email WHERE email_id <= 2 ORDER BY email_id').all())
			.toEqual([{ type: 0, status: 0, unread: 0, is_del: 0 }, { type: 1, status: 1, unread: 0, is_del: 0 }]);
		const again = (await trash.move(c, [1], 1)).moved[0];
		expect(again.trashId).toBeGreaterThan(2);
		expect(again.expiresAt).toBe(start + 111 + DAY);
		expect(await trash.purge(c, [1], 1)).toEqual({ deleted: [] });
		expect(await trash.restore(c, [1], 1)).toEqual({ restored: [] });
		expect(ids('email_trash')).toEqual([1]);
		expect(removeObjects).not.toHaveBeenCalled();
	});

	it('拒绝空、越界或非整型 ID，软删旧记录不加入回收站，后台恢复不越过回收站', async () => {
		for (const emailIds of [undefined, '1e0', '1.0', '1,', '1, 2', '-1', '0x01']) {
			await expect(emailService.delete(c, { emailIds }, 1)).rejects.toMatchObject({ code: 400 });
		}
		for (const input of [undefined, [], [0], [1.1], ['1'], [1, null], Array(96).fill(1)]) {
			for (const op of [trash.move, trash.restore, trash.purge]) {
				await expect(op(c, input, 1)).rejects.toMatchObject({ code: 400 });
			}
		}
		await trash.ensure(c);
		expect(ids('email_trash')).toEqual([]);
		settings.syncDelete = 1;
		await emailService.delete(c, { emailIds: '1' }, 1);
		await emailService.restoreByUserId(c, 1);
		expect(db.prepare('SELECT email_id FROM email WHERE is_del = 1').all()).toEqual([{ email_id: 1 }]);
		expect(ids('email_trash')).toEqual([1]);
	});

	it('重复和并发写入只有一个赢家，失败事务不留下半条回收记录', async () => {
		db.exec("CREATE TRIGGER fail_move BEFORE UPDATE OF is_del ON email WHEN OLD.email_id = 2 BEGIN SELECT RAISE(ABORT,'failed'); END");
		await expect(trash.move(c, [1, 2], 1)).rejects.toThrow('failed');
		expect(ids('email_trash')).toEqual([]);
		expect(db.prepare('SELECT is_del FROM email WHERE email_id = 1').get().is_del).toBe(0);
		db.exec('DROP TRIGGER fail_move');
		const [row] = (await Promise.all([trash.move(c, [1], 1), trash.move(c, [1], 1)])).flatMap(res => res.moved);
		const [a, b] = await Promise.all([trash.restore(c, [row.trashId], 1), trash.purge(c, [row.trashId], 1)]);
		expect([...a.restored, ...b.deleted]).toEqual([1]);
		expect(ids('email_trash')).toEqual([]);
		expect(ids('attachments').includes(1)).toBe(a.restored.length === 1);
	});

	it('已失效、切换归属的邮箱或停用账号均无法恢复、清空或手工彻删', async () => {
		const { moved } = await trash.move(c, [1, 10], 1);
		expect(moved.find(row => row.emailId === 10).expiresAt).toBe(Date.parse('2026-12-02T00:00:00Z'));
		expect(db.prepare('SELECT expires_at FROM email_trash WHERE email_id=10').get().expires_at).toBe(start + 30 * DAY);
		const batch = moved.map(row => row.trashId);
		clock.mockReturnValue(start + DAY);
		db.exec('UPDATE user SET status=1 WHERE user_id=1');
		expect(await trash.previewEmpty(c, 1)).toEqual({ count: 0, preview: '' });
		expect(await trash.restore(c, batch, 1)).toEqual({ restored: [] });
		db.exec('UPDATE user SET status=0; UPDATE account SET user_id=2 WHERE account_id=1');
		expect(await trash.purge(c, batch, 1)).toEqual({ deleted: [] });
		expect(await trash.purge(c, batch, 2)).toEqual({ deleted: [] });
		db.exec('UPDATE account SET user_id=1, is_del=1 WHERE account_id=1');
		expect(await trash.restore(c, batch, 1)).toEqual({ restored: [] });
		expect(ids('email_trash')).toEqual([1, 10]);
	});

	it('到期立即禁止还原，普通自动清理跳过回收站；回收站清理不受账号排除名单影响', async () => {
		Object.assign(settings, { trashRetentionDays: 1, autoCleanDays: 7, autoCleanExclude: 'OTHER@example.net' });
		const { moved } = await trash.move(c, [1], 1);
		await emailService.autoClean(c);
		expect(ids('email')).toEqual([1, 3, 7]);
		await trash.move(c, [3], 2);
		clock.mockReturnValue(start + DAY - 1);
		expect(await trash.cleanup(c)).toBe(0);
		clock.mockReturnValue(start + DAY);
		expect(await trash.restore(c, [moved[0].trashId], 1)).toEqual({ restored: [] });
		expect(await trash.previewEmpty(c, 1)).toEqual({ count: 0, preview: '' });
		expect(await trash.cleanup(c)).toBe(2);
		expect(ids('email')).toEqual([7]);
		expect(ids('email_trash')).toEqual([]);
	});

	it('单轮定时清理至多处理十批，未处理部分不可还原，后续继续清理并重试附件', async () => {
		const emails = await fillTrash(952);
		db.exec(`INSERT INTO attachments(email_id, key) SELECT email_id, 'file-' || email_id FROM email_trash;
			UPDATE account SET is_del=1 WHERE account_id=1`);
		clock.mockReturnValue(start + 30 * DAY);
		expect(await trash.cleanup(c)).toBe(950);
		expect(removeObjects).toHaveBeenCalledTimes(10);
		expect(ids('email_trash')).toEqual(emails.slice(-2));
		db.exec('UPDATE account SET is_del=0 WHERE account_id=1');
		expect(await trash.restore(c, [951, 952], 1)).toEqual({ restored: [] });
		expect(await trash.cleanup(c)).toBe(2);
		expect(ids('email_trash')).toEqual([]);
		expect(removeObjects).toHaveBeenCalledTimes(11);
		expect(db.prepare('SELECT key FROM mail_object_gc').all()).toEqual([]);
	});

	it('清空凭据绑定用户和回收代次，分批清空不误删预览后新增或重新移入的邮件', async () => {
		const emails = await fillTrash(195);
		const { count, preview } = await trash.previewEmpty(c, 1);
		expect(count).toBe(195);
		await expect(trash.empty(c, preview, 2)).rejects.toMatchObject({ code: 409 });
		await expect(trash.empty(c, await jwtUtils.generateToken(c, { userId: 1 }, 60), 1)).rejects.toMatchObject({ code: 409 });
		clock.mockReturnValue(start + 601000);
		await expect(trash.empty(c, preview, 1)).rejects.toMatchObject({ code: 409 });
		clock.mockReturnValue(start);
		await trash.restore(c, [195], 1);
		await trash.move(c, [emails.at(-1), 1], 1);
		const first = await trash.empty(c, preview, 1);
		expect(first.deleted).toBe(94);
		expect((await trash.empty(c, preview, 1)).deleted).toBe(0);
		await trash.move(c, [2], 1);
		const second = await trash.empty(c, first.next, 1);
		expect(second.deleted).toBe(95);
		expect(await trash.empty(c, second.next, 1)).toEqual({ deleted: 5, next: null });
		expect(ids('email_trash')).toEqual([1, 2, emails.at(-1)]);
	});

	it('永久删除原子清除内容、星标、附件引用和翻译，保留仍被引用的对象并重试失败任务', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { moved } = await trash.move(c, [1, 2], 1);
		db.exec(`INSERT INTO translate_cache VALUES(1,'zh','text','cache',5,0);
			CREATE TRIGGER fail_related BEFORE DELETE ON star BEGIN SELECT RAISE(ABORT,'failed'); END`);
		await expect(trash.purge(c, [moved[0].trashId], 1)).rejects.toThrow('failed');
		expect(ids('email_trash')).toEqual([1, 2]);
		expect(ids('attachments')).toEqual([1, 1, 1, 2, 3]);
		expect(ids('translate_cache')).toEqual([1]);
		expect(removeObjects).not.toHaveBeenCalled();
		db.exec('DROP TRIGGER fail_related');
		removeObjects.mockRejectedValueOnce(new Error('storage failed'));
		expect(await trash.purge(c, [moved[0].trashId], 1)).toEqual({ deleted: [1] });
		expect(removeObjects).toHaveBeenCalledWith(c, ['one']);
		expect(ids('email')).not.toContain(1);
		expect(ids('star')).toEqual([2, 3]);
		expect(ids('translate_cache')).toEqual([]);
		expect(ids('attachments')).toEqual([2, 3]);
		expect(ids('email_trash')).toEqual([2]);
		expect(db.prepare('SELECT key FROM mail_object_gc').all()).toEqual([{ key: 'one' }]);
		clock.mockReturnValue(start + 3600000);
		await trash.cleanup(c);
		expect(removeObjects).toHaveBeenCalledTimes(2);
		expect(db.prepare('SELECT key FROM mail_object_gc').all()).toEqual([]);
		await emailService.physicsDelete(c, { emailIds: '2' });
		expect(removeObjects).toHaveBeenLastCalledWith(c, ['shared']);
		expect(ids('email_trash')).toEqual([]);
	});

	it('删除邮箱地址及账号时清理其回收记录，重试前检查重新出现的引用', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		removeObjects.mockRejectedValueOnce(new Error('temporary'));
		await trash.move(c, [1, 2, 10], 1);
		await emailService.physicsDeleteByAccountId(c, 1);
		expect(ids('email_trash')).toEqual([10]);
		db.exec("INSERT INTO attachments VALUES (10,'one')");
		clock.mockReturnValue(start + 3600000);
		await trash.cleanup(c);
		expect(removeObjects).toHaveBeenLastCalledWith(c, ['shared']);
		await emailService.physicsDeleteUserIds(c, [1]);
		expect(ids('email_trash')).toEqual([]);
		expect(removeObjects).toHaveBeenLastCalledWith(c, ['one']);
		expect(ids('attachments')).toEqual([3]);
	});

	it('跨邮箱、跨用户的同名附件在最后一个引用消失前不回收', async () => {
		db.exec("INSERT INTO attachments VALUES (10,'shared'), (3,'shared')");
		await trash.move(c, [3], 2);
		await emailService.physicsDeleteByAccountId(c, 1);
		expect(removeObjects).toHaveBeenCalledWith(c, ['one']);
		await emailService.physicsDeleteUserIds(c, [1]);
		expect(removeObjects).toHaveBeenCalledTimes(1);
		expect(ids('email_trash')).toEqual([3]);
		expect(ids('attachments')).toEqual([3, 3]);
		await emailService.physicsDeleteUserIds(c, [2]);
		expect(removeObjects).toHaveBeenCalledTimes(2);
		expect(removeObjects.mock.calls[1][1].sort()).toEqual(['other', 'shared']);
	});

	it('S3 删除即使 HTTP 成功也不可忽略部分对象失败', async () => {
		vi.spyOn(s3Service, 'client').mockResolvedValue({
			middlewareStack: { add: vi.fn() }, send: async () => ({ Errors: [{ Key: 'failed' }] })
		});
		await expect(s3Service.deleteObj(c, ['ok', 'failed'])).rejects.toThrow('1 objects');
	});
});
