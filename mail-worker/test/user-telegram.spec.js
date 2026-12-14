import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import userTelegramService from '../src/service/user-telegram-service';
import settingService from '../src/service/setting-service';
import permService from '../src/service/perm-service';
import { langOf, relativeTime } from '../src/template/telegram-bot';
import { openMedia } from '../src/security/mail-media';

function fakeD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...args) }),
		first: async () => db.prepare(sql).get(...args) || null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		exec: () => db.prepare(sql).run(...args),
	});
	return {
		prepare,
		batch: async statements => statements.forEach(s => s.exec()),
	};
}

function fakeKV() {
	const map = new Map();
	return {
		map,
		get: async (key, opts) => {
			const value = map.get(key);
			if (value == null) return null;
			return opts?.type === 'json' ? JSON.parse(value) : value;
		},
		put: async (key, value) => void map.set(key, value),
		delete: async key => void map.delete(key),
	};
}

const ADMIN = 'admin@site.com';
const ALICE_TOKEN = '777001:' + 'A'.repeat(35);
const BOB_TOKEN = '777002:' + 'B'.repeat(35);
const OWN_BOTS = {
	[ALICE_TOKEN]: { id: 777001, is_bot: true, username: 'alice_mail_bot', first_name: 'Alice Mail' },
	[BOB_TOKEN]: { id: 777002, is_bot: true, username: 'bob_mail_bot', first_name: 'Bob Mail' },
};
let db, c, setting, perms, fetchMock, telegramCalls, messageSeq, siteCanManage;

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	db.exec(`
		CREATE TABLE user (user_id INTEGER PRIMARY KEY, email TEXT NOT NULL, status INTEGER NOT NULL DEFAULT 0, is_del INTEGER NOT NULL DEFAULT 0);
		INSERT INTO user (user_id, email) VALUES (1, 'alice@site.com'), (2, '${ADMIN}');
		INSERT INTO user (user_id, email, status) VALUES (3, 'banned@site.com', 1);
		CREATE TABLE email (email_id INTEGER PRIMARY KEY, user_id INTEGER, account_id INTEGER DEFAULT 1, subject TEXT, name TEXT, send_email TEXT, code TEXT NOT NULL DEFAULT '',
			type INTEGER NOT NULL DEFAULT 0, status INTEGER NOT NULL DEFAULT 0, is_del INTEGER NOT NULL DEFAULT 0, create_time TEXT DEFAULT CURRENT_TIMESTAMP);
	`);
	c = {
		env: { db: fakeD1(db), kv: fakeKV(), admin: ADMIN, jwt_secret: 'jwt-secret-for-test' },
		req: { url: 'https://mail.example.com/telegram/webhook' },
	};
	setting = { tgBotToken: '123:abc', tgBotStatus: 1, tgChatId: '', customDomain: 'mail.example.com', title: 'K-Mail' };
	perms = { 1: ['my:telegram'], 3: ['my:telegram'] };
	vi.spyOn(settingService, 'query').mockImplementation(async () => setting);
	vi.spyOn(settingService, 'set').mockImplementation(async (_, params) => Object.assign(setting, params));
	vi.spyOn(permService, 'userPermKeys').mockImplementation(async (_, userId) => perms[userId] || []);
	telegramCalls = [];
	messageSeq = 100;
	siteCanManage = false;
	fetchMock = vi.fn(async (url, init) => {
		const method = url.split('/').pop();
		const body = init?.body ? JSON.parse(init.body) : {};
		const token = url.split('/bot')[1]?.split('/')[0];
		telegramCalls.push({ method, body, token });
		const own = OWN_BOTS[token];
		if (method === 'setMySettings' && body.can_manage_bots) siteCanManage = true;
		const managedToken = method === 'getManagedBotToken'
			&& Object.entries(OWN_BOTS).find(([, bot]) => bot.id === body.user_id)?.[0];
		const result = method === 'getMe'
			? own || (token === '123:abc' ? { id: 123, is_bot: true, username: 'kmail_bot', first_name: 'K-Mail', can_manage_bots: siteCanManage } : null)
			: method === 'sendMessage' ? { message_id: ++messageSeq }
				: method === 'getManagedBotToken' ? managedToken : true;
		if (method === 'getMe' && !result) return new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 });
		return new Response(JSON.stringify({ ok: true, result }));
	});
	vi.stubGlobal('fetch', fetchMock);
	return userTelegramService.ensure(c);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	db.close();
});

