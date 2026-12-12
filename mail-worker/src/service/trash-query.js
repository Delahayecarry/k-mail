import { attConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { summarize } from './mail-summary';
import trashService, { TRASH_ACTIVE, TRASH_FROM } from './trash-service';

const invalid = () => new BizError(t('invalidTrashQuery'), 400);
function positiveId(value) {
	const id = Number(value);
	if (!Number.isSafeInteger(id) || id <= 0) throw invalid();
	return id;
}

// 只从当前用户有效的回收记录读取。临时邮箱的实际销毁期限可能比邮件更早。
const columns = `t.trash_id AS trashId, t.deleted_at AS deletedAt,
	CASE WHEN a.expire_time IS NULL THEN t.expires_at
		ELSE min(t.expires_at, unixepoch(a.expire_time) * 1000) END AS expiresAt,
	a.email AS accountEmail, e.email_id AS emailId, e.user_id AS userId, e.account_id AS accountId,
	e.send_email AS sendEmail, e.sender_email AS senderEmail, e.name, e.subject, e.code,
	e.recipient, e.cc, e.bcc, e.to_email AS toEmail, e.to_name AS toName, e.type, e.status,
	e.message, e.unread, e.create_time AS createTime,
	EXISTS (SELECT 1 FROM star s WHERE s.email_id = e.email_id AND s.user_id = t.user_id) AS isStar`;
const ownedAttachment = `f.email_id = e.email_id AND f.user_id = e.user_id
	AND f.account_id = e.account_id AND f.type = ${attConst.type.ATT}`;

export async function trashList(c, params, userId) {
	const size = Math.min(50, positiveId(params.size ?? 30));
	const before = params.before == null ? null : positiveId(params.before);
	const conditions = [TRASH_ACTIVE];
	const args = [userId, Date.now()];
	if (params.accountId != null) {
		conditions.push('t.account_id = ?');
		args.push(positiveId(params.accountId));
	}
	if (params.type != null) {
		if (!['0', '1'].includes(String(params.type))) throw invalid();
		conditions.push('e.type = ?');
		args.push(Number(params.type));
	}
	const query = params.text?.trim();
	if (query) {
		if (query.length > 512) throw invalid();
		const pattern = '%' + query.replace(/[!_%]/g, '!$&') + '%';
		const fields = ['subject', 'send_email', 'sender_email', 'name', 'to_email', 'to_name',
			'recipient', 'cc', 'bcc', 'text', 'content'];
		conditions.push('(' + fields.map(field => `e.${field} LIKE ? ESCAPE '!'`).join(' OR ') + ')');
		args.push(...fields.map(() => pattern));
	}
	await trashService.ensure(c);
	const db = c.env.db;
	const scope = `${TRASH_FROM} WHERE ${conditions.join(' AND ')}`;
	const [count, page] = await db.batch([
		db.prepare(`SELECT count(*) AS total ${scope}`).bind(...args),
		db.prepare(`SELECT ${columns}, substr(e.text, 1, 1025) AS text,
			CASE WHEN trim(substr(e.text, 1, 1025)) != '' THEN NULL
				ELSE substr(e.content, max(1, instr(e.content, '<body')), 3072) END AS content,
			(SELECT count(*) FROM attachments f WHERE ${ownedAttachment}) AS attCount
			${scope} ${before ? 'AND t.trash_id < ?' : ''}
			ORDER BY t.trash_id DESC LIMIT ?`).bind(...args, ...(before ? [before] : []), size + 1)
	]);
	return { list: summarize(page.results.slice(0, size)), total: count.results[0].total, hasMore: page.results.length > size };
}

export async function trashDetail(c, trashId, userId) {
	const args = [userId, Date.now(), positiveId(trashId)];
	await trashService.ensure(c);
	const db = c.env.db;
	const where = `WHERE ${TRASH_ACTIVE} AND t.trash_id = ?`;
	const [messages, files] = await db.batch([
		db.prepare(`SELECT ${columns}, e.content, e.text ${TRASH_FROM} ${where}`).bind(...args),
		db.prepare(`SELECT f.att_id AS attId, f.key, f.filename, f.size, f.mime_type AS mimeType
			${TRASH_FROM} JOIN attachments f ON ${ownedAttachment} ${where} ORDER BY f.att_id`).bind(...args)
	]);
	const row = messages.results[0];
	if (!row) throw new BizError(t('trashNotFound'), 404);
	return { ...row, attList: files.results };
}
