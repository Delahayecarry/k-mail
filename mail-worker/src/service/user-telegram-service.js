import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import settingService from './setting-service';
import permService from './perm-service';
import cryptoUtils from '../utils/crypto-utils';
import domainUtils from '../utils/domain-uitls';
import { telegramPreviewUrl } from '../security/mail-media';
import { emailConst, isDel, settingConst } from '../const/entity-const';
import {
	COMMANDS,
	MODES,
	botText,
	createBotKeyboard,
	langOf,
	latestView,
	modeView,
	newBotButton,
	pushMessage,
	pushModeRow,
	siteButton,
	statusView,
	unbindConfirmView
} from '../template/telegram-bot';

/*
 * 用户自己的 Telegram 推送：用户在个人设置里一键绑定机器人，之后只收到发给自己邮箱的新邮件。
 * 机器人有两种：站点的公共机器人（后台填的 Token），或用户在 @BotFather 自建、把 Token 填进个人设置的机器人。
 * 绑定流程：网站生成一次性 code → 用户打开 t.me/<bot>?start=<code> 按 Start → Telegram 把消息推到
 * /api/telegram/webhook（自建机器人是 /api/telegram/webhook/u/<用户ID>）→ 校验 code 后记下 chat_id。
 * 机器人支持 /status /mode /latest /help /stop 命令，以及消息下方按钮的回调（callback_query）。
 */

export const TELEGRAM_PERM = 'my:telegram';
export const PUSH_MODES = MODES;

const BIND_TTL = 600;
const BIND_PREFIX = 'tg_bind:';
const BOT_PREFIX = 'tg_bot:';
const AVATAR_PREFIX = 'tg_avatar:';
const AVATAR_MAX_BYTES = 200_000;
const WEBHOOK_PREFIX = 'tg_webhook:';
const ORIGIN_KEY = 'tg_origin';
const SITE_WEBHOOK_PATH = '/api/telegram/webhook';
const ownWebhookPath = userId => `${SITE_WEBHOOK_PATH}/u/${userId}`;
const TOKEN_RE = /^\d{5,}:[\w-]{30,}$/;
// Webhook 订阅的更新类型、命令菜单有变化时加一，已部署的站点会在下一次收到消息时自动重新设置
const SETUP_VERSION = '3';
// 一键创建机器人：网站生成的口令 → 用户 ID；用户点 Start 后改记 Telegram 账号 → 用户 ID
const CREATE_PREFIX = 'tg_mk:';
const CREATE_CHAT_PREFIX = 'tg_mk_chat:';
const CREATE_DONE_PREFIX = 'tg_mk_done:';
const CREATE_TTL = 1800;
const CODE_RE = /^[a-f0-9]{32}$/;
const LATEST_LIMIT = 5;
// Telegram 对机器人资料的长度限制
const PROFILE_LIMITS = { name: 64, description: 512, shortDescription: 120 };

// 每个 D1 实例只建一次表；失败后清掉缓存，下次请求重试
const ready = new WeakMap();

const toHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const randomCode = () => toHex(crypto.getRandomValues(new Uint8Array(16)));
const tokenKey = async (prefix, token) => prefix + (await sha256(token)).slice(0, 16);

const toB64 = bytes => btoa(String.fromCharCode(...bytes));
const fromB64 = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));