const secret = () => userTelegramService.webhookSecret(c, setting.tgBotToken);
const send = async (text, { chatId = 555, type = 'private', lang = 'zh-hans' } = {}) => userTelegramService.handleUpdate(c, await secret(), {
	message: { text, chat: { id: chatId, type }, from: { username: 'alice_tg', first_name: 'Alice', language_code: lang } },
});
const press = async (data, { chatId = 555, keyboard = [], lang = 'zh-hans' } = {}) => userTelegramService.handleUpdate(c, await secret(), {
	callback_query: {
		id: 'cb1',
		data,
		from: { id: chatId, language_code: lang },
		message: { message_id: 42, chat: { id: chatId, type: 'private' }, reply_markup: { inline_keyboard: keyboard } },
	},
});
const bindVia = async (userId, opts) => {
	const { url } = await userTelegramService.createBindLink(c, userId);
	await send(`/start ${url.split('=')[1]}`, opts);
};
const binding = userId => db.prepare('SELECT * FROM user_telegram WHERE user_id = ?').get(userId);
const calls = method => telegramCalls.filter(call => call.method === method);
const lastSent = () => calls('sendMessage').at(-1)?.body;
const buttons = body => (body?.reply_markup?.inline_keyboard || []).flat();
const callbackData = body => buttons(body).map(b => b.callback_data).filter(Boolean);

describe('个人 Telegram 推送：绑定', () => {
	it('生成绑定链接时设置 Webhook、命令菜单，按 Start 后绑定成功并回复设置按钮', async () => {
		const { url } = await userTelegramService.createBindLink(c, 1);
		expect(url).toMatch(/^https:\/\/t\.me\/kmail_bot\?start=[a-f0-9]{32}$/);
		const webhook = calls('setWebhook')[0];
		expect(webhook.body.url).toBe('https://mail.example.com/api/telegram/webhook');
		expect(webhook.body.secret_token).toBe(await secret());
		expect(webhook.body.allowed_updates).toEqual(['message', 'callback_query', 'managed_bot']);
		expect(calls('setMyCommands').map(call => call.body.language_code)).toEqual([undefined, 'zh']);

		await send(`/start ${url.split('=')[1]}`);
		expect(binding(1)).toMatchObject({ chat_id: '555', username: 'alice_tg', mode: 'all', lang: 'zh' });
		expect(lastSent().text).toContain('alice@site.com');
		expect(lastSent().parse_mode).toBe('HTML');
		expect(callbackData(lastSent())).toEqual(expect.arrayContaining(['mode:1:code:s', 'latest', 'unbind:1']));
		// 绑定码只能用一次
		expect([...c.env.kv.map.keys()].some(key => key.startsWith('tg_bind:'))).toBe(false);
	});

	it('Webhook 口令不对时拒绝', async () => {
		expect(await userTelegramService.handleUpdate(c, 'wrong', { message: { text: '/start x', chat: { id: 1, type: 'private' } } })).toBe(false);
	});

	it('绑定码无效、过期、用户已停用或没有权限时不绑定', async () => {
		await send('/start ' + 'f'.repeat(32));
		expect(db.prepare('SELECT COUNT(*) AS n FROM user_telegram').get().n).toBe(0);
		expect(lastSent().text).toContain('已失效');

		for (const userId of [3, 1]) {
			if (userId === 1) perms[1] = [];
			await bindVia(userId);
			expect(binding(userId)).toBeUndefined();
		}
	});

	it('群聊里的消息不处理', async () => {
		const { url } = await userTelegramService.createBindLink(c, 1);
		await send(`/start ${url.split('=')[1]}`, { chatId: -100, type: 'group' });
		expect(binding(1)).toBeUndefined();
	});

	it('在 Telegram 里发 /stop 解绑', async () => {
		await bindVia(1);
		await send('/stop');
		expect(binding(1)).toBeUndefined();
		expect(lastSent().text).toContain('已解绑');
	});

	it('Webhook 只在地址或版本变化时重新设置；旧版本会自动升级', async () => {
		await userTelegramService.createBindLink(c, 1);
		await userTelegramService.createBindLink(c, 1);
		expect(calls('setWebhook')).toHaveLength(1);

		// 模拟旧版本只订阅了 message 的部署：收到下一条消息时补上命令菜单和回调订阅
		const key = [...c.env.kv.map.keys()].find(k => k.startsWith('tg_webhook:'));
		c.env.kv.map.set(key, 'https://mail.example.com/api/telegram/webhook');
		await send('/help');
		expect(calls('setWebhook')).toHaveLength(2);
	});

	it('没配置机器人时提示', async () => {
		setting.tgBotToken = '';
		await expect(userTelegramService.createBindLink(c, 1)).rejects.toThrow();
		expect(await userTelegramService.status(c, 1)).toMatchObject({ available: false, binding: null });
	});
});

