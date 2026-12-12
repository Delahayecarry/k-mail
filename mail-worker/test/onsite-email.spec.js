import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import emailService from '../src/service/email-service';
import settingService from '../src/service/setting-service';
import orm from '../src/entity/orm';
import email from '../src/entity/email';
import { eq } from 'drizzle-orm';

function fakeD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...args) }),
		first: async () => db.prepare(sql).get(...args) || null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		raw: async () => db.prepare(sql).all(...args).map(row => Object.values(row)),
	});
	return { prepare, batch: statements => Promise.all(statements.map(s => s.run())) };
}

const ADMIN = 'admin@site.com';
let db, c;

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	db.exec(`
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT NOT NULL, type INTEGER NOT NULL DEFAULT 1, password TEXT NOT NULL DEFAULT '',
			salt TEXT NOT NULL DEFAULT '', status INTEGER NOT NULL DEFAULT 0, create_time TEXT, active_time TEXT, create_ip TEXT, active_ip TEXT,
			os TEXT, browser TEXT, device TEXT, sort TEXT DEFAULT 0, send_count TEXT DEFAULT 0, reg_key_id INTEGER NOT NULL DEFAULT 0, is_del INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE role (role_id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL DEFAULT '', description TEXT, ban_email TEXT NOT NULL DEFAULT '',
			ban_email_type INTEGER NOT NULL DEFAULT 0, avail_domain TEXT DEFAULT '', sort INTEGER, is_default INTEGER DEFAULT 0,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, user_id INTEGER, send_count INTEGER, send_type TEXT DEFAULT 'count', account_count INTEGER);
		CREATE TABLE account (account_id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', status INTEGER NOT NULL DEFAULT 0,
			latest_email_time TEXT, create_time TEXT, user_id INTEGER NOT NULL, all_receive INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
			is_del INTEGER NOT NULL DEFAULT 0, expire_time TEXT, is_temp INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE email (email_id INTEGER PRIMARY KEY AUTOINCREMENT, send_email TEXT, name TEXT, sender_email TEXT NOT NULL DEFAULT '',
			account_id INTEGER NOT NULL, user_id INTEGER NOT NULL, subject TEXT, code TEXT NOT NULL DEFAULT '', text TEXT, content TEXT,
			cc TEXT DEFAULT '[]', bcc TEXT DEFAULT '[]', recipient TEXT, to_email TEXT NOT NULL DEFAULT '', to_name TEXT NOT NULL DEFAULT '',
			in_reply_to TEXT DEFAULT '', relation TEXT DEFAULT '', message_id TEXT DEFAULT '', type INTEGER NOT NULL DEFAULT 0,
			status INTEGER NOT NULL DEFAULT 0, resend_email_id TEXT, message TEXT, unread INTEGER NOT NULL DEFAULT 0,
			create_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, is_del INTEGER NOT NULL DEFAULT 0);
		-- 普通用户角色只允许 site.com；管理员的用户行在数据库里也挂着这个角色
		INSERT INTO role (role_id, name, avail_domain) VALUES (1, '普通用户', 'site.com');
		INSERT INTO user (user_id, email, type) VALUES (1, '${ADMIN}', 1), (2, 'bob@site.com', 1);
		INSERT INTO account (account_id, email, user_id) VALUES
			(10, '${ADMIN}', 1), (11, 'extra@newdomain.com', 1), (20, 'bob@site.com', 2), (21, 'bob@newdomain.com', 2);
		-- 发件记录
		INSERT INTO email (email_id, send_email, name, account_id, user_id, subject, text, content, type, status)
			VALUES (100, '${ADMIN}', 'admin', 10, 1, 'Hi', 'hello', '<p>hello</p>', 1, 1);
	`);
	c = { env: { db: fakeD1(db), admin: ADMIN } };
	vi.spyOn(settingService, 'query').mockImplementation(async () => ({ noRecipient: 0 }));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	db.close();
});