/** 用户自建机器人的 Token 用 AES-GCM 加密后入库，密钥由 jwt_secret 派生 */
async function tokenCipher(c) {
	const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${c.env.jwt_secret}|tg-user-bot`));
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function sealToken(c, token) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await tokenCipher(c), new TextEncoder().encode(token));
	return `v1.${toB64(iv)}.${toB64(new Uint8Array(data))}`;
}

/** 解不开（例如 jwt_secret 换过）时返回 null */
async function openToken(c, sealed) {
	try {
		const [version, iv, data] = String(sealed || '').split('.');
		if (version !== 'v1') return null;
		const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await tokenCipher(c), fromB64(data));
		return new TextDecoder().decode(plain);
	} catch {
		return null;
	}
}

async function callBot(token, method, body) {
	const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body || {}),
		signal: AbortSignal.timeout(10_000)
	});
	const json = await res.json().catch(() => null);
	if (!res.ok || !json?.ok) {
		const error = new Error(json?.description || `HTTP ${res.status}`);
		error.status = res.status;
		throw error;
	}
	return json.result;
}

/** 一次 Webhook 请求里和机器人对话需要的上下文 */
function botSession(token, chatId, lang) {
	const message = ({ text, keyboard }) => ({
		text,
		parse_mode: 'HTML',
		link_preview_options: { is_disabled: true },
		reply_markup: { inline_keyboard: keyboard || [] }
	});
	const log = e => console.error('Telegram bot call failed:', e.message);
	return {
		lang,
		t: botText(lang),
		send: view => callBot(token, 'sendMessage', { chat_id: chatId, ...message(view) }).catch(log),
		sendRaw: body => callBot(token, 'sendMessage', { chat_id: chatId, parse_mode: 'HTML', ...body }).catch(log),
		edit: (messageId, view) => callBot(token, 'editMessageText', { chat_id: chatId, message_id: messageId, ...message(view) })
			// 内容没变时 Telegram 会报错，忽略即可
			.catch(e => !/not modified/i.test(e.message) && log(e)),
		editKeyboard: (messageId, keyboard) => callBot(token, 'editMessageReplyMarkup', {
			chat_id: chatId,
			message_id: messageId,
			reply_markup: { inline_keyboard: keyboard }
		}).catch(e => !/not modified/i.test(e.message) && log(e)),
		answer: (id, text) => callBot(token, 'answerCallbackQuery', { callback_query_id: id, ...(text ? { text } : {}) }).catch(log)
	};
}

const userTelegramService = {

	async ensure(c) {
		const db = c.env.db;
		if (!ready.has(db)) {
			const pending = (async () => {
				await db.batch([
					db.prepare(`CREATE TABLE IF NOT EXISTS user_telegram (
						user_id INTEGER PRIMARY KEY,
						chat_id TEXT NOT NULL,
						username TEXT NOT NULL DEFAULT '',
						first_name TEXT NOT NULL DEFAULT '',
						mode TEXT NOT NULL DEFAULT 'all',
						created_at INTEGER NOT NULL,
						lang TEXT NOT NULL DEFAULT ''
					)`),
					db.prepare('CREATE INDEX IF NOT EXISTS idx_user_telegram_chat ON user_telegram(chat_id)'),
					db.prepare(`CREATE TABLE IF NOT EXISTS user_telegram_bot (
						user_id INTEGER PRIMARY KEY,
						token TEXT NOT NULL,
						bot_id INTEGER NOT NULL,
						username TEXT NOT NULL DEFAULT '',
						name TEXT NOT NULL DEFAULT '',
						created_at INTEGER NOT NULL
					)`),
					db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_telegram_bot_id ON user_telegram_bot(bot_id)')
				]);
				// 旧表补列：lang 记住用户 Telegram 的语言，own_bot 表示绑定的是用户自建的机器人
				const { results = [] } = await db.prepare('PRAGMA table_info(user_telegram)').all();
				const columns = new Set(results.map(col => col.name));
				if (!columns.has('lang')) {
					await db.prepare(`ALTER TABLE user_telegram ADD COLUMN lang TEXT NOT NULL DEFAULT ''`).run();
				}
				if (!columns.has('own_bot')) {
					await db.prepare('ALTER TABLE user_telegram ADD COLUMN own_bot INTEGER NOT NULL DEFAULT 0').run();
				}
			})().catch(error => {
				ready.delete(db);
				throw error;
			});
			ready.set(db, pending);
		}
		await ready.get(db);
	},

	/** Webhook 校验口令：由机器人 token 和 jwt_secret 派生，只含 Telegram 允许的字符 */
	async webhookSecret(c, token) {
		return (await sha256(`${token}|${c.env.jwt_secret}|tg-webhook`)).slice(0, 48);
	},

	/** 机器人用户名（getMe），按 token 缓存一天 */
	async botInfo(c, token) {
		const key = await tokenKey(BOT_PREFIX, token);
		const cached = await c.env.kv.get(key, { type: 'json' });
		if (cached?.username) return cached;
		const me = await callBot(token, 'getMe');
		const info = { id: me.id, username: me.username, name: me.first_name || '' };
		await c.env.kv.put(key, JSON.stringify(info), { expirationTtl: 86400 });
		return info;
	},

	/** 绑定弹窗里展示的机器人名片：用户自建的机器人优先，否则是站点机器人 */
	async botCard(c, userId) {
		const { token } = await this.userBot(c, userId);
		let info;
		try {
			info = await this.botInfo(c, token);
		} catch (e) {
			console.error('Telegram bot info failed:', e.message);
			throw new BizError(t('tgBotUnavailable'));
		}
		return { username: info.username, name: info.name, avatar: await this.botAvatar(c, token, info) };
	},

	async siteToken(c) {
		const { tgBotToken } = await settingService.query(c);
		if (!tgBotToken) throw new BizError(t('tgBotNotConfigured'));
		return tgBotToken;
	},

	/** 用户自建的机器人；没有或 Token 解不开时返回 null */
	async ownBot(c, userId) {
		await this.ensure(c);
		const row = await c.env.db.prepare(`SELECT user_id AS userId, token, bot_id AS botId, username, name
			FROM user_telegram_bot WHERE user_id = ?`).bind(userId).first();
		if (!row) return null;
		const token = await openToken(c, row.token);
		return token ? { ...row, token } : null;
	},

	/** 这个用户当前使用的机器人：自建的优先，没有就用站点的 */
	async userBot(c, userId) {
		const own = await this.ownBot(c, userId);
		if (own) return { token: own.token, own: true, ownerId: userId };
		return { token: await this.siteToken(c), own: false, ownerId: 0 };
	},

	/** 添加或更换自建机器人：校验 Token、设置 Webhook，旧的绑定需要在新机器人里重新点 Start */
	async setOwnBot(c, userId, rawToken) {
		const token = String(rawToken || '').trim();
		if (!TOKEN_RE.test(token)) throw new BizError(t('tgOwnTokenInvalid'));
		let me;
		try {
			me = await callBot(token, 'getMe');
		} catch (e) {
			throw new BizError(t('tgOwnTokenInvalid'));
		}
		if (!me?.is_bot) throw new BizError(t('tgOwnTokenInvalid'));
		const { tgBotToken, customDomain } = await settingService.query(c);
		if (tgBotToken && (tgBotToken === token || tgBotToken.split(':')[0] === String(me.id))) {
			throw new BizError(t('tgOwnTokenIsSite'));
		}
		await this.ensure(c);
		const taken = await c.env.db.prepare('SELECT user_id AS userId FROM user_telegram_bot WHERE bot_id = ? AND user_id != ?')
			.bind(me.id, userId).first();
		if (taken) throw new BizError(t('tgOwnTokenTaken'));

		const previous = await this.ownBot(c, userId);
		try {
			await this.ensureWebhook(c, token, this.siteOrigin(c, customDomain), ownWebhookPath(userId));
		} catch (e) {
			console.error('Telegram own bot setup failed:', e.message);
			throw new BizError(t('tgBotUnavailable'));
		}
		await c.env.db.prepare(`INSERT INTO user_telegram_bot (user_id, token, bot_id, username, name, created_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id) DO UPDATE SET token = excluded.token, bot_id = excluded.bot_id, username = excluded.username,
				name = excluded.name, created_at = excluded.created_at`)
			.bind(userId, await sealToken(c, token), me.id, me.username || '', me.first_name || '', Date.now()).run();
		await c.env.db.prepare('DELETE FROM user_telegram WHERE user_id = ?').bind(userId).run();
		if (previous && previous.token !== token) await this.releaseBot(c, previous.token);
		return { username: me.username || '', name: me.first_name || '' };
	},

	/** 移除自建机器人，改回站点机器人（需要重新绑定） */
	async removeOwnBot(c, userId) {
		const own = await this.ownBot(c, userId);
		await this.ensure(c);
		await c.env.db.prepare('DELETE FROM user_telegram_bot WHERE user_id = ?').bind(userId).run();
		await c.env.db.prepare('DELETE FROM user_telegram WHERE user_id = ? AND own_bot = 1').bind(userId).run();
		if (own) await this.releaseBot(c, own.token);
	},

	/**
	 * 管理员连接或更换站点机器人：校验 Token，换了机器人时撤掉旧机器人的 Webhook，
	 * 并解除通过旧机器人的绑定（用户需要在新机器人里重新绑定）；用户自建的机器人不受影响。
	 */
	async setSiteBot(c, rawToken) {
		const token = String(rawToken || '').trim();
		if (!TOKEN_RE.test(token)) throw new BizError(t('tgOwnTokenInvalid'));
		let me;
		try {
			me = await callBot(token, 'getMe');
		} catch {
			throw new BizError(t('tgOwnTokenInvalid'));
		}
		if (!me?.is_bot) throw new BizError(t('tgOwnTokenInvalid'));
		await this.ensure(c);
		const taken = await c.env.db.prepare('SELECT user_id AS userId FROM user_telegram_bot WHERE bot_id = ?').bind(me.id).first();
		if (taken) throw new BizError(t('tgSiteTokenIsOwn'));

		const { tgBotToken: old } = await settingService.query(c);
		if (old && old !== token) {
			await this.releaseBot(c, old);
			if (old.split(':')[0] !== String(me.id)) {
				await c.env.db.prepare('DELETE FROM user_telegram WHERE own_bot = 0').run();
			}
		}
		await settingService.set(c, { tgBotToken: token });
		return { username: me.username || '', name: me.first_name || '' };
	},

	/** 管理员移除站点机器人：停止全站推送，解除通过它的绑定；用户自建的机器人照常工作 */
	async removeSiteBot(c) {
		const { tgBotToken } = await settingService.query(c);
		await this.ensure(c);
		if (tgBotToken) await this.releaseBot(c, tgBotToken);
		await c.env.db.prepare('DELETE FROM user_telegram WHERE own_bot = 0').run();
		await settingService.set(c, { tgBotToken: '', tgBotStatus: settingConst.tgBotStatus.CLOSE });
	},

	/** 不再使用的自建机器人：撤掉指向本站的 Webhook，清掉缓存 */
	async releaseBot(c, token) {
		await callBot(token, 'deleteWebhook', {}).catch(e => console.error('Telegram deleteWebhook failed:', e.message));
		await Promise.all([WEBHOOK_PREFIX, BOT_PREFIX, AVATAR_PREFIX].map(async prefix => c.env.kv.delete(await tokenKey(prefix, token))));
	},

	/** 机器人头像转成 data URL 缓存一天（下载地址里带 token，不能直接给前端）；没有头像时返回空字符串 */
	async botAvatar(c, token, info) {
		const key = await tokenKey(AVATAR_PREFIX, token);
		const cached = await c.env.kv.get(key);
		if (cached !== null) return cached;
		try {
			const id = info.id ?? (await callBot(token, 'getMe')).id;
			const photos = await callBot(token, 'getUserProfilePhotos', { user_id: id, limit: 1 });
			const sizes = photos?.photos?.[0] || [];
			const size = sizes.find(item => item.width >= 160) || sizes.at(-1);
			let avatar = '';
			if (size) {
				const file = await callBot(token, 'getFile', { file_id: size.file_id });
				const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(10_000) });
				const bytes = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
				if (bytes && bytes.length <= AVATAR_MAX_BYTES) {
					const type = res.headers.get('content-type') || '';
					let binary = '';
					for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
					avatar = `data:${type.startsWith('image/') ? type : 'image/jpeg'};base64,${btoa(binary)}`;
				}
			}
			await c.env.kv.put(key, avatar, { expirationTtl: 86400 });
			return avatar;
		} catch (e) {
			// 临时失败不缓存，下次打开弹窗再试
			console.error('Telegram bot avatar failed:', e.message);
			return '';
		}
	},

	/** 确保机器人的 Webhook 指向本站并设置好命令菜单；地址、token 或 SETUP_VERSION 变了才重新设置 */
	async ensureWebhook(c, token, origin, path = SITE_WEBHOOK_PATH) {
		const url = `${origin}${path}`;
		const key = await tokenKey(WEBHOOK_PREFIX, token);
		const mark = `${url}#${SETUP_VERSION}`;
		if ((await c.env.kv.get(key)) === mark) return;
		await callBot(token, 'setWebhook', {
			url,
			secret_token: await this.webhookSecret(c, token),
			allowed_updates: ['message', 'callback_query', 'managed_bot']
		});
		await callBot(token, 'setMyCommands', { commands: COMMANDS.en });
		await callBot(token, 'setMyCommands', { commands: COMMANDS.zh, language_code: 'zh' });
		await c.env.kv.put(key, mark);
		// 推送时没有请求上下文，记下站点地址用来生成「查看全文」和「打开网站」链接
		await c.env.kv.put(ORIGIN_KEY, origin);
	},

	/** 站点对外地址：优先用后台填写的自定义域名，否则用当前请求的地址 */
	siteOrigin(c, customDomain) {
		const custom = domainUtils.toOssDomain(customDomain);
		if (custom) return custom.replace(/\/+$/, '');
		return new URL(c.req.url).origin;
	},

	/** 没有请求上下文（收信推送）时也能拿到站点地址 */
	async knownOrigin(c, customDomain) {
		const custom = domainUtils.toOssDomain(customDomain);
		if (custom) return custom.replace(/\/+$/, '');
		return (await c.env.kv.get(ORIGIN_KEY)) || '';
	},

	async status(c, userId) {
		const { tgBotToken, customDomain } = await settingService.query(c);
		await this.ensure(c);
		const row = await c.env.db.prepare(`SELECT username, first_name AS firstName, mode, created_at AS createdAt, own_bot AS ownBot
			FROM user_telegram WHERE user_id = ?`).bind(userId).first();
		const own = await this.ownBot(c, userId);
		const siteBot = tgBotToken ? await this.botInfo(c, tgBotToken).catch(() => null) : null;
		// 已有人绑定说明 Webhook 属于本站：顺便把新版本的命令菜单和回调订阅补上
		if (row) {
			const origin = this.siteOrigin(c, customDomain);
			const refresh = row.ownBot
				? own && this.ensureWebhook(c, own.token, origin, ownWebhookPath(userId))
				: siteBot && this.ensureWebhook(c, tgBotToken, origin);
			await Promise.resolve(refresh).catch(e => console.error('Telegram webhook refresh failed:', e.message));
		}
		const bot = own ? { username: own.username } : siteBot;
		return {
			available: Boolean(own || siteBot),
			botUsername: bot?.username || '',
			siteBot: Boolean(siteBot),
			ownBot: own ? { username: own.username, name: own.name } : null,
			binding: row ? { ...row, ownBot: Boolean(row.ownBot) } : null
		};
	},

	/** 机器人资料：名称、简介和对话为空时显示的介绍。管理员看站点机器人，用户看自建机器人 */
	async botProfile(c, tgBotToken) {
		try {
			const [me, name, description, short] = await Promise.all([
				callBot(tgBotToken, 'getMe'),
				callBot(tgBotToken, 'getMyName'),
				callBot(tgBotToken, 'getMyDescription'),
				callBot(tgBotToken, 'getMyShortDescription')
			]);
			return {
				username: me.username || '',
				name: name?.name || me.first_name || '',
				description: description?.description || '',
				shortDescription: short?.short_description || ''
			};
		} catch (e) {
			console.error('Telegram bot profile failed:', e.message);
			throw new BizError(t('tgBotUnavailable'));
		}
	},

	/** 修改机器人资料；只提交传入的字段 */
	async setBotProfile(c, tgBotToken, params, ownerId = 0) {
		const fields = {};
		for (const key of Object.keys(PROFILE_LIMITS)) {
			if (params?.[key] === undefined) continue;
			const value = String(params[key] ?? '').trim();
			if (value.length > PROFILE_LIMITS[key]) throw new BizError(t('tgBotProfileTooLong'));
			fields[key] = value;
		}
		if (fields.name === '') throw new BizError(t('tgBotNameEmpty'));

		const calls = [
			['name', 'setMyName', value => ({ name: value })],
			['description', 'setMyDescription', value => ({ description: value })],
			['shortDescription', 'setMyShortDescription', value => ({ short_description: value })]
		];
		try {
			for (const [key, method, body] of calls) {
				if (key in fields) await callBot(tgBotToken, method, body(fields[key]));
			}
		} catch (e) {
			throw new BizError(t('tgBotProfileFailed', { msg: e.message }));
		} finally {
			if ('name' in fields) await c.env.kv.delete(await tokenKey(BOT_PREFIX, tgBotToken));
		}
		if (ownerId && 'name' in fields) {
			await c.env.db.prepare('UPDATE user_telegram_bot SET name = ? WHERE user_id = ?').bind(fields.name, ownerId).run();
		}
	},

	async ownBotProfile(c, userId) {
		const own = await this.ownBot(c, userId);
		if (!own) throw new BizError(t('tgOwnBotMissing'));
		return this.botProfile(c, own.token);
	},

	async setOwnBotProfile(c, userId, params) {
		const own = await this.ownBot(c, userId);
		if (!own) throw new BizError(t('tgOwnBotMissing'));
		await this.setBotProfile(c, own.token, params, userId);
	},

	async createBindLink(c, userId) {
		const { customDomain } = await settingService.query(c);
		const ctx = await this.userBot(c, userId);
		let bot;
		try {
			bot = await this.botInfo(c, ctx.token);
			await this.ensureWebhook(c, ctx.token, this.siteOrigin(c, customDomain), ctx.own ? ownWebhookPath(userId) : SITE_WEBHOOK_PATH);
		} catch (e) {
			console.error('Telegram bot setup failed:', e.message);
			throw new BizError(t('tgBotUnavailable'));
		}
		const code = randomCode();
		// 记下这个绑定码属于哪个机器人，只能在对应的机器人里使用
		await c.env.kv.put(BIND_PREFIX + code, `${userId}:${ctx.own ? 1 : 0}`, { expirationTtl: BIND_TTL });
		return { url: `https://t.me/${bot.username}?start=${code}`, expiresIn: BIND_TTL };
	},

	/**
	 * 一键创建自己的机器人：用户先在站点机器人里点 Start（带一次性口令，好知道是谁），
	 * 再点「创建我的机器人」按钮由 Telegram 弹出创建窗口；站点机器人作为管理者拿到新机器人的 Token。
	 * 站点机器人需要开启「管理其他机器人」，这里会自动开启。
	 */
	async createBotLink(c, userId) {
		const { tgBotToken, customDomain } = await settingService.query(c);
		if (!tgBotToken) throw new BizError(t('tgBotNotConfigured'));
		let bot;
		try {
			bot = await this.botInfo(c, tgBotToken);
			await this.ensureWebhook(c, tgBotToken, this.siteOrigin(c, customDomain));
		} catch (e) {
			console.error('Telegram bot setup failed:', e.message);
			throw new BizError(t('tgBotUnavailable'));
		}
		if (!(await this.enableBotManagement(tgBotToken))) throw new BizError(t('tgCreateUnsupported'));
		const code = randomCode();
		await c.env.kv.put(CREATE_PREFIX + code, String(userId), { expirationTtl: BIND_TTL });
		return { url: `https://t.me/${bot.username}?start=mk_${code}`, expiresIn: BIND_TTL };
	},

	/** 确保站点机器人可以创建、管理其他机器人；Telegram 不支持时返回 false */
	async enableBotManagement(token) {
		try {
			if ((await callBot(token, 'getMe'))?.can_manage_bots) return true;
			await callBot(token, 'setMySettings', { can_manage_bots: true });
			return Boolean((await callBot(token, 'getMe'))?.can_manage_bots);
		} catch (e) {
			console.error('Telegram enable bot management failed:', e.message);
			return false;
		}
	},

	/** 站点机器人里收到 /start mk_<口令>：记下这个 Telegram 账号属于谁，发出「创建我的机器人」按钮 */
	async startCreate(c, bot, { code, chatId, site }) {
		const key = CREATE_PREFIX + code;
		const userId = Number(await c.env.kv.get(key));
		await c.env.kv.delete(key);
		const user = userId
			? await c.env.db.prepare('SELECT user_id AS userId, email FROM user WHERE user_id = ? AND is_del = 0 AND status = 0').bind(userId).first()
			: null;
		if (!user || !(await this.allowed(c, user.userId, user.email))) {
			await bot.send({ text: bot.t.createExpired });
			return;
		}
		await c.env.kv.put(CREATE_CHAT_PREFIX + chatId, String(user.userId), { expirationTtl: CREATE_TTL });
		await bot.sendRaw({ text: bot.t.createIntro, reply_markup: createBotKeyboard(bot.lang, user.email) });
	},

	/**
	 * 用户在 Telegram 里建好了由站点机器人管理的新机器人（managed_bot 更新或 managed_bot_created 服务消息，
	 * 两个通知都可能到，只处理一次）：取回 Token，作为这个用户自己的机器人接入，再发一个按钮让他在新机器人里点 Start。
	 */
	async onManagedBotCreated(c, siteToken, { creator, newBot, site }) {
		if (!creator?.id || !newBot?.id) return;
		const bot = botSession(siteToken, creator.id, langOf(creator.language_code));
		const doneKey = CREATE_DONE_PREFIX + newBot.id;
		if (await c.env.kv.get(doneKey)) return;
		const key = CREATE_CHAT_PREFIX + creator.id;
		const userId = Number(await c.env.kv.get(key));
		if (!userId) {
			await bot.sendRaw({ text: bot.t.createExpired, reply_markup: { remove_keyboard: true } });
			return;
		}
		await c.env.kv.put(doneKey, '1', { expirationTtl: CREATE_TTL });
		await c.env.kv.delete(key);
		let info;
		try {
			const token = await callBot(siteToken, 'getManagedBotToken', { user_id: newBot.id });
			info = await this.setOwnBot(c, userId, token);
		} catch (e) {
			console.error('Telegram managed bot setup failed:', e.message);
			await c.env.kv.delete(doneKey);
			await bot.sendRaw({ text: bot.t.createFailed(e.message), reply_markup: { remove_keyboard: true } });
			return;
		}
		const code = randomCode();
		await c.env.kv.put(BIND_PREFIX + code, `${userId}:1`, { expirationTtl: BIND_TTL });
		await bot.sendRaw({ text: bot.t.created(info.name || newBot.first_name || '', info.username || newBot.username || ''), reply_markup: { remove_keyboard: true } });
		await bot.send({ text: bot.t.createdNext, keyboard: newBotButton(bot.lang, info.username || newBot.username, code) });
	},

	async setMode(c, userId, mode) {
		if (!PUSH_MODES.includes(mode)) throw new BizError(t('tgModeInvalid'));
		await this.ensure(c);
		await c.env.db.prepare('UPDATE user_telegram SET mode = ? WHERE user_id = ?').bind(mode, userId).run();
	},

	async unbind(c, userId) {
		await this.ensure(c);
		await c.env.db.prepare('DELETE FROM user_telegram WHERE user_id = ?').bind(userId).run();
	},

	/** 用户当前是否有使用权限：站点管理员，或角色里勾选了 Telegram 推送 */
	async allowed(c, userId, userEmail) {
		if (userEmail && userEmail === c.env.admin) return true;
		return (await permService.userPermKeys(c, userId)).includes(TELEGRAM_PERM);
	},

	/** 在这个机器人里、绑定到某个 Chat 的站点账号（自建机器人只有它的主人） */
	async chatBindings(c, chatId, scope) {
		const ownerFilter = scope.own ? 'AND t.user_id = ?' : '';
		const args = scope.own ? [String(chatId), 1, scope.ownerId] : [String(chatId), 0];
		const { results = [] } = await c.env.db.prepare(`SELECT t.user_id AS userId, t.mode, t.created_at AS createdAt, u.email
			FROM user_telegram t JOIN user u ON u.user_id = t.user_id
			WHERE t.chat_id = ? AND t.own_bot = ? ${ownerFilter} AND u.is_del = 0 ORDER BY t.created_at`).bind(...args).all();
		return results;
	},

	/** Telegram Webhook：ownerId 为 0 是站点机器人，否则是该用户自建的机器人。返回 false 表示口令不对 */
	async handleUpdate(c, secretHeader, update, ownerId = 0) {
		const { tgBotToken: siteToken, title, customDomain } = await settingService.query(c);
		await this.ensure(c);
		const own = ownerId ? await this.ownBot(c, ownerId) : null;
		const tgBotToken = ownerId ? own?.token : siteToken;
		if (!tgBotToken) return false;
		if (!cryptoUtils.safeEqual(String(secretHeader || ''), await this.webhookSecret(c, tgBotToken))) return false;
		const scope = { own: Boolean(ownerId), ownerId };

		const origin = this.siteOrigin(c, customDomain);
		// 能收到这条更新说明 Webhook 已经指向本站：顺便补上新版本的命令菜单和回调订阅
		await this.ensureWebhook(c, tgBotToken, origin, ownerId ? ownWebhookPath(ownerId) : SITE_WEBHOOK_PATH)
			.catch(e => console.error('Telegram webhook refresh failed:', e.message));
		const site = title || 'K-Mail';

		// 一键创建：站点机器人收到「新机器人已创建」的通知
		if (!ownerId && update?.managed_bot) {
			await this.onManagedBotCreated(c, tgBotToken, { creator: update.managed_bot.user, newBot: update.managed_bot.bot, site });
			return true;
		}
		if (!ownerId && update?.message?.managed_bot_created && update.message.chat?.type === 'private') {
			await this.onManagedBotCreated(c, tgBotToken, { creator: update.message.from, newBot: update.message.managed_bot_created.bot, site });
			return true;
		}

		const query = update?.callback_query;
		if (query) {
			const chat = query.message?.chat;
			if (!chat || chat.type !== 'private') return true;
			const bot = botSession(tgBotToken, chat.id, langOf(query.from?.language_code));
			await this.rememberLang(c, chat.id, bot.lang);
			await this.onCallback(c, bot, { query, chatId: chat.id, site, origin, scope });
			return true;
		}

		const message = update?.message;
		const chat = message?.chat;
		// 只处理私聊，避免把群聊绑定到个人账号
		if (!chat || chat.type !== 'private') return true;
		const bot = botSession(tgBotToken, chat.id, langOf(message.from?.language_code));
		await this.rememberLang(c, chat.id, bot.lang);

		const text = String(message.text || '').trim();
		if (!text.startsWith('/')) {
			await bot.send({ text: bot.t.help(site) });
			return true;
		}
		const [rawCommand, arg = ''] = text.split(/\s+/, 2);
		// 命令可能带上机器人用户名，如 /status@my_bot
		const command = rawCommand.split('@')[0].toLowerCase();
		await this.onCommand(c, bot, { command, arg, message, chatId: chat.id, site, origin, scope });
		return true;
	},

	async rememberLang(c, chatId, lang) {
		await c.env.db.prepare('UPDATE user_telegram SET lang = ? WHERE chat_id = ? AND lang != ?')
			.bind(lang, String(chatId), lang).run();
	},

	async onCommand(c, bot, { command, arg, message, chatId, site, origin, scope }) {
		const { t } = bot;
		const notBound = () => bot.send({ text: t.notBound(site), keyboard: siteButton(bot.lang, site, origin) });

		if (command === '/start' && arg.startsWith('mk_') && !scope.own) {
			await this.startCreate(c, bot, { code: arg.slice(3), chatId, site });
			return;
		}

		if (command === '/start' && arg) {
			await this.bindFromStart(c, bot, { code: arg, message, chatId, site, origin, scope });
			return;
		}

		if (command === '/help') {
			await bot.send({ text: t.help(site) });
			return;
		}

		const bindings = await this.chatBindings(c, chatId, scope);

		if (command === '/stop') {
			if (!bindings.length) return notBound();
			const ids = bindings.map(item => item.userId);
			await c.env.db.prepare(`DELETE FROM user_telegram WHERE chat_id = ? AND user_id IN (${ids.map(() => '?').join(',')})`)
				.bind(String(chatId), ...ids).run();
			await bot.send({ text: t.stopped(site), keyboard: siteButton(bot.lang, site, origin) });
			return;
		}

		if (!bindings.length) return notBound();

		if (command === '/mode') {
			await bot.send(modeView(bot.lang, bindings));
		} else if (command === '/latest') {
			await bot.send(await this.latest(c, bot.lang, bindings, origin));
		} else if (command === '/start' || command === '/status') {
			await bot.send(statusView(bot.lang, site, bindings, origin));
		} else {
			await bot.send({ text: t.help(site) });
		}
	},

	async bindFromStart(c, bot, { code, message, chatId, site, origin, scope }) {
		const user = await this.consumeBindCode(c, code, scope);
		if (!user) {
			await bot.send({ text: bot.t.linkExpired, keyboard: siteButton(bot.lang, site, origin) });
			return;
		}
		await c.env.db.prepare(`INSERT INTO user_telegram (user_id, chat_id, username, first_name, mode, created_at, lang, own_bot)
			VALUES (?, ?, ?, ?, 'all', ?, ?, ?)
			ON CONFLICT(user_id) DO UPDATE SET chat_id = excluded.chat_id, username = excluded.username,
				first_name = excluded.first_name, created_at = excluded.created_at, lang = excluded.lang, own_bot = excluded.own_bot`)
			.bind(user.userId, String(chatId), message.from?.username || '', message.from?.first_name || '', Date.now(), bot.lang, scope.own ? 1 : 0)
			.run();
		const item = { userId: user.userId, email: user.email, mode: 'all', createdAt: Date.now() };
		const { keyboard } = statusView(bot.lang, site, [item], origin);
		await bot.send({ text: bot.t.bound(site, user.email), keyboard });
	},

	/** 校验并作废一次性绑定码，返回可以绑定的用户 */
	async consumeBindCode(c, code, scope) {
		if (!CODE_RE.test(code)) return null;
		const key = BIND_PREFIX + code;
		const [rawUserId, ownFlag = '0'] = String((await c.env.kv.get(key)) || '').split(':');
		await c.env.kv.delete(key);
		const userId = Number(rawUserId);
		if (!userId) return null;
		// 绑定码只能在生成它的那个机器人里用
		if ((ownFlag === '1') !== scope.own || (scope.own && userId !== scope.ownerId)) return null;
		const user = await c.env.db.prepare('SELECT user_id AS userId, email FROM user WHERE user_id = ? AND is_del = 0 AND status = 0')
			.bind(userId).first();
		if (!user || !(await this.allowed(c, user.userId, user.email))) return null;
		return user;
	},

	/** 按钮回调。callback_data 只是提示，所有操作都会重新校验绑定关系 */
	async onCallback(c, bot, { query, chatId, site, origin, scope }) {
		const { t } = bot;
		const messageId = query.message.message_id;
		const [action, rawUserId, value, view] = String(query.data || '').split(':');
		const bindings = await this.chatBindings(c, chatId, scope);
		const target = bindings.find(item => String(item.userId) === rawUserId);

		if (action === 'noop') return bot.answer(query.id);

		if (action === 'status') {
			await bot.answer(query.id);
			if (!bindings.length) return bot.edit(messageId, { text: t.notBound(site), keyboard: siteButton(bot.lang, site, origin) });
			return bot.edit(messageId, statusView(bot.lang, site, bindings, origin));
		}

		if (action === 'latest' || action === 'latestr') {
			await bot.answer(query.id);
			if (!bindings.length) return bot.send({ text: t.notBound(site), keyboard: siteButton(bot.lang, site, origin) });
			const latest = await this.latest(c, bot.lang, bindings, origin);
			return action === 'latestr' ? bot.edit(messageId, latest) : bot.send(latest);
		}

		if (!target) return bot.answer(query.id, t.outdated);

		if (action === 'mode' && PUSH_MODES.includes(value)) {
			await this.setMode(c, target.userId, value);
			target.mode = value;
			await bot.answer(query.id, value === 'paused' && view === 'p' ? t.pausedToast : t.modeChanged(t.modeName[value]));
			if (view === 'p') {
				// 推送消息：保留「查看全文 / 复制验证码」，只替换推送方式那一行
				const rows = (query.message.reply_markup?.inline_keyboard || [])
					.filter(row => !row.some(button => String(button.callback_data || '').startsWith('mode:')));
				return bot.editKeyboard(messageId, [...rows, pushModeRow(bot.lang, target.userId, value)]);
			}
			return bot.edit(messageId, view === 'm' ? modeView(bot.lang, bindings) : statusView(bot.lang, site, bindings, origin));
		}

		if (action === 'unbind') {
			await bot.answer(query.id);
			return bot.edit(messageId, unbindConfirmView(bot.lang, target));
		}

		if (action === 'unbindok') {
			await this.unbind(c, target.userId);
			await bot.answer(query.id);
			return bot.edit(messageId, { text: t.unbindDone(target.email), keyboard: siteButton(bot.lang, site, origin) });
		}

		return bot.answer(query.id, t.outdated);
	},

	/** 这个 Chat 绑定的账号最近收到的邮件；没有权限的账号不显示 */
	async latest(c, lang, bindings, origin) {
		const allowed = [];
		for (const item of bindings) {
			if (await this.allowed(c, item.userId, item.email)) allowed.push(item.userId);
		}
		if (!allowed.length) return { text: botText(lang).noPerm };
		const { results: rows = [] } = await c.env.db.prepare(`SELECT email_id AS emailId, user_id AS userId, account_id AS accountId, subject, name, send_email AS sendEmail,
				code, create_time AS createTime
			FROM email WHERE user_id IN (${allowed.map(() => '?').join(',')}) AND type = ? AND is_del = ? AND status != ?
			ORDER BY email_id DESC LIMIT ${LATEST_LIMIT}`)
			.bind(...allowed, emailConst.type.RECEIVE, isDel.NORMAL, emailConst.status.SAVING).all();
		const { tgPreviewMinutes } = await settingService.query(c);
		const viewUrls = await Promise.all(rows.map(row => telegramPreviewUrl(c, origin, row, tgPreviewMinutes)));
		return latestView(lang, rows, viewUrls);
	},

	/** 新邮件到达后推送给收件人自己绑定的 Telegram */
	async notify(c, emailRow) {
		if (!emailRow?.userId || Number(emailRow.type) !== 0) return;
		const { tgBotToken: siteToken, tgBotStatus, tgChatId, customDomain, tgPreviewMinutes } = await settingService.query(c);
		await this.ensure(c);
		const row = await c.env.db.prepare(`SELECT t.chat_id AS chatId, t.mode, t.lang, t.own_bot AS ownBot, u.email
			FROM user_telegram t JOIN user u ON u.user_id = t.user_id
			WHERE t.user_id = ? AND u.is_del = 0 AND u.status = 0`).bind(emailRow.userId).first();
		if (!row || row.mode === 'paused') return;
		if (row.mode === 'code' && !emailRow.code) return;
		const tgBotToken = row.ownBot ? (await this.ownBot(c, emailRow.userId))?.token : siteToken;
		if (!tgBotToken) return;
		// 站点机器人：管理员的全站推送已经发到这个 Chat 时不再重复发送
		const adminChats = String(tgChatId || '').split(',').map(id => id.trim());
		if (!row.ownBot && tgBotStatus === settingConst.tgBotStatus.OPEN && adminChats.includes(String(row.chatId))) return;
		if (!(await this.allowed(c, emailRow.userId, row.email))) return;

		const lang = langOf(row.lang);
		const viewUrl = await telegramPreviewUrl(c, await this.knownOrigin(c, customDomain), emailRow, tgPreviewMinutes);
		const { text, keyboard } = pushMessage(lang, emailRow, { userId: emailRow.userId, mode: row.mode, viewUrl });
		try {
			await callBot(tgBotToken, 'sendMessage', {
				chat_id: row.chatId,
				text,
				parse_mode: 'HTML',
				link_preview_options: { is_disabled: true },
				reply_markup: { inline_keyboard: keyboard }
			});
		} catch (e) {
			console.error('个人 Telegram 推送失败：', e.message);
			// 用户屏蔽或删除了机器人：解除绑定，避免之后反复失败
			if (e.status === 403) {
				await c.env.db.prepare('DELETE FROM user_telegram WHERE user_id = ? AND chat_id = ?').bind(emailRow.userId, String(row.chatId)).run();
			}
		}
	}
};

export default userTelegramService;