describe('机器人命令与按钮', () => {
	it('按 Telegram 语言回复，并记住语言用于推送', async () => {
		await bindVia(1, { lang: 'en' });
		expect(lastSent().text).toContain('Linked');
		expect(binding(1).lang).toBe('en');

		await send('/help', { lang: 'zh-hans' });
		expect(lastSent().text).toContain('/latest — 最近 5 封邮件');
		expect(binding(1).lang).toBe('zh');
	});

	it('没绑定时 /status 提示去网站绑定，并带网站按钮', async () => {
		await send('/status');
		expect(lastSent().text).toContain('还没有绑定');
		expect(buttons(lastSent())[0].url).toBe('https://mail.example.com/#/account?tab=telegram');
	});

	it('命令可以带机器人用户名；普通文字回复帮助', async () => {
		await bindVia(1);
		await send('/status@kmail_bot');
		expect(lastSent().text).toContain('alice@site.com');
		await send('你好');
		expect(lastSent().text).toContain('/status');
	});

	it('状态消息里的按钮切换推送方式，并刷新消息', async () => {
		await bindVia(1);
		await press('mode:1:code:s');
		expect(binding(1).mode).toBe('code');
		expect(calls('answerCallbackQuery').at(-1).body.text).toContain('仅验证码');
		const edited = calls('editMessageText').at(-1).body;
		expect(edited.message_id).toBe(42);
		expect(buttons(edited).find(b => b.callback_data === 'mode:1:code:s').text).toContain('✅');
	});

	it('推送消息上的快捷按钮只替换推送方式那一行', async () => {
		await bindVia(1);
		const keyboard = [
			[{ text: '📄 查看全文', web_app: { url: 'https://mail.example.com/x' } }],
			[{ text: '🔑', callback_data: 'mode:1:code:p' }, { text: '⏸', callback_data: 'mode:1:paused:p' }],
		];
		await press('mode:1:paused:p', { keyboard });
		expect(binding(1).mode).toBe('paused');
		expect(calls('answerCallbackQuery').at(-1).body.text).toContain('/status');
		const markup = calls('editMessageReplyMarkup').at(-1).body.reply_markup.inline_keyboard;
		expect(markup[0]).toEqual(keyboard[0]);
		expect(markup[1].map(b => b.callback_data)).toEqual(['mode:1:all:p']);
	});

	it('解绑要先确认，取消则回到状态', async () => {
		await bindVia(1);
		await press('unbind:1');
		expect(binding(1)).toBeDefined();
		expect(callbackData(calls('editMessageText').at(-1).body)).toEqual(['unbindok:1', 'status']);
		await press('status');
		expect(binding(1)).toBeDefined();
		await press('unbindok:1');
		expect(binding(1)).toBeUndefined();
		expect(calls('editMessageText').at(-1).body.text).toContain('已解绑');
	});

	it('不能操作别的 Chat 绑定的账号', async () => {
		await bindVia(1);
		await press('mode:1:paused:s', { chatId: 999 });
		await press('unbindok:1', { chatId: 999 });
		expect(binding(1)).toMatchObject({ mode: 'all' });
		expect(calls('answerCallbackQuery').at(-1).body.text).toContain('过期');
	});

	it('/latest 列出最近邮件，带查看和复制验证码按钮；没有权限时不显示', async () => {
		setting.tgPreviewMinutes = 30;
		db.exec(`INSERT INTO email (email_id, user_id, subject, name, send_email, code, type, is_del) VALUES
			(1, 1, 'Old', 'A', 'a@x.com', '', 0, 0),
			(2, 1, 'Deleted', 'B', 'b@x.com', '', 0, 1),
			(3, 1, 'Sent', 'C', 'c@x.com', '', 1, 0),
			(4, 2, 'Other user', 'D', 'd@x.com', '', 0, 0),
			(5, 1, 'Your <code>', 'GitHub', 'noreply@github.com', '123456', 0, 0)`);
		await bindVia(1);
		await send('/latest');
		const body = lastSent();
		expect(body.text).toContain('最近 2 封邮件');
		expect(body.text).toContain('Your &lt;code&gt;');
		expect(body.text.indexOf('Your')).toBeLessThan(body.text.indexOf('Old'));
		expect(buttons(body).some(b => b.web_app?.url.startsWith('https://mail.example.com/api/telegram/getEmail/'))).toBe(true);
		const token = buttons(body).find(b => b.web_app).web_app.url.split('/').at(-1);
		const grant = await openMedia(c.env, 'telegram', token);
		expect(grant).toMatchObject({ emailId: 5, userId: 1, accountId: 1 });
		expect(grant.expiresAt - Date.now()).toBeCloseTo(1800_000, -3);
		expect(buttons(body).find(b => b.copy_text)?.copy_text.text).toBe('123456');

		perms[1] = [];
		await send('/latest');
		expect(lastSent().text).toContain('没有 Telegram 推送权限');
	});
});

