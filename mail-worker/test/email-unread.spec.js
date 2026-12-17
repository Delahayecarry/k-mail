import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import emailService from '../src/service/email-service';
import { dbInit } from '../src/init/init';
import { recoverReceived, saveReceived } from '../src/service/receive-service';
import accountService from '../src/service/account-service';
import userService from '../src/service/user-service';
import starService from '../src/service/star-service';
import attService from '../src/service/att-service';
import settingService from '../src/service/setting-service';
import subWorkerStore from '../src/utils/sub-worker-store';
import subWorkerService from '../src/service/sub-worker-service';
import subWorker from '../../mail-sub-worker/src/index';

function createFakeD1(db) {
	const prepare = (sql, args = []) => {
		const stmt = {
			bind: (...values) => prepare(sql, values),
			all: async () => ({ results: db.prepare(sql).all(...args), success: true }),
			raw: async () => {
				const prepared = db.prepare(sql);
				const rows = prepared.all(...args);
				const cols = prepared.columns().map((col) => col.name);
				return rows.map((row) => cols.map((col) => row[col]));
			},
			first: async () => db.prepare(sql).get(...args) ?? null,
			run: async () => ({ meta: db.prepare(sql).run(...args), success: true }),
			_exec: () => db.prepare(sql).all(...args),
		};
		return stmt;
	};
	return {
		prepare,
		batch: async statements => {
			db.exec('BEGIN');
			try {
				const rows = statements.map(s => ({ results: s._exec(), meta: { changes: db.prepare('SELECT changes() AS n').get().n }, success: true }));
				db.exec('COMMIT');
				return rows;
			} catch (e) {
				db.exec('ROLLBACK');
				throw e;
			}
		},
	};
}

let db;
let c;

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	db.exec(`
		CREATE TABLE account (
			account_id INTEGER PRIMARY KEY AUTOINCREMENT,
			email TEXT NOT NULL,
			name TEXT NOT NULL DEFAULT '',
			status INTEGER NOT NULL DEFAULT 0,
			latest_email_time TEXT,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			user_id INTEGER NOT NULL,
			is_del INTEGER NOT NULL DEFAULT 0,
			all_receive INTEGER NOT NULL DEFAULT 0,
			sort INTEGER NOT NULL DEFAULT 0,
			expire_time TEXT,
			is_temp INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE email (
			email_id INTEGER PRIMARY KEY AUTOINCREMENT,
			send_email TEXT,
			name TEXT,
			sender_email TEXT NOT NULL DEFAULT '',
			account_id INTEGER NOT NULL,
			user_id INTEGER NOT NULL,
			subject TEXT,
			code TEXT NOT NULL DEFAULT '',
			text TEXT,
			content TEXT,
			cc TEXT DEFAULT '[]',
			bcc TEXT DEFAULT '[]',
			recipient TEXT,
			to_email TEXT NOT NULL DEFAULT '',
			to_name TEXT NOT NULL DEFAULT '',
			in_reply_to TEXT DEFAULT '',
			relation TEXT DEFAULT '',
			message_id TEXT DEFAULT '',
			type INTEGER NOT NULL DEFAULT 0,
			status INTEGER NOT NULL DEFAULT 0,
			resend_email_id TEXT,
			message TEXT,
			unread INTEGER NOT NULL DEFAULT 0,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			is_del INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE star (
			star_id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			email_id INTEGER NOT NULL,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE attachments (
			att_id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			email_id INTEGER NOT NULL,
			account_id INTEGER NOT NULL,
			key TEXT NOT NULL,
			filename TEXT,
			mime_type TEXT,
			size INTEGER,
			disposition TEXT,
			related TEXT,
			content_id TEXT,
			encoding TEXT,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			status INTEGER NOT NULL DEFAULT 0,
			type INTEGER NOT NULL DEFAULT 0
		);
		CREATE INDEX idx_email_list_user ON email(user_id, type, is_del, email_id);
		CREATE INDEX idx_email_list_account ON email(user_id, account_id, type, is_del, email_id);
	`);

	c = { env: { db: createFakeD1(db) } };
	await dbInit.v3_9DB(c);

	// 账号 1、2 正常，账号 3 已软删
	db.prepare(`INSERT INTO account (account_id, email, user_id, is_del) VALUES (1, 'a@test.com', 1, 0)`).run();
	db.prepare(`INSERT INTO account (account_id, email, user_id, is_del) VALUES (2, 'b@test.com', 1, 0)`).run();
	db.prepare(`INSERT INTO account (account_id, email, user_id, is_del) VALUES (3, 'deleted@test.com', 1, 1)`).run();

	const insertEmail = db.prepare(`
		INSERT INTO email (email_id, account_id, user_id, subject, text, content, to_email, send_email, name, type, unread, is_del)
		VALUES (?, ?, 1, ?, '', '', 'a@test.com', 'sender@ext.com', 'Sender', ?, ?, ?)
	`);

	// 账号 1：共 10 封收件，其中旧的 6 封（id 1..6）未读，最新的 4 封（id 7..10）已读
	for (let id = 1; id <= 10; id++) {
		insertEmail.run(id, 1, `acc1-${id}`, 0, id <= 6 ? 0 : 1, 0);
	}
	// 账号 2：共 4 封收件，其中 3 封未读（id 11..13），1 封已读（id 14）
	for (let id = 11; id <= 14; id++) {
		insertEmail.run(id, 2, `acc2-${id}`, 0, id <= 13 ? 0 : 1, 0);
	}
	// 已软删邮件（id 15，未读，不应计入）
	insertEmail.run(15, 1, 'deleted-mail', 0, 0, 1);
	// 已软删账号的邮件（id 16，未读，不应计入）
	insertEmail.run(16, 3, 'deleted-acc-mail', 0, 0, 0);
	// 已发送邮件（id 17，unread=0，不应计入收件未读）
	insertEmail.run(17, 1, 'sent-mail', 1, 0, 0);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	db.close();
});

