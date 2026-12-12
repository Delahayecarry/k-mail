import orm from '../entity/orm';
import { star } from '../entity/star';
import emailService from './email-service';
import BizError from '../error/biz-error';
import { and, desc, eq, lt, sql, inArray } from 'drizzle-orm';
import email from '../entity/email';
import { emailListColumns, emailBriefColumns } from '../lib/email-list-columns';
import { isDel } from '../const/entity-const';
import { summaryColumns, summarizePage } from './mail-summary';
import { mailSearch } from './mail-search';
import { t } from '../i18n/i18n'
const starService = {

	async add(c, params, userId) {
		const { emailId } = params;
		// 与移入回收站并发时也只操作正常邮件。
		const result = await c.env.db.prepare(`INSERT INTO star(user_id, email_id)
			SELECT e.user_id, e.email_id FROM email e
			WHERE e.user_id = ? AND e.email_id = ? AND e.is_del = 0
			AND NOT EXISTS (SELECT 1 FROM star s WHERE s.user_id = e.user_id AND s.email_id = e.email_id)`)
			.bind(userId, emailId).run();
		if (!result.meta.changes && (await emailService.selectById(c, emailId))?.userId !== userId) {
			throw new BizError(t('starNotExistEmail'));
		}
	},

	async cancel(c, params, userId) {
		const { emailId } = params;
		await orm(c).delete(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId),
				sql`EXISTS (SELECT 1 FROM email e WHERE e.email_id = ${star.emailId}
					AND e.user_id = ${userId} AND e.is_del = 0)`))
			.run();
	},

	async list(c, params, userId) {
		let { emailId, size, full } = params;
		emailId = Number(emailId) || 0;
		size = Number(size);
		full = Number(full) === 1;
		const summary = Number(params.summary) === 1;
		if (summary) size = Number.isInteger(size) && size > 0 ? Math.min(size, 50) : 30;
		const columns = summary ? summaryColumns : full ? emailListColumns : emailBriefColumns;
		const filters = [
			eq(star.userId, userId),
			eq(email.userId, userId),
			eq(email.isDel, isDel.NORMAL),
			...mailSearch(params.searchType === 'advanced' ? params.text : '', params.quick)
		];
		if (summary && params.searchType !== 'advanced' && params.text?.trim()) {
			filters.push(sql`${email.subject} COLLATE NOCASE LIKE ${'%' + params.text.trim() + '%'}`);
		}

		const list = await orm(c).select({
			isStar: sql`1`.as('isStar'),
			starId: star.starId,
			...columns
		}).from(star)
			.leftJoin(email, eq(email.emailId, star.emailId))
			.where(and(...filters, emailId ? lt(star.emailId, emailId) : undefined))
			.orderBy(desc(star.emailId))
			.limit(size)
			.all();

		if (summary) {
			await summarizePage(c, list);
		} else if (full) {
			await emailService.emailAddAtt(c, list);
		} else {
			list.forEach(emailRow => {
				emailRow.listText = emailService.toListText(emailRow);
				delete emailRow.text;
				delete emailRow.content;
			});
		}

		if (summary && !emailId) {
			if (list.length < size) return { list, total: list.length };
			const { total } = await orm(c).select({ total: sql`count(*)` }).from(star)
				.innerJoin(email, eq(email.emailId, star.emailId)).where(and(...filters)).get();
			return { list, total };
		}
		return { list };
	},
	async removeByEmailIds(c, emailIds) {
		await orm(c).delete(star).where(inArray(star.emailId, emailIds)).run();
	},

	async removeByUserIds(c, userIds) {
		await orm(c).delete(star).where(inArray(star.userId, userIds)).run();
	}
};

export default starService;