describe('绑定弹窗里的机器人名片', () => {
	it('返回名称、用户名和头像 data URL，头像缓存一天', async () => {
		fetchMock.mockImplementation(async (url, init) => {
			const method = url.split('/').pop();
			telegramCalls.push({ method, body: init?.body ? JSON.parse(init.body) : {} });
			if (url.includes('/file/bot')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
			const result = {
				getMe: { id: 42, username: 'kmail_bot', first_name: 'K-Mail' },
				getUserProfilePhotos: { photos: [[{ file_id: 's', width: 160 }, { file_id: 'b', width: 640 }]] },
				getFile: { file_path: 'photos/a.jpg' },
			}[method];
			return new Response(JSON.stringify({ ok: true, result }));
		});
		const card = await userTelegramService.botCard(c, 1);
		expect(card).toEqual({ username: 'kmail_bot', name: 'K-Mail', avatar: 'data:image/jpeg;base64,AQID' });
		expect(calls('getUserProfilePhotos')[0].body.user_id).toBe(42);
		expect(calls('getFile')[0].body.file_id).toBe('s');

		await userTelegramService.botCard(c, 1);
		expect(calls('getUserProfilePhotos')).toHaveLength(1);
	});

	it('没有头像时返回空字符串；没配置机器人时报错', async () => {
		expect((await userTelegramService.botCard(c, 1)).avatar).toBe('');
		setting.tgBotToken = '';
		await expect(userTelegramService.botCard(c, 1)).rejects.toThrow();
	});
});

describe('使用自己的机器人', () => {
	const sendOwn = async (ownerId, token, text, chatId = 555) => userTelegramService.handleUpdate(c, await userTelegramService.webhookSecret(c, token), {
		message: { text, chat: { id: chatId, type: 'private' }, from: { username: 'alice_tg', first_name: 'Alice', language_code: 'zh' } },
	}, ownerId);

	it('添加时校验 Token，设置独立的 Webhook，Token 加密入库', async () => {
		await expect(userTelegramService.setOwnBot(c, 1, 'not-a-token')).rejects.toThrow();
		await expect(userTelegramService.setOwnBot(c, 1, '999:' + 'x'.repeat(35))).rejects.toThrow();
		await expect(userTelegramService.setOwnBot(c, 1, '123:' + 'x'.repeat(35))).rejects.toThrow();

		expect(await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN)).toEqual({ username: 'alice_mail_bot', name: 'Alice Mail' });
		const webhook = calls('setWebhook').at(-1);
		expect(webhook.token).toBe(ALICE_TOKEN);
		expect(webhook.body.url).toBe('https://mail.example.com/api/telegram/webhook/u/1');
		const stored = db.prepare('SELECT token FROM user_telegram_bot WHERE user_id = 1').get().token;
		expect(stored).not.toContain(ALICE_TOKEN);
		expect((await userTelegramService.ownBot(c, 1)).token).toBe(ALICE_TOKEN);

		// 同一个机器人不能被两个账号使用
		await expect(userTelegramService.setOwnBot(c, 2, ALICE_TOKEN)).rejects.toThrow();
	});

	it('用自己的机器人绑定、推送；站点机器人和别人的机器人用不了这个绑定码', async () => {
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		const status = await userTelegramService.status(c, 1);
		expect(status).toMatchObject({ available: true, botUsername: 'alice_mail_bot', ownBot: { username: 'alice_mail_bot' } });

		const { url } = await userTelegramService.createBindLink(c, 1);
		expect(url).toMatch(/^https:\/\/t\.me\/alice_mail_bot\?start=/);
		const code = url.split('=')[1];

		// 在站点机器人里用这个码无效
		await send(`/start ${code}`);
		expect(binding(1)).toBeUndefined();

		const again = (await userTelegramService.createBindLink(c, 1)).url.split('=')[1];
		await sendOwn(1, ALICE_TOKEN, `/start ${again}`);
		expect(binding(1)).toMatchObject({ chat_id: '555', own_bot: 1 });
		expect(calls('sendMessage').at(-1).token).toBe(ALICE_TOKEN);

		await userTelegramService.notify(c, { emailId: 9, userId: 1, accountId: 1, type: 0, subject: 'Hi', code: '' });
		const push = calls('sendMessage').at(-1);
		expect(push.token).toBe(ALICE_TOKEN);
		expect(push.body.text).toContain('Hi');

		// 口令不对、或别的用户的地址都拒绝
		expect(await userTelegramService.handleUpdate(c, 'wrong', { message: {} }, 1)).toBe(false);
		expect(await userTelegramService.handleUpdate(c, await userTelegramService.webhookSecret(c, ALICE_TOKEN), { message: {} }, 2)).toBe(false);
	});

	it('自己的机器人里只看得到自己的绑定', async () => {
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		const code = (await userTelegramService.createBindLink(c, 1)).url.split('=')[1];
		await sendOwn(1, ALICE_TOKEN, `/start ${code}`);
		// 管理员用站点机器人绑定到同一个 Telegram
		await bindVia(2);
		await sendOwn(1, ALICE_TOKEN, '/status');
		const text = calls('sendMessage').at(-1).body.text;
		expect(text).toContain('alice@site.com');
		expect(text).not.toContain(ADMIN);
		await sendOwn(1, ALICE_TOKEN, '/stop');
		expect(binding(1)).toBeUndefined();
		expect(binding(2)).toBeDefined();
	});

	it('改名用自己的 Token；移除后撤掉 Webhook，改回站点机器人需要重新绑定', async () => {
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		await userTelegramService.setOwnBotProfile(c, 1, { name: 'My Inbox' });
		const rename = calls('setMyName').at(-1);
		expect(rename).toMatchObject({ token: ALICE_TOKEN, body: { name: 'My Inbox' } });
		expect((await userTelegramService.status(c, 1)).ownBot.name).toBe('My Inbox');

		const code = (await userTelegramService.createBindLink(c, 1)).url.split('=')[1];
		await sendOwn(1, ALICE_TOKEN, `/start ${code}`);
		await userTelegramService.removeOwnBot(c, 1);
		expect(calls('deleteWebhook').at(-1).token).toBe(ALICE_TOKEN);
		expect(binding(1)).toBeUndefined();
		expect(await userTelegramService.status(c, 1)).toMatchObject({ ownBot: null, botUsername: 'kmail_bot' });
		await expect(userTelegramService.setOwnBotProfile(c, 1, { name: 'x' })).rejects.toThrow();
	});

	it('没有站点机器人时也能用自己的机器人', async () => {
		setting.tgBotToken = '';
		expect((await userTelegramService.status(c, 1)).available).toBe(false);
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		expect((await userTelegramService.status(c, 1)).available).toBe(true);
		expect((await userTelegramService.createBindLink(c, 1)).url).toContain('alice_mail_bot');
	});
});