describe('mailbox paging, summary and delivery', () => {
	it('keeps star, unread status and attachments isolated from ordinary actions while in trash', async () => {
		db.exec("INSERT INTO attachments(user_id, email_id, account_id, key) VALUES (1, 1, 1, 'document')");
		const item = { emailId: 1 };
		await starService.add(c, item, 1);
		await starService.add(c, item, 1);
		expect(await attService.list(c, item, 1)).toHaveLength(1);
		db.exec('UPDATE email SET is_del=1 WHERE email_id=1');
		await starService.cancel(c, item, 1);
		await expect(starService.add(c, { emailId: 15 }, 1)).rejects.toThrow();
		await emailService.read(c, { emailIds: [1, 2] }, 1);
		expect(db.prepare('SELECT email_id FROM star').all()).toEqual([{ email_id: 1 }]);
		expect(db.prepare('SELECT unread FROM email WHERE email_id IN (1,2) ORDER BY email_id').all())
			.toEqual([{ unread: 0 }, { unread: 1 }]);
		expect(await attService.list(c, item, 1)).toEqual([]);
		db.exec('UPDATE email SET is_del=0 WHERE email_id=1');
		await starService.cancel(c, item, 1);
		expect(db.prepare('SELECT * FROM star').all()).toEqual([]);
	});

	it('searches beyond the first page, combining dates, flags, address, subject and literal wildcards', async () => {
		db.exec(`UPDATE email SET code = '702133', subject = 'Welcome 50%_!', create_time = '2026-01-02 13:00:00'
			WHERE email_id IN (1, 3, 11, 15, 16);
			INSERT INTO attachments (user_id,email_id,account_id,key,type) VALUES
				(1,1,1,'a',0),(1,3,1,'b',1),(1,11,2,'c',0),(1,15,1,'d',0),(1,16,3,'e',0);
			INSERT INTO star (user_id,email_id) VALUES (1,1),(1,3)`);
		const params = { accountId: 1, size: 1, summary: 1, allReceive: 1, searchType: 'advanced',
			text: 'from:ext.com to:a@test.com subject:"Welcome 50%_!" after:2026-01-02 before:2026-01-03 has:code is:unread' };
		const page = await emailService.list(c, { ...params, quick: 'attachment' }, 1);
		expect(page).toMatchObject({ total: 2, unreadTotal: 2, list: [{ emailId: 11 }] });
		const next = await emailService.list(c, { ...params, quick: 'attachment', emailId: 11, skipMeta: 1 }, 1);
		expect(next.list.map(m => m.emailId)).toEqual([1]);
		const star = await starService.list(c, { ...params, quick: 'attachment' }, 1);
		expect(star).toMatchObject({ total: 1, list: [{ emailId: 1 }] });
		const codes = await emailService.list(c, { ...params, text: '', quick: 'code' }, 1);
		expect(codes.total).toBe(3);
		expect((await emailService.list(c, { ...params, text: 'before:2026-01-02' }, 1)).total).toBe(0);
		await expect(emailService.list(c, { ...params, text: 'after:2026-02-30' }, 1)).rejects.toThrow();
	});

	it('paginates fuzzy matching addresses and leaves the active mailbox accessible outside the filter', async () => {
		db.exec(`INSERT INTO account(email, user_id, expire_time) VALUES
			('foo_1@example.org',1,'2099-01-01'),('foo_2@example.org',1,'2099-01-01'),
			('foo_3@example.org',2,'2099-01-01'),('foo_4@example.org',1,null)`);
		const params = { paged: 1, q: 'fo_ exrg', kind: 'temp', size: 1, focus: 1 };
		const first = await accountService.list(c, params, 1);
		expect(first).toMatchObject({ list: [{ accountId: 4 }], more: true, selected: { accountId: 1 }, counts: { all: 5, temp: 2 } });
		expect(await accountService.list(c, { ...params, accountId: 4, lastSort: 0 }, 1))
			.toMatchObject({ list: [{ accountId: 5 }], more: false });
		expect((await accountService.list(c, { paged: 1, focus: 6, lookup: '1' }, 1)).list).toEqual([]);
	});

	it('keeps legacy pin requests and unpins only the selected secondary mailbox', async () => {
		vi.spyOn(userService, 'selectById').mockResolvedValue({ userId: 1, email: 'A@test.com' });
		db.exec("INSERT INTO account (email, user_id) VALUES ('another@test.com', 1)");
		const order = async () => (await accountService.list(c, { paged: 1 }, 1)).list.map(a => [a.accountId, a.sort]);
		await accountService.setAsTop(c, { accountId: 2 }, 1);
		await accountService.setAsTop(c, { accountId: 4, pinned: true }, 1);
		expect(await order()).toEqual([[1, 3], [4, 2], [2, 1]]);
		await accountService.setAsTop(c, { accountId: 4, pinned: false }, 1);
		expect(await order()).toEqual([[1, 3], [2, 1], [4, 0]]);
	});

	it('does not unpin the primary address, deleted mailboxes, or another user’s mailboxes', async () => {
		vi.spyOn(userService, 'selectById').mockResolvedValue({ userId: 1, email: 'A@test.com' });
		db.exec("INSERT INTO account (email, user_id) VALUES ('foreign@test.com', 2); UPDATE account SET sort = 9");
		for (const accountId of [1, 3, 4]) await accountService.setAsTop(c, { accountId, pinned: false }, 1);
		expect(db.prepare('SELECT COUNT(*) AS n FROM account WHERE sort <> 9').get().n).toBe(0);
	});

	it('pins more than 100 secondary mailboxes together and pages ties by id', async () => {
		vi.spyOn(userService, 'selectById').mockResolvedValue({ userId: 1, email: 'A@test.com' });
		db.exec("INSERT INTO account (email, user_id) VALUES ('foreign@test.com', 2)");
		const insert = db.prepare('INSERT INTO account (email, user_id) VALUES (?, 1)');
		const ids = Array.from({ length: 115 }, (_, i) => insert.run(`item${i}@test.com`).lastInsertRowid);
		await accountService.setAsTop(c, { accountId: 2 }, 1);
		await accountService.setAsTop(c, { accountIds: [1, 3, 4, ids[0], ...ids.toReversed()] }, 1);
		const first = await accountService.list(c, { paged: 1, size: 60 }, 1);
		const cursor = first.list.at(-1);
		const second = await accountService.list(c, { paged: 1, size: 60, accountId: cursor.accountId, lastSort: cursor.sort }, 1);
		expect([...first.list, ...second.list].map(a => [a.accountId, a.sort]))
			.toEqual([[1, 3], ...ids.map(id => [id, 2]), [2, 1]]);
		expect(db.prepare('SELECT sort FROM account WHERE account_id IN (3, 4)').all()).toEqual([{ sort: 0 }, { sort: 0 }]);
	});

	it('does not change ordering for empty, malformed or ineligible pin targets', async () => {
		vi.spyOn(userService, 'selectById').mockResolvedValue({ userId: 1, email: 'A@test.com' });
		db.exec("INSERT INTO account (email, user_id) VALUES ('foreign@test.com', 2)");
		for (const accountIds of [null, '2', [], [true, -2, 0, 2.5, '2', null, {}, [2]], [1, 3, 4, 999]]) {
			await accountService.setAsTop(c, { accountIds }, 1);
		}
		expect(db.prepare('SELECT COUNT(*) AS n FROM account WHERE sort <> 0').get().n).toBe(0);
	});

	it('returns admin summaries without content and walks all forward pages even with a deleted recipient', async () => {
		db.exec(`CREATE TABLE user(user_id INTEGER PRIMARY KEY,email TEXT);
			INSERT INTO user VALUES (1,'admin@example.test')`);
		for (let i = 0; i < 63; i++) db.exec("INSERT INTO email(user_id,account_id,content) VALUES (1,3,'full')");
		const page = await emailService.allList(c, { type: 'all', summary: 1, size: 10 });
		expect(page.total).toBe(80);
		expect(page.list[0]).not.toHaveProperty('content');
		const detail = await emailService.allList(c, { type: 'all', detailId: 19, full: 1, skipMeta: 1 });
		expect(detail).toMatchObject({ list: [{ emailId: 19, content: 'full' }], total: null, latestEmail: null });
		const first = await emailService.allEmailLatest(c, { emailId: 17, forward: 1, summary: 1 });
		const next = await emailService.allEmailLatest(c, { emailId: first.at(-1).emailId, forward: 1, summary: 1 });
		expect([...first, ...next].map(m => m.emailId)).toEqual(Array.from({ length: 63 }, (_, i) => i + 18));
		expect(first[0].userEmail).toBe('admin@example.test');
	});

	it('filters admin mail across pages by owner, literal address, dates, unread state, codes and real attachments', async () => {
		db.exec(`CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT);
			INSERT INTO user VALUES (1, 'owner@test.com'), (2, 'other@test.com');
			UPDATE email SET send_email = 'a_50%!@EXAMPLE.org', code = '012345', create_time = '2026-06-01 23:59:59';
			UPDATE email SET user_id = 2 WHERE email_id = 2;
			UPDATE email SET send_email = 'ab50xyz!@example.org' WHERE email_id = 3;
			UPDATE email SET code = '' WHERE email_id = 4;
			UPDATE email SET status = 6 WHERE email_id = 5;
			UPDATE email SET create_time = '2026-06-02 00:00:00' WHERE email_id = 6;
			INSERT INTO attachments (user_id, email_id, account_id, key, type)
				SELECT user_id, email_id, account_id, 'key', CASE WHEN email_id = 12 THEN 1 ELSE 0 END
				FROM email WHERE email_id <= 12 OR email_id = 17`);
		const params = { type: 'unread', summary: 1, size: 1, searchType: 'senderAddress', text: ' a_50%!@example.org ',
			'q.user': 'OWNER@', 'q.recipientAddress': 'a@test.com', hasCode: '1', hasAttachment: '1',
			startDate: '2026-06-01 00:00:00', endDate: '2026-06-01 23:59:59' };
		expect(await emailService.allList(c, params)).toMatchObject({ total: 2, list: [{ emailId: 11 }] });
		expect(await emailService.allList(c, { ...params, emailId: 11, skipMeta: 1 }))
			.toMatchObject({ total: null, list: [{ emailId: 1 }] });
		expect(await emailService.allList(c, { ...params, timeSort: 1, emailId: 1 }))
			.toMatchObject({ total: 2, list: [{ emailId: 11 }] });
	});

	it('filters admin mail forwarded from other mailboxes by comparing header To / Cc with the delivered address', async () => {
		db.exec(`CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT);
			INSERT INTO email (email_id, user_id, account_id, type, to_email, send_email, recipient, cc) VALUES
				(101, 1, 1, 0, 'a@test.com', 'no-reply@asu.edu', '[{"address":"Student@ASU.edu","name":"S"}]', '[]'),
				(102, 1, 1, 0, 'A@test.com', 'x@ext.com', '[{"address":"a@test.com","name":""}]', '[]'),
				(103, 1, 1, 0, 'a@test.com', 'x@ext.com', '[{"address":"other@ext.com","name":""}]', '[{"address":"a@test.com","name":""}]'),
				(104, 1, 1, 0, 'a@test.com', 'News@ext.com', '[{"address":"news@ext.com","name":""}]', '[]'),
				(105, 1, 1, 0, 'a@test.com', 'x@ext.com', '[{"name":"team","group":[{"address":"t1@ext.com","name":""}]}]', NULL),
				(106, 1, 1, 1, 'a@test.com', 'a@test.com', '[{"address":"out@ext.com","name":""}]', '[]')`);
		const page = await emailService.allList(c, { type: 'forward', summary: 1, size: 20 });
		expect(page.list.map(m => m.emailId).sort()).toEqual([101, 105]);
		expect(page.total).toBe(2);
	});

	it('finds outgoing recipient addresses without matching JSON keys or scanning bodies in general admin search', async () => {
		db.exec(`CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT);
			CREATE INDEX idx_email_to_email_nocase ON email(to_email COLLATE NOCASE);
			CREATE INDEX idx_email_send_email_nocase ON email(send_email COLLATE NOCASE);
			UPDATE email SET recipient = '[{"address":"first@test.com","name":"Display"}, "last@test.com"]',
				to_email = '', send_email = 'admin@test.com', content = '<p>body-only</p>' WHERE email_id = 17;
			INSERT INTO email (user_id, account_id, type, recipient) VALUES (1, 1, 1, 'one@test.com; legacy@test.com')`);
		const find = async (searchType, text, extra) => emailService.allList(c, { type: 'all', summary: 1, searchType, text, ...extra });
		expect(await find('recipientAddress', 'first@')).toMatchObject({ total: 1, list: [{ emailId: 17 }] });
		expect(await find('any', 'LAST@', { 'q.account': 'admin@', 'q.subject': 'sent' })).toMatchObject({ total: 1, list: [{ emailId: 17 }] });
		expect(await find('recipientAddress', 'legacy@test.com', { textMatch: 'eq' })).toMatchObject({ total: 1, list: [{ emailId: 18 }] });
		expect(await find('recipientAddress', 'last@test.com', { textMatch: 'eq' })).toMatchObject({ total: 1, list: [{ emailId: 17 }] });
		for (const value of ['address', 'Display', 'body-only']) expect((await find('any', value)).total).toBe(0);
		expect(await find('content', 'body-only')).toMatchObject({ total: 1, list: [{ emailId: 17 }] });
	});

	it('distinguishes exact senders from suffix and prefix lookalikes, including literal underscores', async () => {
		db.exec(`CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT);
			UPDATE email SET send_email = 'a_b@test.com' WHERE email_id = 1;
			UPDATE email SET send_email = 'a_b@test.com.tw' WHERE email_id = 2;
			UPDATE email SET send_email = 'xa_b@test.com' WHERE email_id = 3;
			UPDATE email SET send_email = 'axb@test.com' WHERE email_id = 4`);
		const search = async textMatch => {
			const page = await emailService.allList(c, { summary: 1, textMatch, searchType: 'senderAddress', text: 'A_B@test.com' });
			return page.list.map(row => row.emailId);
		};
		expect(await search()).toEqual([3, 2, 1]);
		expect(await search('left')).toEqual([2, 1]);
		expect(await search('eq')).toEqual([1]);
	});

	it('bounds the D1 payload of a full admin page with large HTML templates and preserves the original detail', async () => {
		db.exec("CREATE TABLE user(user_id INTEGER PRIMARY KEY,email TEXT); INSERT INTO user VALUES (1,'admin@example.test')");
		const html = `<html><head><style>${'.message{color:blue}'.repeat(1900)}</style></head>
			<body><a title="Example" data-href="https://wrong.test/verify" href="https://example.test/verify?a=1&amp;b=2">
			<strong>Verify email</strong></a>${'<p>Announcement</p>'.repeat(500)}</body></html>`;
		const insert = db.prepare('INSERT INTO email(user_id,account_id,subject,text,content) VALUES(1,1,?,?,?)');
		for (let i = 0; i < 50; i++) {
			insert.run('Verify email', i % 2 ? 'Verify email here: https://example.test/verify?a=1&b=2' : null, html);
		}
		const prepare = c.env.db.prepare;
		let readChars = 0;
		c.env.db.prepare = sql => ({
			bind(...args) {
				const stmt = prepare(sql).bind(...args);
				return { ...stmt, async raw() {
					const rows = await stmt.raw();
					readChars += JSON.stringify(rows).length;
					return rows;
				} };
			}
		});
		const page = await emailService.allList(c, { size: '50', summary: '1', type: 'all', emailId: '0', timeSort: '0' });
		expect(page.list).toHaveLength(50);
		expect(readChars).toBeLessThan(100_000);
		for (const row of page.list) {
			expect(row.actionLink?.url).toBe('https://example.test/verify?a=1&b=2');
			expect(row.listText).toContain('Verify email');
			expect(row).not.toHaveProperty('content');
			expect(row).not.toHaveProperty('text');
		}
		const detail = await emailService.allList(c, { type: 'all', detailId: page.list[0].emailId, full: 1, skipMeta: 1 });
		expect(detail.list[0].content).toBe(html);
	});

	it('keeps complete login links in inbox, live, starred and admin summaries across large and multipart templates', async () => {
		db.exec("CREATE TABLE user(user_id INTEGER PRIMARY KEY,email TEXT); INSERT INTO user VALUES (1,'admin@example.test')");
		const subject = 'Your secure link to Example is here';
		const layout = '<table>' + '<tr><td>&nbsp;</td></tr>'.repeat(300) + '</table>';
		const templates = [
			{ prefix: layout },
			{ prefix: layout, code: '135792' },
			{ text: 'Visit https://example.test/ for more information.' },
			{ prefix: '<a href="https://example.test/">Logo</a>'.repeat(3) },
			{ label: `<span style="${'padding:0;'.repeat(40)}">Sign in</span>` },
			{ code: '246801' },
		];
		const insert = db.prepare('INSERT INTO email(user_id,account_id,subject,text,content,code) VALUES(1,1,?,?,?,?)');
		const expected = new Map();
		for (const [index, { prefix = '', label = 'Sign in', text = '', code = '' }] of templates.entries()) {
			const url = `https://example.test/magic-link?next=%2Fhome&lang=en#test-only-fragment-${index}%2B%3D`;
			const html = `<html><body>${prefix}<a href="${url.replace('&', '&amp;')}">${label}</a></body></html>`;
			const { lastInsertRowid: emailId } = insert.run(subject, text, html, code);
			db.prepare('INSERT INTO star(user_id,email_id) VALUES(1,?)').run(emailId);
			expected.set(emailId, { summaryOnly: true, code, actionLink: { kind: 'login', hostname: 'example.test', url } });
		}
		const page = { accountId: 1, allReceive: 0, summary: 1, size: templates.length, skipMeta: 1 };
		const live = { ...page, emailId: 17, forward: 1 };
		const prepare = vi.spyOn(c.env.db, 'prepare');
		const latest = await emailService.latest(c, live, 1);
		// One summary query and at most one batched fallback, even with multiple oversized templates.
		expect(prepare.mock.calls.length).toBeLessThanOrEqual(2);
		for (const rows of [
			latest,
			(await emailService.list(c, page, 1)).list,
			(await starService.list(c, page, 1)).list,
			(await emailService.allList(c, { ...page, type: 'all' })).list,
			await emailService.allEmailLatest(c, live),
		]) {
			expect(rows).toHaveLength(templates.length);
			for (const row of rows) {
				expect(row).toMatchObject(expected.get(row.emailId));
				expect(row).not.toHaveProperty('content');
				expect(row).not.toHaveProperty('text');
			}
		}
	});

	it('never offers a clipped link or a URL hidden in a non-href attribute', async () => {
		const long = 'https://example.test/verify?token=' + 'a'.repeat(4500);
		const insert = db.prepare("INSERT INTO email(user_id,account_id,subject,text,content) VALUES(1,1,'Verify email',?,?)");
		insert.run(`Verify email here: ${long}`, '');
		insert.run('', `<a href="${long}">Verify email</a>`);
		insert.run('', `<a title='demo href="https://wrong.test/verify"' href="mailto:help@example.test">Verify email</a>`);
		insert.run('', `<!-- <a href="https://wrong.test/verify">Verify email</a> -->`);
		const page = await emailService.list(c, { accountId: 1, size: 4, summary: 1 }, 1);
		expect(page.list).toHaveLength(4);
		expect(page.list.every(row => row.actionLink === null)).toBe(true);
	});

	it('keeps the list usable when the optional link lookup fails', async () => {
		const html = '<body>' + ' '.repeat(4000) + '<a href="https://example.test/verify">Verify email</a></body>';
		db.prepare("UPDATE email SET subject = 'Verify email', content = ? WHERE email_id = 10").run(html);
		const prepare = c.env.db.prepare;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		c.env.db.prepare = sql => {
			if (/email_id" in \(/i.test(sql)) throw Error('lookup unavailable');
			return prepare(sql);
		};
		try {
			const rows = await emailService.latest(c, { accountId: 1, allReceive: 0, emailId: 9, summary: 1 }, 1);
			expect(warn).toHaveBeenCalledOnce();
			expect(rows).toMatchObject([{ emailId: 10, summaryOnly: true, actionLink: null }]);
			expect(rows[0]).not.toHaveProperty('content');
		} finally {
			warn.mockRestore();
		}
	});

	it('pulls 20 messages in one page; isolates a failure before ACK, retains its parts and requeues exactly once', async () => {
		const child = new DatabaseSync(':memory:');
		try {
			const env = { db: createFakeD1(child), domain: 'example.test', api_token: 'k'.repeat(32) };
			const request = (path, body) => subWorker.fetch(new Request('https://child.test/api/' + path, {
				headers: { authorization: `Bearer ${env.api_token}` },
				method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined
			}), env);
			for (let i = 1; i <= 20; i++) {
				await subWorker.email({ raw: `Subject: #${i}\r\n\r\nMail ${i}`, to: 'box@example.test' }, env, {});
			}
			const { instanceId } = await (await request('info')).json();
			const pull = (after = 0) => request(`pull?after=${after}&instanceId=${instanceId}`).then(res => res.json());
			const page = await pull();
			expect(page.items).toHaveLength(20);
			expect(page.servedThrough).toBe(20);
			const original = page.items[0].raw;
			await subWorkerStore.ensure(c);
			db.prepare(`INSERT INTO sub_worker(id,url,domains,api_token,created_at) VALUES(1,'https://child.test','["example.test"]',?,1)`).run(env.api_token);
			c.get = () => ({ receive: 0 });
			vi.stubGlobal('fetch', (url, init) => subWorker.fetch(new Request(url, init), env));
			vi.spyOn(subWorkerService, 'importItem').mockImplementation(async (_c, _row, _domains, item) => {
				if (item.id === 1) throw new Error('bad mail');
				return 'rejected';
			});
			const stats = await subWorkerService.syncWorker(c, 1);
			expect(stats).toMatchObject({ isolated: 1, skipped: 1, rejected: 19 });
			expect((await subWorkerStore.get(c, 1)).cursor).toBe(20);
			child.exec('UPDATE sub_mail SET created_at=0');
			await subWorker.scheduled({}, env);
			expect((await pull()).isolated).toBe(1);
			await request('v2/retry', { instanceId, cursor: 20 });
			await request('v2/retry', { instanceId, cursor: 20 });
			const recovered = await pull(20);
			expect(recovered).toMatchObject({ isolated: 0, items: [{ id: 21, raw: original }] });
			expect(recovered.items).toHaveLength(1);
		} finally {
			child.close();
		}
	});
	it('keeps the legacy array and restores a mailbox outside the first page only for its owner', async () => {
		db.exec("INSERT INTO account (account_id, email, user_id) VALUES (4, 'private@example.com', 2)");
		expect((await accountService.list(c, { size: 30 }, 1)).map(a => a.accountId)).toEqual([1, 2]);
		const page = await accountService.list(c, { paged: 1, size: 1, focus: 2 }, 1);
		expect(page).toMatchObject({ more: true, counts: { all: 2, temp: 0 }, selected: { accountId: 2 } });
		expect((await accountService.list(c, { paged: 1, size: 1, focus: 4 }, 1)).selected).toBeFalsy();
		const next = await accountService.list(c, { paged: 1, size: 1, accountId: 1, lastSort: 0 }, 1);
		expect(next).toMatchObject({ more: false, list: [{ accountId: 2 }] });
	});

	it('omits bodies and attachment keys in summaries, retaining links, stars and attachment counts', async () => {
		const html = '<a href="https://test.com/verify?id=123">Verify email</a>';
		db.prepare('UPDATE email SET content = ? WHERE email_id = 10').run(html);
		db.exec(`INSERT INTO attachments(user_id, email_id, account_id, key) VALUES (1, 10, 1, 'key');
			INSERT INTO star(user_id, email_id) VALUES (1, 10)`);
		const page = await emailService.list(c, { accountId: 1, size: 1, summary: 1 }, 1);
		const starred = await starService.list(c, { size: 10, summary: 1 }, 1);
		for (const row of [page.list[0], starred.list[0]]) {
			expect(row).toMatchObject({ isStar: 1, accountId: 1, attCount: 1, listText: 'Verify email', actionLink: { kind: 'verify' } });
			expect(row).not.toHaveProperty('content');
			expect(row).not.toHaveProperty('text');
			expect(row).not.toHaveProperty('attList');
		}
		expect(page.latestEmail.emailId).toBe(10);
		expect(await emailService.detail(c, 10, 1)).toMatchObject({ content: html, attList: [{ key: 'key' }] });
		await expect(emailService.detail(c, 10, 2)).rejects.toThrow();
		await expect(emailService.detail(c, 15, 1)).rejects.toThrow();
		await expect(emailService.detail(c, 16, 1)).rejects.toThrow();
	});

	it('drains more than 50 new emails in order without skipping any; legacy latest remains descending', async () => {
		for (let i = 0; i < 65; i++) db.exec('INSERT INTO email(user_id, account_id) VALUES (1,1)');
		const params = { accountId: 1, allReceive: 0, emailId: 17 };
		expect((await emailService.latest(c, params, 1))[0].emailId).toBe(82);
		const first = await emailService.latest(c, { ...params, forward: 1, summary: 1 }, 1);
		const second = await emailService.latest(c, { ...params, forward: 1, summary: 1, emailId: first.at(-1).emailId }, 1);
		expect([...first, ...second].map(m => m.emailId)).toEqual(Array.from({ length: 65 }, (_, i) => 18 + i));
	});

	it('recovers interrupted deliveries without resurrecting deletions or touching recent writes', async () => {
		db.exec(`UPDATE email SET is_del = 1, status = 6 WHERE email_id IN (1,2);
			UPDATE email SET create_time = datetime('now', '-1 hour') WHERE email_id = 1`);
		await recoverReceived(c);
		expect(db.prepare('SELECT status, is_del FROM email WHERE email_id IN (1,2,15) ORDER BY email_id').all())
			.toEqual([{ status: 0, is_del: 0 }, { status: 6, is_del: 1 }, { status: 0, is_del: 1 }]);
	});

	it('commits attachments, message and sub-worker progress once and rolls back a bad batch', async () => {
		await subWorkerStore.ensure(c);
		db.prepare("INSERT INTO sub_worker (id, url, api_token, instance_id, last_sync_at, lock_until, created_at) VALUES (1, 'example', 'test', 'queue', 10, ?, 1)").run(Date.now() + 60000);
		const params = { accountId: 1, userId: 1, content: 'body' };
		const source = { id: 1, cursor: 7, owner: 10, instanceId: 'queue' };
		vi.spyOn(attService, 'uploadReceived').mockResolvedValue(new Set());
		await expect(saveReceived(c.env, params, [{ key: null }], source)).rejects.toThrow();
		expect((await subWorkerStore.get(c, 1)).cursor).toBe(0);
		const saved = await saveReceived(c.env, params, Array.from({ length: 7 }, (_, i) => ({ key: `file-${i}` })), source);
		expect((await emailService.detail(c, saved.emailId, 1)).attList).toHaveLength(7);
		await expect(saveReceived(c.env, params, [], source)).rejects.toThrow();
		await expect(saveReceived(c.env, params, [], { ...source, owner: 9, cursor: 8 })).rejects.toThrow();
		await expect(saveReceived(c.env, params, [], { ...source, instanceId: 'old', cursor: 8 })).rejects.toThrow();
		expect(await subWorkerStore.get(c, 1)).toMatchObject({ cursor: 7, syncedTotal: 1 });
		expect(db.prepare("SELECT COUNT(*) AS n FROM email WHERE content = 'body'").get().n).toBe(1);
	});

	it('keeps good attachments on direct delivery but leaves the source copy pending on sync failure', async () => {
		const attachments = [{ key: 'ok' }, { key: 'missing' }];
		const params = { accountId: 1, userId: 1, content: 'partial' };
		vi.spyOn(attService, 'uploadReceived').mockResolvedValue(new Set(['missing']));
		await expect(saveReceived(c.env, params, attachments, { id: 1, owner: 1, cursor: 1 })).rejects.toThrow('Attachment');
		const saved = await saveReceived(c.env, params, attachments);
		expect(await emailService.detail(c, saved.emailId, 1)).toMatchObject({
			message: 'attachment_upload_failed', content: 'partial', attList: [{ key: 'ok' }]
		});
		expect(db.prepare("SELECT COUNT(*) AS n FROM email WHERE content = 'partial'").get().n).toBe(1);
	});
});

describe('emailService.list unread total & unread filter', () => {
	it('returns full unreadTotal across all pages for unified inbox even when page 1 only has part of them', async () => {
		const page1 = await emailService.list(
			c,
			{ accountId: 1, allReceive: 1, emailId: 0, size: 5, type: 0, full: 1 },
			1
		);
		// 最新 5 封：14(已读), 13(未读), 12(未读), 11(未读), 10(已读) -> 当页仅 3 封未读
		expect(page1.list.map((m) => m.emailId)).toEqual([14, 13, 12, 11, 10]);
		expect(page1.list.filter((m) => m.unread === 0)).toHaveLength(3);
		// 全量统计：有效收件 14 封，其中全部未读 6 + 3 = 9 封（不含已删邮件/已删账号/已发送）
		expect(page1.total).toBe(14);
		expect(page1.unreadTotal).toBe(9);

		// 翻页 skipMeta=1 不再重复统计
		const page2 = await emailService.list(
			c,
			{ accountId: 1, allReceive: 1, emailId: 10, size: 5, type: 0, full: 1, skipMeta: 1 },
			1
		);
		expect(page2.list.map((m) => m.emailId)).toEqual([9, 8, 7, 6, 5]);
		expect(page2.total).toBeNull();
		expect(page2.unreadTotal).toBeNull();
	});

	it('returns full unreadTotal for a single account even when page 1 has zero unread emails', async () => {
		// 账号 1 最新 4 封（10, 9, 8, 7）全已读，未读的 6 封在更早的页里
		const page1 = await emailService.list(
			c,
			{ accountId: 1, allReceive: 0, emailId: 0, size: 4, type: 0, full: 1 },
			1
		);
		expect(page1.list.map((m) => m.emailId)).toEqual([10, 9, 8, 7]);
		expect(page1.list.filter((m) => m.unread === 0)).toHaveLength(0);
		expect(page1.total).toBe(10);
		expect(page1.unreadTotal).toBe(6);
	});

	it('filters unread=0 directly on the server with pagination while keeping scope total and unreadTotal', async () => {
		const unreadPage1 = await emailService.list(
			c,
			{ accountId: 1, allReceive: 0, emailId: 0, size: 4, type: 0, full: 1, unread: 0 },
			1
		);
		// 虽然最新 4 封都是已读，unread=0 仍直接返回最新的 4 封未读邮件
		expect(unreadPage1.list.map((m) => m.emailId)).toEqual([6, 5, 4, 3]);
		expect(unreadPage1.total).toBe(10);
		expect(unreadPage1.unreadTotal).toBe(6);

		const unreadPage2 = await emailService.list(
			c,
			{ accountId: 1, allReceive: 0, emailId: 3, size: 4, type: 0, full: 1, unread: 0, skipMeta: 1 },
			1
		);
		expect(unreadPage2.list.map((m) => m.emailId)).toEqual([2, 1]);
		expect(unreadPage2.unreadTotal).toBeNull();
	});

	it('returns unreadTotal = 0 for sent emails', async () => {
		const sent = await emailService.list(
			c,
			{ accountId: 1, allReceive: 0, emailId: 0, size: 10, type: 1, full: 1 },
			1
		);
		expect(sent.total).toBe(1);
		expect(sent.unreadTotal).toBe(0);
	});

	it('uses the unread partial indexes for unread count and unread listing queries', () => {
		const unifiedPlan = db
			.prepare(
				`EXPLAIN QUERY PLAN SELECT count(*) FROM email INNER JOIN account ON account.account_id = email.account_id
				 WHERE email.user_id = 1 AND email.type = 0 AND email.is_del = 0 AND account.is_del = 0 AND email.unread = 0`
			)
			.all()
			.map((r) => r.detail)
			.join('\n');
		expect(unifiedPlan).toContain('idx_email_unread_user');

		const accountPlan = db
			.prepare(
				`EXPLAIN QUERY PLAN SELECT email.email_id FROM email INNER JOIN account ON account.account_id = email.account_id
				 WHERE email.user_id = 1 AND email.account_id = 1 AND email.type = 0 AND email.is_del = 0 AND account.is_del = 0 AND email.unread = 0
				 ORDER BY email.email_id DESC LIMIT 30`
			)
			.all()
			.map((r) => r.detail)
			.join('\n');
		expect(accountPlan).toContain('idx_email_unread_account');
	});
});

describe('admin bulk cleanup', () => {
	beforeEach(() => {
		c.env.jwt_secret = crypto.randomUUID();
		c.get = () => ({ userId: 1 });
	});

	it.each([
		['eq', 1], ['left', 2], ['include', 3]
	])('matches literal wildcards in %s mode, with AND filters and exclusive end time', async (type, count) => {
		db.exec(`UPDATE email SET subject='Match_50%!', create_time='2026-12-12 00:00:00';
			UPDATE email SET subject='MatchX50%! ' WHERE email_id=2;
			UPDATE email SET subject='Match_500!' WHERE email_id=3;
			UPDATE email SET subject='Match_50%! suffix' WHERE email_id=4;
			UPDATE email SET subject='Pre Match_50%!' WHERE email_id=5;
			UPDATE email SET create_time='2026-12-13 00:00:00' WHERE email_id=6;
			UPDATE email SET create_time='2026-12-11 23:59:59' WHERE email_id=7;
			UPDATE email SET send_email='different@test.com' WHERE email_id=8;
			UPDATE email SET name='different' WHERE email_id=9;
			UPDATE email SET to_email='different@test.com' WHERE email_id=10;
			UPDATE email SET status=6 WHERE email_id=11;
			UPDATE email SET subject='Other' WHERE email_id>11;`);
		const filters = { type, sendName: 'Sender', subject: 'Match_50%!', sendEmail: 'sender@ext.com', toEmail: 'a@test.com',
			startTime: '2026-12-12 00:00:00', endTime: '2026-12-13 00:00:00' };
		const page = await emailService.previewBatchDelete(c, filters);
		expect(page.count).toBe(count);
		expect(await emailService.batchDelete(c, { ...filters, ...page })).toEqual({ deleted: count, next: null });
		const removed = db.prepare('SELECT email_id FROM email ORDER BY email_id').all().map(row => row.email_id);
		expect(removed).toEqual(Array.from({ length: 17 }, (_, i) => i + 1).filter(id => ![1, 4, 5].slice(0, count).includes(id)));
	});

	it('rejects invalid or one-sided dates, unknown filters, missing modes and empty criteria', async () => {
		const startTime = '2026-01-01 00:00:00';
		const endTime = '2026-01-02 00:00:00';
		for (const invalid of [
			{ startTime }, { endTime }, { startTime, endTime: startTime }, { startTime: endTime, endTime: startTime },
			{ startTime, endTime: '2026-02-30 00:00:00' }, { startTime, endTime: '2026-01-02' },
			{ startTime, endTime: '2026-01-01 24:00:00' }, { type: 'all' }, { type: undefined },
			{ typo: 'unexpected' }, { subject: '  ' }, { subject: 'x\0y' }, { sendName: 7 }
		]) {
			const params = { type: 'eq', subject: 'acc1-1', ...invalid };
			await expect(emailService.previewBatchDelete(c, params)).rejects.toMatchObject({ code: 400 });
			await expect(emailService.batchDelete(c, params)).rejects.toMatchObject({ code: 400 });
		}
		expect(await emailService.previewBatchDelete(c, { type: 'eq', subject: 'none' })).toMatchObject({ count: 0 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM email').get().n).toBe(17);
	});

	it('binds cleanup to the operator, filters, upper ID, count and preview lifetime', async () => {
		const filters = { type: 'left', subject: 'acc1-', toEmail: 'a@test.com' };
		const page = await emailService.previewBatchDelete(c, filters);
		const params = { ...filters, ...page };
		for (const invalid of [filters, { ...params, toEmail: '' }, { ...params, type: 'include' },
			{ ...params, maxEmailId: 9999 }, { ...params, count: 1000 }, { ...params, preview: '' }]) {
			await expect(emailService.batchDelete(c, invalid)).rejects.toMatchObject({ code: 409 });
		}
		await expect(emailService.batchDelete({ ...c, get: () => ({ userId: 2 }) }, params)).rejects.toMatchObject({ code: 409 });
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601000);
		await expect(emailService.batchDelete(c, params)).rejects.toMatchObject({ code: 409 });
		expect(db.prepare('SELECT COUNT(*) AS n FROM email').get().n).toBe(17);
	});

	it('keeps messages received after preview or between batches, preserving shared attachments and unrelated stars', async () => {
		const insert = db.prepare("INSERT INTO email(user_id,account_id,subject) VALUES (1,1,'Match_A')");
		for (let i = 0; i < 205; i++) insert.run();
		db.exec(`UPDATE email SET subject='MatchXA' WHERE email_id=1;
			INSERT INTO attachments(user_id,email_id,account_id,key) VALUES
				(1,1,1,'shared'), (1,18,1,'shared'), (1,19,1,'unique'), (1,19,1,'unique');
			INSERT INTO star(user_id,email_id) VALUES (1,1),(1,18)`);
		const drop = vi.spyOn(attService, 'batchDelete').mockResolvedValue();
		const filters = { type: 'eq', subject: 'Match_A' };
		let page = await emailService.previewBatchDelete(c, filters);
		expect(page).toMatchObject({ count: 205, maxEmailId: 222 });
		const batches = [];
		while (page) {
			insert.run();
			const result = await emailService.batchDelete(c, { ...filters, ...page });
			batches.push(result.deleted);
			page = result.next;
		}
		expect(batches).toEqual([95, 95, 15]);
		expect(db.prepare('SELECT COUNT(*) AS n FROM email').get().n).toBe(20);
		expect(db.prepare("SELECT MIN(email_id) AS id FROM email WHERE subject='Match_A'").get().id).toBe(223);
		expect(db.prepare('SELECT email_id FROM star').all()).toEqual([{ email_id: 1 }]);
		expect(db.prepare('SELECT email_id FROM attachments').all()).toEqual([{ email_id: 1 }]);
		expect(drop).toHaveBeenCalledTimes(1);
		expect(drop).toHaveBeenCalledWith(c, ['unique']);
	});

	it('rolls back stars and attachment references if a batch cannot delete the email', async () => {
		db.exec(`INSERT INTO star(user_id,email_id) VALUES(1,1);
			INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(1,1,1,'retained');
			CREATE TRIGGER fail_cleanup BEFORE DELETE ON email BEGIN SELECT RAISE(ABORT, 'blocked'); END;`);
		const filters = { type: 'eq', subject: 'acc1-1' };
		const page = await emailService.previewBatchDelete(c, filters);
		await expect(emailService.batchDelete(c, { ...filters, ...page })).rejects.toThrow('blocked');
		expect(db.prepare('SELECT email_id FROM star').get().email_id).toBe(1);
		expect(db.prepare('SELECT key FROM attachments').get().key).toBe('retained');
	});

	it('requires all-email:delete for both API calls and rejects duplicate query fields', async () => {
		db.exec(`CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT, active_time TEXT, status INTEGER DEFAULT 0, is_del INTEGER DEFAULT 0);
			INSERT INTO user(user_id,email) VALUES (1,'operator@test.com')`);
		await import('../src/security/security');
		await import('../src/api/all-email-api');
		const { default: app } = await import('../src/hono/hono');
		const { default: permService } = await import('../src/service/perm-service');
		const { default: jwtUtils } = await import('../src/utils/jwt-utils');
		const { default: constant } = await import('../src/const/constant');
		const token = crypto.randomUUID();
		const auth = await jwtUtils.generateToken(c, { token, userId: 1, gen: constant.AUTH_GEN });
		c.env.kv = { get: async () => ({ user: { userId: 1, email: 'operator@test.com' }, tokens: [token], refreshTime: new Date().toISOString() }) };
		const perm = vi.spyOn(permService, 'userPermKeys').mockResolvedValue(['all-email:query']);
		const req = async (method, query = '') => (await app.request(
			'/allEmail/batchDelete' + (method === 'GET' ? '/preview' : '') + '?type=eq&subject=acc1-1' + query,
			{ method, headers: { Authorization: auth } }, c.env)).json();
		expect((await req('GET')).code).toBe(403);
		expect((await req('DELETE')).code).toBe(403);
		perm.mockResolvedValue(['all-email:delete']);
		expect((await req('GET', '&subject=ignored')).code).toBe(400);
		expect((await req('DELETE')).code).toBe(409);
		const { data } = await req('GET');
		expect(data.count).toBe(1);
		expect(await req('DELETE', '&' + new URLSearchParams(data))).toMatchObject({ code: 200, data: { deleted: 1 } });
	});
});

describe('主站换库与同步进度保护', () => {
	const token = 'q'.repeat(32);
	const url = 'https://node.test';
	const children = [];
	let active, calls;

	async function queue() {
		const sql = new DatabaseSync(':memory:');
		children.push(sql);
		const env = { db: createFakeD1(sql), domain: 'example.test', api_token: token };
		const request = (path, init) => subWorker.fetch(new Request(path, init), env);
		const { instanceId } = await (await request(url + '/api/info', {
			headers: { authorization: 'Bearer ' + token }
		})).json();
		return {
			sql, request, instanceId, env,
			count: () => sql.prepare('SELECT count(*) AS n FROM sub_mail').get().n,
			fill(n) {
				const insert = sql.prepare("INSERT INTO sub_mail(recipient, sender, created_at) VALUES ('box@example.test','',1)");
				for (let i = 0; i < n; i++) insert.run();
			}
		};
	}

	async function register(cursor = 0, instanceId = active.instanceId) {
		await subWorkerStore.add(c, { name: 'child', url, apiToken: token, domains: ['example.test'], instanceId });
		await subWorkerStore.update(c, 1, { cursor });
	}

	beforeEach(async () => {
		active = await queue();
		c.get = () => ({ receive: 0 });
		vi.spyOn(settingService, 'refresh').mockResolvedValue();
		// 只替换 MIME 解析和投递规则，实际执行两端 SQL、拉取、游标写入和确认。
		vi.spyOn(subWorkerService, 'importItem').mockImplementation(async (ctx, row, domains, item, setting, execution, owner) => {
			await saveReceived(ctx.env, { userId: 1, accountId: 1, subject: 'remote-' + item.id }, [],
				{ id: row.id, instanceId: row.instanceId, cursor: item.id, owner });
			return 'imported';
		});
		calls = vi.fn((path, init) => active.request(path, init));
		vi.stubGlobal('fetch', calls);
	});
	afterEach(() => { while (children.length) children.pop().close(); });

	it('原进度 100，换到有 101 封邮件的新库时暂停，确认后从第一封开始，完整入库再确认', async () => {
		await register(100);
		const oldId = active.instanceId;
		active = await queue();
		active.fill(101);
		await expect(subWorkerService.syncNow(c, 1)).rejects.toMatchObject({ syncIssue: 'instance_changed' });
		expect(active.count()).toBe(101);
		expect(subWorkerService.importItem).not.toHaveBeenCalled();
		expect((await subWorkerService.list(c))[0]).toMatchObject({ syncIssue: 'instance_changed', cursor: 100, instanceId: oldId });
		const preview = await subWorkerService.previewRebind(c, 1);
		expect(preview).toMatchObject({ instanceId: active.instanceId, previousInstanceId: oldId, pending: 101 });
		await subWorkerService.rebind(c, { ...preview, id: 1 });
		expect(active.count()).toBe(101);
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 101, pending: 0 });
		expect(active.count()).toBe(0);
		expect(db.prepare("SELECT count(DISTINCT subject) AS n FROM email WHERE subject LIKE 'remote-%'").get().n).toBe(101);
		expect(await subWorkerStore.get(c, 1)).toMatchObject({ cursor: 101, syncedTotal: 101, lastError: '' });
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 0 });
	});

	it('旧库自动补列。已确认清空的队列沿用进度，旧进度覆盖待拉取邮件时必须核对', async () => {
		await register(2, '');
		db.exec('ALTER TABLE sub_worker DROP COLUMN instance_id');
		c.env.db = createFakeD1(db);
		active.fill(3);
		await expect(subWorkerService.syncNow(c, 1)).rejects.toMatchObject({ syncIssue: 'cursor_rollback' });
		expect(active.count()).toBe(3);
		expect(await subWorkerStore.get(c, 1)).toMatchObject({ instanceId: '', cursor: 2 });
		// 模拟正常升级时旧库的前两封已经确认删除。
		active.sql.exec('DELETE FROM sub_mail WHERE id <= 2');
		await subWorkerStore.update(c, 1, { lastError: '' });
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 1 });
		expect(await subWorkerStore.get(c, 1)).toMatchObject({ instanceId: active.instanceId, cursor: 3 });
	});

	it('同一实例的备份恢复后，即使 ID 重新追平也不能跳过低序号新信', async () => {
		await register(8);
		active.fill(2);
		await expect(subWorkerService.syncNow(c, 1)).rejects.toMatchObject({ syncIssue: 'cursor_rollback' });
		calls.mockRejectedValueOnce(new Error('disconnected'));
		await expect(subWorkerService.syncNow(c, 1)).rejects.toThrow();
		expect((await subWorkerService.list(c))[0].syncIssue).toBe('cursor_rollback');
		active.fill(7);
		await expect(subWorkerService.syncNow(c, 1, true)).rejects.toMatchObject({ syncIssue: 'cursor_rollback' });
		expect(active.count()).toBe(9);
		const preview = await subWorkerService.previewRebind(c, 1);
		await subWorkerService.rebind(c, { ...preview, id: 1 });
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 9 });
	});

	it('编辑地址不能清空进度或自动接受新库，过期预览和锁内确认均失败', async () => {
		await register(7);
		const original = active.instanceId;
		active = await queue();
		const row = await subWorkerService.update(c, { id: 1, url: 'https://other.test' });
		expect(row).toMatchObject({ instanceId: original, cursor: 7, syncIssue: 'instance_changed' });
		const preview = { ...await subWorkerService.previewRebind(c, 1), id: 1 };
		active.env.domain = 'changed.example';
		await expect(subWorkerService.rebind(c, preview)).rejects.toMatchObject({ code: 409 });
		active.env.domain = 'example.test';
		const owner = await subWorkerStore.tryLock(c, 1, 60000);
		await expect(subWorkerService.rebind(c, preview)).rejects.toMatchObject({ code: 409 });
		await subWorkerStore.unlock(c, 1, owner);
		active = await queue();
		await expect(subWorkerService.rebind(c, preview)).rejects.toMatchObject({ code: 409 });
		expect(await subWorkerStore.get(c, 1)).toMatchObject({ instanceId: original, cursor: 7 });
	});

	it('换库后队列中其他域名的历史邮件保留在隔离区，不会被确认为已投递', async () => {
		await register();
		subWorkerService.importItem.mockRestore();
		await subWorker.email({ to: 'box@previous.test', raw: 'Subject: old\r\n\r\nMail' }, active.env, {});
		const result = await subWorkerService.syncNow(c, 1);
		expect(result).toMatchObject({ isolated: 1, skipped: 1, imported: 0 });
		expect(active.sql.prepare('SELECT id FROM sub_mail').get().id).toBe(-1);
		expect(active.sql.prepare('SELECT mail_id FROM sub_mail_part').get().mail_id).toBe(-1);
	});

	it('拉取后确认前发生换库，清理请求不会误删同号邮件', async () => {
		await register();
		const old = active;
		old.fill(1);
		const replacement = await queue();
		replacement.fill(1);
		calls.mockImplementation((path, init) => {
			if (path.endsWith('/api/v2/ack')) active = replacement;
			return active.request(path, init);
		});
		await expect(subWorkerService.syncNow(c, 1)).rejects.toMatchObject({ syncIssue: 'instance_changed' });
		expect(replacement.count()).toBe(1);
		expect(old.count()).toBe(1);
		active = old;
		calls.mockImplementation((path, init) => active.request(path, init));
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 0 });
		expect(old.count()).toBe(0);
		expect(subWorkerService.importItem).toHaveBeenCalledOnce();
	});

	it('旧版本不返回身份时主站不拉取、不重试、不确认，升级后自动恢复', async () => {
		await register(0, '');
		calls.mockResolvedValueOnce(Response.json({ service: 'k-mail-sub', ok: true, version: '1.1.0' }));
		await expect(subWorkerService.syncNow(c, 1, true)).rejects.toMatchObject({ syncIssue: 'upgrade_required' });
		expect(calls).toHaveBeenCalledOnce();
		expect(calls.mock.calls[0][0]).toBe(url + '/api/info');
		active.fill(1);
		expect(await subWorkerService.syncNow(c, 1)).toMatchObject({ imported: 1 });
	});
});
