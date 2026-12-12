import { and, count, desc, lte, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import email from '../entity/email';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import userContext from '../security/user-context';
import fileUtils from '../utils/file-utils';
import jwtUtils from '../utils/jwt-utils';
import attService from './att-service';
import { cleanupMailSearch } from './mail-search';

const BATCH_SIZE = 95;
const previewRequired = () => new BizError(t('cleanupPreviewRequired'), 409);

// 只签署规范化条件和操作人的摘要，不在凭据中重复携带主题、地址等信息。
function cleanupKey(c, filters) {
	const input = JSON.stringify([userContext.getUserId(c), filters]);
	return fileUtils.getBuffHash(new TextEncoder().encode(input));
}

async function issuePreview(c, cleanup, count, maxEmailId) {
	const preview = await jwtUtils.generateToken(c, { cleanup, count, maxEmailId }, 600);
	return { count, maxEmailId, preview };
}

export async function previewBatchDelete(c, params) {
	const { conditions, filters } = cleanupMailSearch(params);
	// 同一语句读取数量和上限，确认期间到达的新邮件不会落入本次清理范围。
	const row = await orm(c).select({ count: count(), maxEmailId: sql`MAX(${email.emailId})` })
		.from(email).where(and(...conditions)).get();
	if (!row.count) return { count: 0, maxEmailId: 0, preview: '' };
	return issuePreview(c, await cleanupKey(c, filters), row.count, row.maxEmailId);
}

export async function batchDelete(c, params) {
	const { count, maxEmailId, preview, ...criteria } = params;
	const { conditions, filters } = cleanupMailSearch(criteria);
	const claim = typeof preview === 'string' && await jwtUtils.verifyToken(c, preview);
	if (!claim || !Number.isSafeInteger(claim.maxEmailId) || claim.maxEmailId <= 0
		|| String(claim.maxEmailId) !== String(maxEmailId) || String(claim.count) !== String(count)
		|| claim.cleanup !== await cleanupKey(c, filters)) throw previewRequired();

	const rows = await orm(c).select({ id: email.emailId }).from(email)
		.where(and(...conditions, lte(email.emailId, claim.maxEmailId)))
		.orderBy(desc(email.emailId)).limit(BATCH_SIZE + 1).all();
	if (rows.length > claim.count) throw previewRequired();
	if (!rows.length) return { deleted: 0, next: null };

	// 先选定有限个 ID，再原子删除这些邮件、星标和附件引用，绝不再按宽泛条件执行 DELETE。
	const ids = rows.slice(0, BATCH_SIZE).map(row => row.id);
	const placeholders = ids.map(() => '?').join(',');
	const db = c.env.db;
	const [attachments, , messages] = await db.batch([
		db.prepare(`DELETE FROM attachments WHERE email_id IN (${placeholders}) RETURNING key`).bind(...ids),
		db.prepare(`DELETE FROM star WHERE email_id IN (${placeholders})`).bind(...ids),
		db.prepare(`DELETE FROM email WHERE email_id IN (${placeholders})`).bind(...ids)
	]);

	// 相同文件可能被多封邮件引用，删完本批引用后再统一检查。
	const keys = new Set(attachments.results.map(item => item.key));
	if (keys.size) {
		try {
			const retained = await db.prepare('SELECT DISTINCT key FROM attachments WHERE key IN (SELECT value FROM json_each(?))')
				.bind(JSON.stringify([...keys])).all();
			for (const item of retained.results) keys.delete(item.key);
			if (keys.size) await attService.batchDelete(c, [...keys]);
		} catch (error) {
			console.error('删除附件文件失败：', error);
		}
	}

	const next = rows.length > BATCH_SIZE
		? await issuePreview(c, claim.cleanup, claim.count - ids.length, rows[BATCH_SIZE].id)
		: null;
	return { deleted: messages.meta.changes, next };
}