describe('一键创建自己的机器人', () => {
	const created = async (chatId = 555, update = 'message') => userTelegramService.handleUpdate(c, await secret(), update === 'message'
		? { message: { chat: { id: chatId, type: 'private' }, from: { id: chatId, language_code: 'zh' }, managed_bot_created: { bot: { id: 777001, username: 'alice_mail_bot', first_name: 'Alice Mail' } } } }
		: { managed_bot: { user: { id: chatId, language_code: 'zh' }, bot: { id: 777001, username: 'alice_mail_bot', first_name: 'Alice Mail' } } });

	it('自动开启站点机器人的管理权限，点 Start 后发出「创建我的机器人」按钮', async () => {
		const { url } = await userTelegramService.createBotLink(c, 1);
		expect(url).toMatch(/^https:\/\/t\.me\/kmail_bot\?start=mk_[a-f0-9]{32}$/);
		expect(calls('setMySettings')[0].body).toEqual({ can_manage_bots: true });

		await send(`/start ${url.split('=')[1]}`);
		const button = lastSent().reply_markup.keyboard[0][0];
		expect(button.request_managed_bot).toMatchObject({ suggested_username: 'alice_mail_bot', suggested_name: 'alice 的邮箱' });
	});

	it('建好后取回 Token 接入为用户自己的机器人，再在新机器人里点 Start 完成绑定；重复通知只处理一次', async () => {
		const { url } = await userTelegramService.createBotLink(c, 1);
		await send(`/start ${url.split('=')[1]}`);
		await created();
		expect(calls('getManagedBotToken')[0].body).toEqual({ user_id: 777001 });
		expect((await userTelegramService.ownBot(c, 1)).token).toBe(ALICE_TOKEN);

		const next = lastSent();
		const startUrl = buttons(next)[0].url;
		expect(startUrl).toMatch(/^https:\/\/t\.me\/alice_mail_bot\?start=[a-f0-9]{32}$/);
		const sentBefore = calls('sendMessage').length;
		await created(555, 'update');
		expect(calls('sendMessage')).toHaveLength(sentBefore);

		await userTelegramService.handleUpdate(c, await userTelegramService.webhookSecret(c, ALICE_TOKEN), {
			message: { text: `/start ${startUrl.split('=')[1]}`, chat: { id: 555, type: 'private' }, from: { id: 555, language_code: 'zh' } },
		}, 1);
		expect(binding(1)).toMatchObject({ own_bot: 1, chat_id: '555' });
	});

	it('没有从网站发起、或口令失效时不接入', async () => {
		await created(888);
		expect(lastSent().text).toContain('已失效');
		expect(await userTelegramService.ownBot(c, 1)).toBeNull();

		await send('/start mk_' + 'f'.repeat(32));
		expect(lastSent().text).toContain('已失效');
	});

	it('站点机器人开不了管理权限时提示手动填写', async () => {
		fetchMock.mockImplementation(async (url) => {
			const method = url.split('/').pop();
			const result = method === 'getMe' ? { id: 123, is_bot: true, username: 'kmail_bot', first_name: 'K-Mail' } : true;
			return new Response(JSON.stringify({ ok: true, result }));
		});
		await expect(userTelegramService.createBotLink(c, 1)).rejects.toThrow();
	});
});

