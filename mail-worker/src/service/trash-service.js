import { emailConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import jwtUtils from '../utils/jwt-utils';
import attService from './att-service';
import settingService from './setting-service';
import translateCacheService from './translate-cache-service';

const BATCH = 95;
const MAX_CLEANUP_BATCHES = 10;
const DAY_MS = 86400_000;
const ready = new WeakMap();

const OWNER = `JOIN account a ON a.account_id = e.account_id AND a.user_id = e.user_id
	JOIN user u ON u.user_id = e.user_id`;
// ?1 为会话用户，?2 为本次操作的 UTC 毫秒。列表、详情和写操作使用同一套可见性约束。
const AVAILABLE = `u.is_del = 0 AND u.status = 0 AND a.is_del = 0
	AND (a.expire_time IS NULL OR a.expire_time > datetime(?2 / 1000, 'unixepoch'))
	AND e.type IN (0, 1) AND e.status NOT IN (${emailConst.status.SAVING}, ${emailConst.status.NOONE})`;
export const TRASH_FROM = `FROM email_trash t JOIN email e
	ON e.email_id = t.email_id AND e.user_id = t.user_id AND e.account_id = t.account_id
	${OWNER}`;
export const TRASH_ACTIVE = `t.user_id = ?1 AND t.expires_at > ?2 AND e.is_del = 1 AND ${AVAILABLE}`;

// 老站 is_del=1 没有删除时间，不回填。每次重新移入产生新 trash_id，过期操作不能命中新一代记录。
async function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		const schema = [
			`CREATE TABLE IF NOT EXISTS email_trash (
				trash_id INTEGER PRIMARY KEY AUTOINCREMENT,
				email_id INTEGER NOT NULL UNIQUE,
				account_id INTEGER NOT NULL,
				user_id INTEGER NOT NULL,
				deleted_at INTEGER NOT NULL,
				expires_at INTEGER NOT NULL
			)`,
			'CREATE INDEX IF NOT EXISTS idx_email_trash_user ON email_trash(user_id, trash_id)',
			'CREATE INDEX IF NOT EXISTS idx_email_trash_account ON email_trash(user_id, account_id, trash_id)',
			'CREATE INDEX IF NOT EXISTS idx_email_trash_expiry ON email_trash(expires_at, trash_id)',
			'CREATE INDEX IF NOT EXISTS idx_attachments_key_email ON attachments(key, email_id)',
			`CREATE TABLE IF NOT EXISTS mail_object_gc (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				key TEXT NOT NULL UNIQUE,
				retry_at INTEGER NOT NULL DEFAULT 0
			)`,
			'CREATE INDEX IF NOT EXISTS idx_mail_object_gc_due ON mail_object_gc(retry_at, id)',
			`CREATE TRIGGER IF NOT EXISTS email_trash_enter AFTER INSERT ON email_trash BEGIN
				UPDATE email SET is_del = 1 WHERE email_id = NEW.email_id;
			END`,
			`CREATE TRIGGER IF NOT EXISTS email_trash_leave AFTER UPDATE OF is_del ON email
				WHEN NEW.is_del = 0 AND OLD.is_del = 1 BEGIN
				DELETE FROM email_trash WHERE email_id = NEW.email_id;
			END`,
			// 最后一个引用被移除时才入队。和邮件删除同一事务，数据库回滚时不会误删对象。
			`CREATE TRIGGER IF NOT EXISTS email_purge_related AFTER DELETE ON email BEGIN
				INSERT OR REPLACE INTO mail_object_gc(key)
					SELECT DISTINCT f.key FROM attachments f WHERE f.email_id = OLD.email_id
					AND NOT EXISTS (SELECT 1 FROM attachments other WHERE other.key = f.key AND other.email_id <> OLD.email_id);
				DELETE FROM attachments WHERE email_id = OLD.email_id;
				DELETE FROM star WHERE email_id = OLD.email_id;
				DELETE FROM translate_cache WHERE email_id = OLD.email_id;
				DELETE FROM email_trash WHERE email_id = OLD.email_id;
			END`
		];
		const pending = translateCacheService.ensure(c)
			.then(() => db.batch(schema.map(sql => db.prepare(sql))))
			.catch(error => {
				ready.delete(db);
				throw error;
			});
		ready.set(db, pending);
	}
	await ready.get(db);
}

