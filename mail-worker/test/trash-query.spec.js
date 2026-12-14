import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import constant from '../src/const/constant';
import permService from '../src/service/perm-service';
import { trashDetail, trashList } from '../src/service/trash-query';
import trashService from '../src/service/trash-service';
import jwtUtils from '../src/utils/jwt-utils';

const now = Date.UTC(2032, 0, 1);
const day = 86400_000;
let db, c;

function prepare(sql, params = []) {
	return {
		bind: (...values) => prepare(sql, values),
		first: async () => db.prepare(sql).get(...params) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...params) }),
		run: async () => ({ meta: db.prepare(sql).run(...params) })
	};
}

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(now);
	db = new DatabaseSync(':memory:');
	db.exec(`
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, active_time TEXT, is_del INTEGER DEFAULT 0, status INTEGER DEFAULT 0);
		CREATE TABLE account (account_id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT, is_del INTEGER, expire_time TEXT);
		CREATE TABLE email (
			email_id INTEGER PRIMARY KEY, user_id INTEGER, account_id INTEGER, is_del INTEGER DEFAULT 0,
			type INTEGER DEFAULT 0, status INTEGER DEFAULT 0, unread INTEGER DEFAULT 0, create_time TEXT,
			subject TEXT, send_email TEXT, sender_email TEXT, name TEXT, to_email TEXT, to_name TEXT,
			code TEXT, recipient TEXT, cc TEXT, bcc TEXT, message TEXT, text TEXT, content TEXT
		);
		CREATE TABLE star (user_id INTEGER, email_id INTEGER);
		CREATE TABLE attachments (
			att_id INTEGER PRIMARY KEY, email_id INTEGER, user_id INTEGER, account_id INTEGER,
			key TEXT, filename TEXT, size INTEGER, mime_type TEXT, type INTEGER
		);
		INSERT INTO user (user_id,email) VALUES (1,'a@test.example'), (2,'b@test.example');
		INSERT INTO account VALUES
			(10, 1, 'a@test.example', 0, NULL),
			(20, 1, 'b@test.example', 0, '2032-01-02 00:00:00'),
			(30, 1, 'removed@test.example', 1, NULL),
			(40, 1, 'expired@test.example', 0, '2032-01-01 00:00:00'),
			(50, 2, 'other@test.example', 0, NULL);
		INSERT INTO email (email_id, user_id, account_id, type, subject) VALUES
			(101, 1, 10, 0, 'received'), (102, 1, 20, 1, 'sent'), (103, 1, 10, 1, 'sent'),
			(104, 1, 20, 0, 'received'), (105, 1, 30, 0, 'removed'), (106, 1, 40, 0, 'expired'),
			(107, 1, 10, 0, 'expired trash'), (108, 2, 50, 0, 'other'), (109, 1, 10, 0, 'legacy'),
			(110, 1, 10, 0, 'saving'), (111, 1, 10, 0, 'no recipient');
		UPDATE email SET is_del = 1 WHERE email_id = 109;
		UPDATE email SET status = 6 WHERE email_id = 110;
		UPDATE email SET status = 7 WHERE email_id = 111;
	`);
	const env = {
		db: { prepare, batch: statements => Promise.all(statements.map(s => s.all())) },
		jwt_secret: 'trash-query-tests-only'
	};
	c = { env };
	await trashService.ensure(c);
	// 移入顺序和发信顺序不同。109 是升级前删除的邮件，没有回收记录。
	const insert = db.prepare(`INSERT INTO email_trash (trash_id, email_id, user_id, account_id, deleted_at, expires_at)
		SELECT ?, email_id, user_id, account_id, ?, ? FROM email WHERE email_id = ?`);
	for (const [i, emailId] of [103, 101, 104, 102, 105, 106, 107, 108, 110, 111].entries()) {
		insert.run(301 + i, now - day, emailId === 107 ? now : now + day * 29, emailId);
	}
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	db.close();
});

it('只展示本人有效邮箱的未到期记录，隐藏其他用户、失效邮箱和历史删除数据', async () => {
	const page = await trashList(c, {}, 1);
	expect(page.list.map(row => row.emailId)).toEqual([102, 104, 101, 103]);
	expect(page).toMatchObject({ total: 4, hasMore: false });
	expect(page.list[0]).toMatchObject({ accountEmail: 'b@test.example', expiresAt: now + day });
	expect(page.list[2]).toMatchObject({ accountEmail: 'a@test.example', expiresAt: now + day * 29 });
	expect(await trashList(c, { accountId: '50' }, 1)).toEqual({ list: [], total: 0, hasMore: false });
	for (const id of [305, 306, 307, 308, 309, 310]) {
		await expect(trashDetail(c, id, 1)).rejects.toMatchObject({ code: 404 });
	}
	expect(await trashDetail(c, 308, 2)).toMatchObject({ emailId: 108 });
	vi.setSystemTime(now + day);
	expect((await trashList(c, {}, 1)).list.map(row => row.emailId)).toEqual([101, 103]);
	await expect(trashDetail(c, 304, 1)).rejects.toMatchObject({ code: 404 });
	db.exec('UPDATE user SET status = 1 WHERE user_id = 1');
	expect((await trashList(c, {}, 1)).total).toBe(0);
	await expect(trashDetail(c, 301, 1)).rejects.toMatchObject({ code: 404 });
});