describe('管理员连接、更换、移除站点机器人', () => {
	const NEW_SITE = '555001:' + 'S'.repeat(35);
	beforeEach(() => {
		OWN_BOTS[NEW_SITE] = { id: 555001, is_bot: true, username: 'new_site_bot', first_name: 'New Site' };
	});

	it('Token 不对或已是用户自己的机器人时拒绝', async () => {
		await expect(userTelegramService.setSiteBot(c, 'bad')).rejects.toThrow();
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		await expect(userTelegramService.setSiteBot(c, ALICE_TOKEN)).rejects.toThrow();
		expect(setting.tgBotToken).toBe('123:abc');
	});

	it('换成另一个机器人：撤掉旧 Webhook，解除通过旧机器人的绑定，自建机器人的绑定保留', async () => {
		await bindVia(2);
		await userTelegramService.setOwnBot(c, 1, ALICE_TOKEN);
		db.prepare(`INSERT INTO user_telegram (user_id, chat_id, mode, created_at, own_bot) VALUES (1, '555', 'all', 0, 1)`).run();

		expect(await userTelegramService.setSiteBot(c, NEW_SITE)).toEqual({ username: 'new_site_bot', name: 'New Site' });
		expect(setting.tgBotToken).toBe(NEW_SITE);
		expect(calls('deleteWebhook').at(-1).token).toBe('123:abc');
		expect(binding(2)).toBeUndefined();
		expect(binding(1)).toMatchObject({ own_bot: 1 });
	});

	it('移除：停止全站推送，解除站点机器人的绑定', async () => {
		setting.tgBotStatus = 0;
		await bindVia(2);
		await userTelegramService.removeSiteBot(c);
		expect(setting).toMatchObject({ tgBotToken: '', tgBotStatus: 1 });
		expect(calls('deleteWebhook').at(-1).token).toBe('123:abc');
		expect(binding(2)).toBeUndefined();
	});
});