describe('按发件域名选择 Sendflare', () => {
	const recipients = ['a@other.test', 'b@other.test'];
	const send = (options = {}) => emailService.send(c, {
		accountId: 10, receiveEmail: [recipients[0]], subject: 'Hello', text: 'World', content: '<p>World</p>',
		...options
	}, 1);
	const success = data => Response.json({ success: true, code: 0, data });
	const payload = (i = 0) => JSON.parse(fetch.mock.calls[i][1].body);
	const sentCount = () => db.prepare('SELECT count(*) AS n FROM email WHERE type = 1 AND email_id > 100').get().n;

	beforeEach(async () => {
		vi.stubGlobal('fetch', vi.fn());
		c.env.email = { send: vi.fn().mockResolvedValue({ messageId: 'cf-id' }) };
		c.env.kv = { get: vi.fn(), put: vi.fn() };
		settingService.query.mockResolvedValue({
			domainList: ['@site.com', '@newdomain.com'], send: 0,
			resendTokens: { 'site.com': 're_test', 'newdomain.com': 're_other' }
		});
		db.exec(`CREATE TABLE attachments (att_id INTEGER PRIMARY KEY, user_id INTEGER, email_id INTEGER,
			account_id INTEGER, key TEXT, filename TEXT, mime_type TEXT, size INTEGER, status TEXT DEFAULT 0,
			type INTEGER, disposition TEXT, related TEXT, content_id TEXT, encoding TEXT, create_time TEXT)`);
		await settingService.set(c, { sendflareTokens: { 'site.com': 'sf_test_key' } });
	});

	it('优先使用 Sendflare，按单封格式发送正文、抄密送和附件，入库为已提交', async () => {
		fetch.mockResolvedValueOnce(success({ emailId: 'sf-id' }));
		const [result] = await send({
			ccEmail: ['cc@other.test'], bccEmail: ['bcc@other.test'],
			attachments: [{ filename: 'a.txt', type: 'text/plain', content: 'bWFpbA==' }]
		});
		expect(fetch).toHaveBeenCalledWith('https://api.sendflare.com/v1/send', expect.objectContaining({
			method: 'POST', redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Bearer sf_test_key' })
		}));
		expect(payload()).toEqual({
			from: ADMIN, replyTo: [ADMIN], to: recipients[0], subject: 'Hello', body: '<p>World</p>', text: 'World',
			cc: ['cc@other.test'], bcc: ['bcc@other.test'],
			attachments: [{ filename: 'a.txt', contentType: 'text/plain', content: 'bWFpbA==', disposition: 'attachment' }]
		});
		expect(result).toMatchObject({ status: 1, resendEmailId: 'sendflare:sf-id', attList: [{ filename: 'a.txt' }] });
		expect(c.env.email.send).not.toHaveBeenCalled();
	});

	it('普通多收件人一次提交，保存一条记录和全部回执 ID', async () => {
		fetch.mockResolvedValueOnce(success(['id1', 'id2']));
		const [result] = await send({ receiveEmail: recipients, content: '' });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0][0]).toBe('https://api.sendflare.com/v1/batchSend');
		expect(payload()).toMatchObject({ to: recipients, body: 'World', replyTo: [ADMIN] });
		expect(result.resendEmailId).toBe('sendflare:id1,id2');
		expect(sentCount()).toBe(1);
	});

	it.each([
		[{ success: true, data: [{ emailId: 'one' }, { emilId: 'two' }] }, 'one,two'],
		[{ success: true, data: { emailIds: ['one', 'two'] } }, 'one,two'],
		[{ success: true, code: 0, data: { ids: ['batch-id'] } }, 'batch-id'],
		[{ success: true, code: 0, requestId: 'req-1', data: null }, 'request:req-1']
	])('兼容群发回执 %j，服务商确认受理时只写一条已发送记录', async (reply, receipt) => {
		fetch.mockResolvedValueOnce(Response.json(reply));
		const [result] = await send({ receiveEmail: recipients });
		expect(result).toMatchObject({ status: 1, resendEmailId: 'sendflare:' + receipt });
		expect(sentCount()).toBe(1);
		expect(fetch).toHaveBeenCalledOnce();
	});

	it('已受理的群发没有回执 ID 时保留本地标记，纯附件邮件也有正文占位', async () => {
		fetch.mockResolvedValueOnce(success([]));
		const [result] = await send({
			receiveEmail: recipients, content: '', text: '',
			attachments: [{ filename: 'a.txt', type: 'text/plain', content: 'YQ==' }]
		});
		expect(payload().body).toBe(' ');
		expect(result.resendEmailId).toMatch(/^sendflare:accepted:[a-f0-9-]{36}$/);
		expect(fetch).toHaveBeenCalledOnce();
	});

	it('回复使用当前发件地址且不发送线程头，本地保留关联和内嵌图片', async () => {
		db.exec("UPDATE email SET message_id='<original@site.com>' WHERE email_id=100");
		fetch.mockResolvedValueOnce(Response.json({ success: true, data: { emilId: 'sf-reply' } }));
		const [result] = await send({
			sendType: 'reply', emailId: 100, content: '<img src="data:image/png;base64,YWJj">'
		});
		const { body, header, replyTo, attachments } = payload();
		expect(header).toBeUndefined();
		expect(replyTo).toEqual([ADMIN]);
		expect(result.inReplyTo).toBe('<original@site.com>');
		expect(attachments[0]).toEqual({
			filename: expect.any(String), contentType: 'image/png', content: 'YWJj',
			contentId: expect.any(String), disposition: 'inline'
		});
		expect(body).toContain('cid:' + attachments[0].contentId);
		expect(result.resendEmailId).toBe('sendflare:sf-reply');
	});

	it('分开发送逐封提交，失败后仅返回未完成的收件人', async () => {
		fetch.mockResolvedValueOnce(success({ emailId: 'id1' }))
			.mockResolvedValueOnce(success({ emailId: 'id2' }))
			.mockResolvedValueOnce(Response.json({ success: false, code: 100031 }));
		const result = await send({ receiveEmail: [...recipients, 'third@other.test'], manyType: 'divide', ccEmail: ['cc@other.test'] });
		expect(payload(0).to).toBe(recipients[0]);
		expect(payload(1).to).toBe(recipients[1]);
		expect(payload(0)).not.toHaveProperty('cc');
		expect(result.failedRecipients).toEqual(['third@other.test']);
		expect(result.error).toMatch(/daily|今日/i);
		expect(result.error).toContain('HTTP 200, 100031');
		expect(sentCount()).toBe(2);
		expect(c.env.kv.put).toHaveBeenCalledTimes(1);
		expect(c.env.kv.put).toHaveBeenCalledWith(expect.stringMatching(/^send_day_count:/), '2', expect.any(Object));
	});

	it('只配 Sendflare 即可发送，删除设置后恢复原来的未配置提示', async () => {
		delete c.env.email;
		settingService.query.mockResolvedValue({ domainList: ['@site.com'], send: 0, resendTokens: {} });
		fetch.mockResolvedValueOnce(success({ emailId: 'id1' }));
		const [result] = await send();
		expect(result.resendEmailId).toBe('sendflare:id1');
		await settingService.set(c, { sendflareTokens: { 'site.com': '' } });
		await expect(send()).rejects.toThrow(/not configured|未配置/);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('拒绝、网络中断或单封缺少 ID 时不写成功记录，不泄露密钥，不跨渠道重试', async () => {
		const resend = vi.spyOn(emailService, 'sendByResend');
		fetch.mockResolvedValueOnce(Response.json({ success: false, code: 100030, message: 'sf_test_key' }))
			.mockResolvedValueOnce(new Response('sf_test_key', { status: 401 }))
			.mockRejectedValueOnce(new Error('timeout sf_test_key'))
			.mockResolvedValueOnce(success({}))
			.mockResolvedValueOnce(success({ emailId: 'bad,id' }));
		for (let i = 0; i < 5; i++) {
			await expect(send()).rejects.toMatchObject({
				name: 'BizError', code: 502, message: expect.not.stringContaining('sf_test_key')
			});
		}
		expect(fetch).toHaveBeenCalledTimes(5);
		expect(c.env.email.send).not.toHaveBeenCalled();
		expect(resend).not.toHaveBeenCalled();
		expect(sentCount()).toBe(0);
	});

	it('群发只有请求号、业务错误或 HTTP 失败均不视为已受理', async () => {
		fetch.mockResolvedValueOnce(Response.json({ code: 0, requestId: 'req' }))
			.mockResolvedValueOnce(Response.json({ success: false, requestId: 'req' }))
			.mockResolvedValueOnce(Response.json({ success: true, code: 100031, requestId: 'req' }))
			.mockResolvedValueOnce(Response.json({ success: true, code: 0, requestId: 'req' }, { status: 503 }));
		for (let i = 0; i < 4; i++) {
			await expect(send({ receiveEmail: recipients })).rejects.toMatchObject({ code: 502 });
		}
		expect(sentCount()).toBe(0);
		expect(fetch).toHaveBeenCalledTimes(4);
	});

	it('站内信继续本地投递，其他发件域名沿用 Cloudflare 和 Resend 的优先级', async () => {
		vi.spyOn(emailService, 'forwardOnSiteEmail').mockResolvedValue();
		await send({ receiveEmail: ['bob@SITE.COM'] });
		expect(inbox(20)).toHaveLength(1);
		const [cf] = await send({ accountId: 11 });
		expect(cf).toMatchObject({ status: 2, resendEmailId: 'cf-id' });
		expect(c.env.email.send).toHaveBeenCalledTimes(1);
		delete c.env.email;
		const resend = vi.spyOn(emailService, 'sendByResend').mockResolvedValue({ data: { id: 're-id' } });
		await send({ accountId: 11 });
		expect(resend).toHaveBeenCalledWith('re_other', expect.any(Object));
		expect(fetch).not.toHaveBeenCalled();
	});
});