it('按移入顺序翻页，游标不改变筛选总数，支持邮箱和收发类型组合筛选', async () => {
	const page = await trashList(c, { size: '2' }, 1);
	expect(page).toMatchObject({ total: 4, hasMore: true, list: [{ trashId: 304 }, { trashId: 303 }] });
	const next = await trashList(c, { size: 2, before: String(page.list[1].trashId) }, 1);
	expect(next).toMatchObject({ total: 4, hasMore: false, list: [{ trashId: 302 }, { trashId: 301 }] });
	expect(await trashList(c, { accountId: '10', type: '1' }, 1)).toMatchObject({ total: 1, list: [{ emailId: 103 }] });
	expect(await trashList(c, { type: '0' }, 1)).toMatchObject({ total: 2, list: [{ emailId: 104 }, { emailId: 101 }] });
});

it('全文搜索按字面匹配 %、_、!，覆盖摘要之外的纯文本和 HTML 正文', async () => {
	db.prepare('UPDATE email SET text = ? WHERE email_id = 101').run('x'.repeat(2048) + '50%_!');
	db.exec(`UPDATE email SET content = '<p>50%_!</p>' WHERE email_id IN (103, 108);
		UPDATE email SET text = '50xx!' WHERE email_id = 102;
		UPDATE email SET text = '50%q!' WHERE email_id = 104`);
	const page = await trashList(c, { text: ' 50%_! ', size: 1, accountId: 10 }, 1);
	expect(page).toMatchObject({ total: 2, hasMore: true, list: [{ emailId: 101 }] });
	expect(await trashList(c, { text: '50%_!', before: page.list[0].trashId }, 1))
		.toMatchObject({ total: 2, hasMore: false, list: [{ emailId: 103 }] });
});

it('列表只返回摘要和本人附件数量，详情保留星标及正文并排除内嵌和归属不符的附件', async () => {
	db.exec(`UPDATE email SET content = '<p>正文</p>', text = '正文' WHERE email_id = 101;
		INSERT INTO star VALUES (1, 101), (2, 103);
		INSERT INTO attachments VALUES
			(1, 101, 1, 10, 'own', 'letter.txt', 12, 'text/plain', 0),
			(2, 101, 1, 10, 'embed', NULL, 10, NULL, 1),
			(3, 101, 1, 20, 'different-account', NULL, 10, NULL, 0),
			(4, 101, 2, 10, 'different-user', NULL, 10, NULL, 0)`);
	const page = await trashList(c, { accountId: 10 }, 1);
	expect(page.list).toMatchObject([
		{ emailId: 101, attCount: 1, isStar: 1, summaryOnly: true, listText: '正文' },
		{ emailId: 103, attCount: 0, isStar: 0 }
	]);
	expect(page.list[0]).not.toHaveProperty('text');
	expect(page.list[0]).not.toHaveProperty('content');
	expect(await trashDetail(c, '302', 1)).toMatchObject({
		emailId: 101, isStar: 1, text: '正文', content: '<p>正文</p>',
		attList: [{ attId: 1, key: 'own', filename: 'letter.txt', size: 12, mimeType: 'text/plain' }]
	});
});

it('拒绝无效筛选、游标和详情 ID', async () => {
	for (const params of [{ size: 0 }, { before: 1.2 }, { accountId: -1 }, { type: '2' }, { text: 'a'.repeat(513) }]) {
		await expect(trashList(c, params, 1)).rejects.toMatchObject({ code: 400 });
	}
	await expect(trashDetail(c, 'NaN', 1)).rejects.toMatchObject({ code: 400 });
});

it('六个回收站接口均要求 email:delete，具备权限仍按登录用户筛选', async () => {
	await import('../src/security/security');
	await import('../src/api/email-api');
	const { default: app } = await import('../src/hono/hono');
	const token = crypto.randomUUID();
	const auth = await jwtUtils.generateToken(c, { token, userId: 1, gen: constant.AUTH_GEN });
	c.env.kv = { get: async () => ({
		user: { userId: 1, email: 'a@test.example' }, tokens: [token], refreshTime: new Date().toISOString()
	}) };
	const perm = vi.spyOn(permService, 'userPermKeys').mockResolvedValue(['account:query', 'all-email:delete']);
	const request = async (path, body) => (await app.request('/email/trash/' + path, {
		method: body ? 'POST' : 'GET', headers: { Authorization: auth }, body: JSON.stringify(body)
	}, c.env)).json();
	for (const path of ['list', 'detail?trashId=302', 'empty/preview']) {
		expect((await request(path)).code).toBe(403);
	}
	for (const path of ['restore', 'purge', 'empty']) {
		expect((await request(path, { trashIds: [302] })).code).toBe(403);
	}
	perm.mockResolvedValue(['email:delete']);
	expect(await request('list?userId=2')).toMatchObject({ code: 200, data: { total: 4 } });
	expect((await request('detail?trashId=308&userId=2')).code).toBe(404);
	expect(await request('detail?trashId=302')).toMatchObject({ code: 200, data: { emailId: 101 } });
	expect(await request('restore', { trashIds: [302, 308] })).toMatchObject({ code: 200, data: { restored: [101] } });
	expect(await request('purge', { trashIds: [303, 308] })).toMatchObject({ code: 200, data: { deleted: [104] } });
	const { data } = await request('empty/preview');
	expect(data.count).toBe(2);
	expect(await request('empty', { preview: data.preview })).toMatchObject({ code: 200, data: { deleted: 2 } });
	expect((await trashList(c, {}, 1)).total).toBe(0);
	expect(await trashDetail(c, 308, 2)).toMatchObject({ emailId: 108 });
});
