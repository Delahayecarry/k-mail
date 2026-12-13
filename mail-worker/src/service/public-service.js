import { and, asc, desc, eq, sql } from 'drizzle-orm';
import email from '../entity/email';
import orm from '../entity/orm';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import addUser from './public-add-user';

function invalidRequest() {
	return new BizError(t('invalidRequest'), 400);
}

function pageNumber(value) {
	if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
	if (!Number.isSafeInteger(value) || value <= 0) throw invalidRequest();
	return value;
}

async function emailList(c, params) {
	if (!params || typeof params !== 'object' || Array.isArray(params)) throw invalidRequest();
	const size = pageNumber(params.size ?? 20);
	const offset = (pageNumber(params.num ?? 1) - 1) * size;
	if (size > 50 || !Number.isSafeInteger(offset)) throw invalidRequest();

	const conditions = [];
	for (const [column, value] of [
		[email.toEmail, params.toEmail], [email.sendEmail, params.sendEmail], [email.name, params.sendName],
		[email.subject, params.subject], [email.content, params.content]
	]) {
		if (value == null || value === '') continue;
		if (typeof value !== 'string') throw invalidRequest();
		conditions.push(sql`${column} COLLATE NOCASE LIKE ${value}`);
	}

	for (const [column, value] of [[email.type, params.type], [email.isDel, params.isDel]]) {
		if (value == null || value === '') continue;
		if (![0, 1, '0', '1'].includes(value)) throw invalidRequest();
		conditions.push(eq(column, Number(value)));
	}

	return orm(c).select({
		emailId: email.emailId,
		sendEmail: email.sendEmail,
		sendName: email.name,
		subject: email.subject,
		toEmail: email.toEmail,
		toName: email.toName,
		type: email.type,
		createTime: email.createTime,
		content: email.content,
		text: email.text,
		isDel: email.isDel,
	}).from(email).where(and(...conditions))
		.orderBy(params.timeSort === 'asc' ? asc(email.emailId) : desc(email.emailId))
		.limit(size).offset(offset);
}

export default { addUser, emailList };