// 先领取任务，再检查是否出现新的引用。未收到存储成功响应的任务留在 D1，后续定时任务可重试。
// 仅按本次领取的自增 ID 确认，避免并发删除相同 key 时把新任务一起移除。
async function collectObjects(c) {
	const db = c.env.db;
	try {
		const now = Date.now();
		const { results } = await db.prepare(`UPDATE mail_object_gc SET retry_at = ?
			WHERE id IN (SELECT id FROM mail_object_gc WHERE retry_at <= ? ORDER BY retry_at, id LIMIT ${BATCH})
			RETURNING id, key`).bind(now + 300_000, now).all();
		if (!results.length) return 0;
		const ids = JSON.stringify(results.map(row => row.id));
		const unused = await db.prepare(`SELECT key FROM mail_object_gc WHERE id IN (SELECT value FROM json_each(?))
			AND NOT EXISTS (SELECT 1 FROM attachments WHERE attachments.key = mail_object_gc.key)`).bind(ids).all();
		if (unused.results.length) await attService.batchDelete(c, unused.results.map(row => row.key));
		await db.prepare('DELETE FROM mail_object_gc WHERE id IN (SELECT value FROM json_each(?))').bind(ids).run();
		return results.length;
	} catch (error) {
		console.error('清理邮件附件失败，保留任务等待重试', error);
		return 0;
	}
}

async function deleteRows(c, where, args) {
	const { results } = await c.env.db.prepare('DELETE FROM email WHERE ' + where + ' RETURNING email_id')
		.bind(...args).all();
	return results.map(row => row.email_id);
}

// 条件由内部调用处固定，所有外部值只通过参数绑定。删除范围在写入时复核，无先查后删的间隙。
export async function purgeMail(c, where, args, returnIds = true) {
	await ensure(c);
	if (!returnIds) {
		await c.env.db.prepare('DELETE FROM email WHERE ' + where).bind(...args).run();
		await collectObjects(c);
		return;
	}
	const ids = await deleteRows(c, where, args);
	if (ids.length) await collectObjects(c);
	return ids;
}

const validId = id => Number.isSafeInteger(id) && id > 0;
function packIds(ids) {
	if (!Array.isArray(ids) || !ids.length || ids.length > BATCH || !ids.every(validId)) {
		throw new BizError(t('invalidTrashIds'), 400);
	}
	return JSON.stringify([...new Set(ids)]);
}

async function move(c, emailIds, userId) {
	const ids = packIds(emailIds);
	const [, settings] = await Promise.all([ensure(c), settingService.query(c)]);
	const days = Number(settings.trashRetentionDays);
	const retention = Number.isInteger(days) && days >= 1 && days <= 3650 ? days : 30;
	const now = Date.now();
	const { results } = await c.env.db.prepare(`INSERT INTO email_trash(email_id, account_id, user_id, deleted_at, expires_at)
		SELECT e.email_id, e.account_id, e.user_id, ?2, ?3
		FROM email e ${OWNER}
		WHERE e.user_id = ?1 AND e.is_del = 0 AND ${AVAILABLE}
			AND e.email_id IN (SELECT value FROM json_each(?4))
		ON CONFLICT(email_id) DO NOTHING
		RETURNING email_id AS emailId, trash_id AS trashId, deleted_at AS deletedAt,
			min(expires_at, coalesce((SELECT unixepoch(a.expire_time) * 1000 FROM account a
				WHERE a.account_id = email_trash.account_id), expires_at)) AS expiresAt`)
		.bind(userId, now, now + retention * DAY_MS, ids).all();
	return { moved: results };
}

const MATCH = `email_id IN (SELECT e.email_id ${TRASH_FROM}
	WHERE ${TRASH_ACTIVE} AND t.trash_id IN (SELECT value FROM json_each(?3)))`;