describe('机器人资料', () => {
	it('只提交改动的字段，改名后清掉机器人信息缓存', async () => {
		await userTelegramService.status(c, 1);
		expect([...c.env.kv.map.keys()].some(key => key.startsWith('tg_bot:'))).toBe(true);

		await userTelegramService.setBotProfile(c, setting.tgBotToken, { name: '  Kyx Mail  ', description: '新邮件提醒' });
		const profileCalls = telegramCalls.filter(call => call.method.startsWith('setMy') && call.method !== 'setMyCommands')
			.map(({ method, body }) => ({ method, body }));
		expect(profileCalls).toEqual([
			{ method: 'setMyName', body: { name: 'Kyx Mail' } },
			{ method: 'setMyDescription', body: { description: '新邮件提醒' } },
		]);
		expect([...c.env.kv.map.keys()].some(key => key.startsWith('tg_bot:'))).toBe(false);
	});

	it('名称为空或超长时拒绝，不调用 Telegram', async () => {
		await expect(userTelegramService.setBotProfile(c, setting.tgBotToken, { name: ' ' })).rejects.toThrow();
		await expect(userTelegramService.setBotProfile(c, setting.tgBotToken, { shortDescription: 'x'.repeat(121) })).rejects.toThrow();
		expect(telegramCalls.filter(call => call.method.startsWith('setMy'))).toHaveLength(0);
	});

	it('Telegram 拒绝时把原因带给管理员', async () => {
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: false, description: 'Too Many Requests: retry after 60' }), { status: 429 }));
		await expect(userTelegramService.setBotProfile(c, setting.tgBotToken, { name: 'Kyx Mail' })).rejects.toThrow(/retry after 60/);
	});
});

