import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import permService from './perm-service';
import securityRateLimit from './security-rate-limit-service';
import emailUtils from '../utils/email-utils';
import { EMAIL_LIST_TEXT_LEN } from '../lib/email-list-columns';
import proxyService from './proxy-service';

const MAX_HOURS = 168;
const MAX_ACTIVE_LINKS = 10;
const PAGE_SIZE = 20;

// 每个 D1 实例只建一次表；失败后清掉缓存，下次请求重试。
const ready = new WeakMap();

// 链接有效：未撤销、未到期、邮箱和所属用户仍正常、临时邮箱未过期。
const ACTIVE = `s.revoked_at IS NULL AND s.expires_at > ?
	AND a.is_del = 0 AND a.user_id = s.user_id
	AND (a.expire_time IS NULL OR a.expire_time > datetime('now'))
	AND u.is_del = 0 AND u.status = 0`;
const JOINS = `FROM mail_share s
	JOIN account a ON a.account_id = s.account_id
	JOIN user u ON u.user_id = s.user_id`;
// 只看分享创建之后进来的收件，不含发件和已删除邮件。
const MAIL_JOINS = `${JOINS} JOIN email e ON e.account_id = s.account_id AND e.user_id = s.user_id`;
const MAIL_SCOPE = `e.email_id > s.cutoff_email_id AND e.is_del = 0 AND e.type = 0`;

const TOKEN_RE = /^[a-f0-9]{64}$/;

const toHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const hashToken = async token => toHex(new Uint8Array(
	await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
const isId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const unavailable = () => new BizError(t('shareUnavailable'), 404);

const mailShareService = {

	async ensure(c) {
		const db = c.env.db;
		if (!ready.has(db)) {
			const statements = [
				`CREATE TABLE IF NOT EXISTS mail_share (
					share_id TEXT PRIMARY KEY,
					token_hash TEXT NOT NULL UNIQUE,
					account_id INTEGER NOT NULL,
					user_id INTEGER NOT NULL,
					created_at INTEGER NOT NULL,
					expires_at INTEGER NOT NULL,
					cutoff_email_id INTEGER NOT NULL,
					revoked_at INTEGER
				)`,
				`CREATE INDEX IF NOT EXISTS idx_mail_share_owner ON mail_share(user_id, account_id, expires_at)`,
				`CREATE INDEX IF NOT EXISTS idx_mail_share_expiry ON mail_share(expires_at)`,
				// 邮箱被删除或换了主人、用户被封禁或删除时，立即撤销其链接；之后恢复也不会让旧链接复活。
				`CREATE TRIGGER IF NOT EXISTS mail_share_account_changed AFTER UPDATE OF user_id, is_del ON account
					WHEN NEW.user_id <> OLD.user_id OR NEW.is_del <> 0 BEGIN
					UPDATE mail_share SET revoked_at = unixepoch() * 1000 WHERE account_id = OLD.account_id AND revoked_at IS NULL;
				END`,
				`CREATE TRIGGER IF NOT EXISTS mail_share_user_disabled AFTER UPDATE OF status, is_del ON user
					WHEN NEW.status <> 0 OR NEW.is_del <> 0 BEGIN
					UPDATE mail_share SET revoked_at = unixepoch() * 1000 WHERE user_id = OLD.user_id AND revoked_at IS NULL;
				END`,
			];
			const pending = db.batch(statements.map(sql => db.prepare(sql))).catch(error => {
				ready.delete(db);
				throw error;
			});
			ready.set(db, pending);
		}
		await ready.get(db);
	},

	async ownedAccount(c, accountId, userId) {
		if (!isId(accountId)) throw new BizError(t('noUserAccount'));
		const row = await c.env.db.prepare(`SELECT a.account_id AS accountId, a.email, a.expire_time AS expireTime
			FROM account a JOIN user u ON u.user_id = a.user_id
			WHERE a.account_id = ? AND a.user_id = ? AND a.is_del = 0 AND u.is_del = 0 AND u.status = 0`)
			.bind(Number(accountId), userId).first();
		if (!row) throw new BizError(t('noUserAccount'));
		return row;
	},

	async create(c, params, userId) {
		const { accountId } = params;
		const hours = Number(params.hours);
		if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) {
			throw new BizError(t('shareHoursInvalid'));
		}

		await this.ownedAccount(c, accountId, userId);
		await securityRateLimit.consume(c, 'mail-share-create', String(userId), 20, 3600);
		await this.ensure(c);

		const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
		const shareId = crypto.randomUUID();
		const now = Date.now();
		const expiresAt = now + hours * 3600_000;

		// 起点取全局最大 email_id：之前到达的邮件都不在分享范围内。数量上限与插入在同一条语句里判断，避免并发越限。
		const row = await c.env.db.prepare(`INSERT INTO mail_share
			(share_id, token_hash, account_id, user_id, created_at, expires_at, cutoff_email_id)
			SELECT ?, ?, a.account_id, a.user_id, ?, ?, COALESCE((SELECT MAX(email_id) FROM email), 0)
			FROM account a JOIN user u ON u.user_id = a.user_id
			WHERE a.account_id = ? AND a.user_id = ? AND a.is_del = 0 AND u.is_del = 0 AND u.status = 0
			AND (SELECT COUNT(*) FROM mail_share WHERE user_id = ? AND expires_at > ? AND revoked_at IS NULL) < ?
			RETURNING share_id`)
			.bind(shareId, await hashToken(token), now, expiresAt, Number(accountId), userId, userId, now, MAX_ACTIVE_LINKS)
			.first();

		if (!row) throw new BizError(t('shareLimit', { msg: MAX_ACTIVE_LINKS }));

		// 明文 token 只在这里返回一次，库里只存哈希。
		return { shareId, token, createdAt: now, expiresAt };
	},

	async list(c, params, userId) {
		await this.ownedAccount(c, params.accountId, userId);
		await this.ensure(c);
		const { results } = await c.env.db.prepare(`SELECT share_id AS shareId, created_at AS createdAt, expires_at AS expiresAt
			FROM mail_share WHERE account_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?
			ORDER BY created_at DESC LIMIT ?`)
			.bind(Number(params.accountId), userId, Date.now(), MAX_ACTIVE_LINKS).all();
		return results;
	},

	async revoke(c, params, userId) {
		const { shareId } = params;
		if (typeof shareId !== 'string' || !shareId || shareId.length > 64) throw unavailable();
		await this.ensure(c);
		await c.env.db.prepare('UPDATE mail_share SET revoked_at = ? WHERE share_id = ? AND user_id = ? AND revoked_at IS NULL')
			.bind(Date.now(), shareId, userId).run();
	},

	async cleanup(c) {
		await this.ensure(c);
		const dayAgo = Date.now() - 86400_000;
		await c.env.db.prepare('DELETE FROM mail_share WHERE expires_at <= ? OR revoked_at <= ?').bind(dayAgo, dayAgo).run();
	},

	// 访客每次请求都重新校验：链接、邮箱、用户状态，以及分享者是否仍有分享权限。
	async authorize(c, token) {
		await securityRateLimit.consume(c, 'mail-share-read-ip', c.req.header('CF-Connecting-IP') || 'unknown', 120, 60);
		if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw unavailable();
		await this.ensure(c);

		const digest = await hashToken(token);
		const link = await c.env.db.prepare(`SELECT a.email, a.expire_time AS accountExpireTime, u.email AS ownerEmail,
			s.share_id AS shareId, s.user_id AS userId, s.account_id AS accountId, s.created_at AS createdAt, s.expires_at AS expiresAt
			${JOINS} WHERE s.token_hash = ? AND ${ACTIVE}`).bind(digest, Date.now()).first();
		if (!link) throw unavailable();

		if (link.ownerEmail !== c.env.admin) {
			const permKeys = await permService.userPermKeys(c, link.userId);
			if (!permKeys.includes('account:share')) throw unavailable();
		}

		// 临时邮箱比链接先到期时，以邮箱到期时间为准。
		let expiresAt = link.expiresAt;
		if (link.accountExpireTime) {
			const accountExpireAt = Date.parse(link.accountExpireTime.replace(' ', 'T') + 'Z');
			if (Number.isFinite(accountExpireAt)) expiresAt = Math.min(expiresAt, accountExpireAt);
		}

		return { digest, email: link.email, createdAt: link.createdAt, expiresAt,
			shareId: link.shareId, userId: link.userId, accountId: link.accountId };
	},

	async read(c, params) {
		const { token, before, after } = params || {};
		const { digest, email, createdAt, expiresAt } = await this.authorize(c, token);

		if (before != null && !isId(before)) throw unavailable();
		if (after != null && after !== 0 && !isId(after)) throw unavailable();

		const cursor = after != null
			? { sql: 'AND e.email_id > ?', value: Number(after) }
			: { sql: 'AND e.email_id < ?', value: before == null ? Number.MAX_SAFE_INTEGER : Number(before) };

		// 每次查询都带上链接有效条件，撤销与读取并发时也不会漏出邮件。
		// 有纯文本就只取开头一段做摘要，没有才读 HTML 正文。
		const { results } = await c.env.db.prepare(`SELECT e.email_id AS emailId, e.name, e.send_email AS sendEmail,
			e.subject, e.code, e.to_email AS toEmail, e.create_time AS createTime,
			substr(COALESCE(e.text, ''), 1, ?) AS text,
			CASE WHEN trim(COALESCE(e.text, '')) != '' THEN NULL ELSE e.content END AS content
			${MAIL_JOINS} WHERE s.token_hash = ? AND ${ACTIVE} AND ${MAIL_SCOPE} ${cursor.sql}
			ORDER BY e.email_id DESC LIMIT ?`)
			.bind(EMAIL_LIST_TEXT_LEN * 2, digest, Date.now(), cursor.value, PAGE_SIZE + 1).all();

		const hasMore = results.length > PAGE_SIZE;
		if (hasMore) results.pop();

		for (const item of results) {
			const raw = emailUtils.formatText(emailUtils.decodeEntities(item.text)) || emailUtils.htmlToListText(item.content);
			item.listText = raw.replace(/\s+/g, ' ').trim().slice(0, EMAIL_LIST_TEXT_LEN);
			delete item.text;
			delete item.content;
		}

		return {
			email,
			createdAt,
			expiresAt,
			list: results,
			hasMore,
			nextCursor: hasMore ? results[results.length - 1].emailId : null,
		};
	},

	async content(c, params) {
		const { token, emailId } = params || {};
		const { digest, shareId, userId, accountId, expiresAt } = await this.authorize(c, token);
		if (!isId(emailId)) throw unavailable();

		const message = await c.env.db.prepare(`SELECT e.email_id AS emailId, e.name, e.send_email AS sendEmail,
			e.subject, e.code, e.to_email AS toEmail, e.create_time AS createTime, e.content, e.text
			${MAIL_JOINS} WHERE s.token_hash = ? AND ${ACTIVE} AND ${MAIL_SCOPE} AND e.email_id = ?`)
			.bind(digest, Date.now(), Number(emailId)).first();
		if (!message) throw unavailable();

		const { results: attList } = await c.env.db.prepare(`SELECT att_id AS attId, filename, key, size
			FROM attachments WHERE email_id = ? AND type = 0 ORDER BY att_id`)
			.bind(message.emailId).all();

		const detail = { ...message, userId, accountId };
		await proxyService.attachImages(c, detail, { shareId, expiresAt });
		return { ...message, attList, remoteImages: detail.remoteImages };
	},

	// 访客翻译：与 content 相同的校验，只取翻译需要的字段
	async translateSource(c, params) {
		const { token, emailId } = params || {};
		const { digest } = await this.authorize(c, token);
		if (!isId(emailId)) throw unavailable();

		const message = await c.env.db.prepare(`SELECT e.email_id AS emailId, e.subject, e.content, e.text
			${MAIL_JOINS} WHERE s.token_hash = ? AND ${ACTIVE} AND ${MAIL_SCOPE} AND e.email_id = ?`)
			.bind(digest, Date.now(), Number(emailId)).first();
		if (!message) throw unavailable();
		return message;
	},
};

export default mailShareService;