async function restore(c, trashIds, userId) {
	const ids = packIds(trashIds);
	await ensure(c);
	const { results } = await c.env.db.prepare(`UPDATE email SET is_del = 0 WHERE ${MATCH} RETURNING email_id`)
		.bind(userId, Date.now(), ids).all();
	return { restored: results.map(row => row.email_id) };
}

async function purge(c, trashIds, userId) {
	const ids = packIds(trashIds);
	await ensure(c);
	return { deleted: await purgeMail(c, MATCH, [userId, Date.now(), ids]) };
}

// 令牌固定本批的回收记录和下一批上界。重复提交同一令牌不会额外删除一批，重新移入的邮件 ID 更大。
async function issuePreview(c, userId, count, rows) {
	if (!count) return { count: 0, preview: '' };
	const trashIds = rows.map(row => row.trash_id);
	const preview = await jwtUtils.generateToken(c, { action: 'empty-trash', userId, count, trashIds }, 600);
	return { count, preview };
}

async function previewEmpty(c, userId) {
	await ensure(c);
	const db = c.env.db;
	const args = [userId, Date.now()];
	const scope = `${TRASH_FROM} WHERE ${TRASH_ACTIVE}`;
	const [total, rows] = await db.batch([
		db.prepare(`SELECT count(*) AS n ${scope}`).bind(...args),
		db.prepare(`SELECT t.trash_id ${scope} ORDER BY t.trash_id DESC LIMIT ${BATCH}`).bind(...args)
	]);
	return issuePreview(c, userId, total.results[0].n, rows.results);
}

async function empty(c, preview, userId) {
	const claim = typeof preview === 'string' && await jwtUtils.verifyToken(c, preview);
	if (!claim || claim.action !== 'empty-trash' || claim.userId !== userId || !validId(claim.count)
		|| !Array.isArray(claim.trashIds) || claim.trashIds.length !== Math.min(claim.count, BATCH)) {
		throw new BizError(t('cleanupPreviewRequired'), 409);
	}
	const { deleted } = await purge(c, claim.trashIds, userId);
	const remaining = claim.count - claim.trashIds.length;
	if (!remaining) return { deleted: deleted.length, next: null };
	// 仅首批统计总数，后续批次严格递减上界及剩余额度，避免大回收站重复全表计数。
	const { results } = await c.env.db.prepare(`SELECT t.trash_id ${TRASH_FROM}
		WHERE ${TRASH_ACTIVE} AND t.trash_id < ?3 ORDER BY t.trash_id DESC LIMIT ?4`)
		.bind(userId, Date.now(), claim.trashIds.at(-1), Math.min(remaining, BATCH)).all();
	const next = await issuePreview(c, userId, results.length < BATCH ? results.length : remaining, results);
	return { deleted: deleted.length, next: next.preview || null };
}

// 即使用户或邮箱被软删除也要按期清理。仅删除归属仍吻合、仍是软删除状态的邮件。
async function cleanup(c) {
	await ensure(c);
	const now = Date.now();
	const where = `email_id IN (
		SELECT t.email_id FROM email_trash t JOIN email e
		ON t.email_id = e.email_id AND t.user_id = e.user_id AND t.account_id = e.account_id
		WHERE t.expires_at <= ? AND e.is_del = 1 ORDER BY t.expires_at, t.trash_id LIMIT ${BATCH})`;
	let deleted = 0;
	for (let i = 0; i < MAX_CLEANUP_BATCHES; i++) {
		const ids = await deleteRows(c, where, [now]);
		deleted += ids.length;
		if (ids.length < BATCH) break;
	}
	// 附件重试独立于本次到期数量，限制每轮最多处理的批数，给后续定时任务留出预算。
	for (let i = 0; i < MAX_CLEANUP_BATCHES; i++) {
		if (await collectObjects(c) < BATCH) break;
	}
	return deleted;
}

export default { ensure, move, restore, purge, previewEmpty, empty, cleanup };