describe('个人 Telegram 推送：推送', () => {
	const bind = (userId, mode = 'all', chatId = '555', lang = '') => {
		db.prepare(`INSERT INTO user_telegram (user_id, chat_id, mode, created_at, lang) VALUES (?, ?, ?, 0, ?)`).run(userId, chatId, mode, lang);
	};
	const mail = (emailId, userId, extra = {}) => ({ emailId, userId, accountId: 1, type: 0, subject: `S${emailId}`, code: '', ...extra });
	const pushes = () => calls('sendMessage').map(call => ({ chatId: String(call.body.chat_id), text: call.body.text, body: call.body }));

	it('按推送方式过滤：全部、仅验证码、暂停', async () => {
		bind(1, 'all');
		await userTelegramService.notify(c, mail(1, 1));
		await userTelegramService.setMode(c, 1, 'code');
		await userTelegramService.notify(c, mail(2, 1));
		await userTelegramService.notify(c, mail(3, 1, { code: '123456' }));
		await userTelegramService.setMode(c, 1, 'paused');
		await userTelegramService.notify(c, mail(4, 1, { code: '123456' }));
		expect(pushes().map(p => p.text.match(/S\d/)[0])).toEqual(['S1', 'S3']);
		await expect(userTelegramService.setMode(c, 1, 'loud')).rejects.toThrow();
	});

	it('推送内容：发件人、收件邮箱、验证码、可展开的正文，以及查看、复制和快捷按钮', async () => {
		bind(1, 'all', '555', 'en');
		await userTelegramService.notify(c, mail(1, 1, {
			subject: 'Sign in <now>', name: 'GitHub', sendEmail: 'noreply@github.com', toEmail: 'alice@site.com', code: '424242', text: 'Your code is 424242',
		}));
		const { text, body } = pushes()[0];
		expect(text).toContain('📬 <b>Sign in &lt;now&gt;</b>');
		expect(text).toContain('GitHub · noreply@github.com');
		expect(text).toContain('📥 alice@site.com');
		expect(text).toContain('<code>424242</code>');
		expect(text).toContain('<blockquote expandable>Your code is 424242</blockquote>');
		const all = buttons(body);
		expect(all.find(b => b.web_app).text).toBe('📄 View email');
		expect(all.find(b => b.copy_text).copy_text.text).toBe('424242');
		expect(callbackData(body)).toEqual(['mode:1:code:p', 'mode:1:paused:p']);
	});

	it('权限被收回、用户停用、无人收件或发件记录时不推送；管理员不需要角色权限', async () => {
		bind(1);
		bind(2, 'all', '777');
		bind(3, 'all', '888');
		perms[1] = [];
		await userTelegramService.notify(c, mail(1, 1));
		await userTelegramService.notify(c, mail(2, 3));
		await userTelegramService.notify(c, mail(3, 0));
		await userTelegramService.notify(c, { ...mail(4, 2), type: 1 });
		await userTelegramService.notify(c, mail(5, 2));
		expect(pushes().map(p => [p.chatId, p.text.match(/S\d/)[0]])).toEqual([['777', 'S5']]);
	});

	it('Chat 已在管理员的全站推送列表里时不重复发送', async () => {
		bind(1);
		setting.tgBotStatus = 0;
		setting.tgChatId = '111,555';
		await userTelegramService.notify(c, mail(1, 1));
		expect(pushes()).toEqual([]);
	});

	it('用户屏蔽了机器人时自动解绑', async () => {
		bind(1);
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }), { status: 403 }));
		await userTelegramService.notify(c, mail(1, 1));
		expect(binding(1)).toBeUndefined();
	});
});

describe('文案工具', () => {
	it('语言与相对时间', () => {
		expect([langOf('zh-hans'), langOf('en'), langOf('ru'), langOf('')]).toEqual(['zh', 'en', 'en', 'zh']);
		const now = Date.parse('2026-12-11T08:00:00Z');
		expect(relativeTime('2026-12-11 07:57:00', 'zh', now)).toBe('3 分钟前');
		expect(relativeTime('2026-12-11 05:00:00', 'en', now)).toBe('3h ago');
		expect(relativeTime('2026-11-01 00:00:00', 'zh', now)).toBe('2026-11-01');
	});
});