// 与线上一致：发件记录是 drizzle 查出的驼峰字段对象
const sentRow = () => orm(c).select().from(email).where(eq(email.emailId, 100)).get();
const sent = () => db.prepare('SELECT * FROM email WHERE email_id = 100').get();
const inbox = (accountId) => db.prepare('SELECT * FROM email WHERE account_id = ? AND type = 0').all(accountId);

describe('站内邮件投递', () => {
	it('邮箱属于站点管理员时，不受其角色的可用域名限制', async () => {
		await emailService.HandleOnSiteEmail(c, ['extra@newdomain.com'], await sentRow(), []);
		expect(inbox(11)).toHaveLength(1);
		expect(sent()).toMatchObject({ status: 2, message: '' });
	});

	it('普通用户的邮箱不在角色可用域名内时照常拒收', async () => {
		await emailService.HandleOnSiteEmail(c, ['bob@newdomain.com'], await sentRow(), []);
		expect(inbox(21)).toHaveLength(0);
		const row = sent();
		expect(row.status).toBe(3);
		expect(JSON.parse(row.message).message).toContain('not authorized to use this domain');
	});

	it('普通用户在可用域名内的邮箱正常收信', async () => {
		await emailService.HandleOnSiteEmail(c, ['bob@site.com'], await sentRow(), []);
		expect(inbox(20)).toHaveLength(1);
		expect(sent().status).toBe(2);
	});
});
