import { or, sql } from 'drizzle-orm';
import email from '../entity/email';
import user from '../entity/user';
import { attConst, emailConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const attachment = sql`EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = ${email.emailId} AND a.type = ${attConst.type.ATT})`;
const code = sql`${email.code} != ''`;
const unread = sql`${email.unread} = 0`;
const adminFields = { subject: email.subject, sender: email.name, senderAddress: email.sendEmail, user: user.email, code: email.code };

// 标识符固定；用户输入（包括 LIKE 的通配符）一律作为字面量绑定。
const escapeLike = value => value.replace(/[!%_]/g, '!$&');

function matches(column, pattern) {
	return sql`${column} LIKE ${pattern} ESCAPE '!'`;
}

function contains(column, value) {
	return matches(column, `%${escapeLike(value)}%`);
}

function textPattern(value, mode) {
	const literal = escapeLike(value);
	if (mode === 'eq') return literal;
	if (mode === 'left') return `${literal}%`;
	return `%${literal}%`;
}

function validUtcTime(value) {
	if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
	const date = new Date(value.replace(' ', 'T') + 'Z');
	return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19).replace('T', ' ') === value;
}

// 预览与永久清理共用条件。拒绝未知字段或残缺日期，避免悄悄略过条件扩大范围。
export function cleanupMailSearch(params) {
	const fields = { sendName: email.name, subject: email.subject, sendEmail: email.sendEmail, toEmail: email.toEmail };
	const { type, startTime = '', endTime = '' } = params;
	const allowed = ['type', 'startTime', 'endTime', ...Object.keys(fields)];
	if (!['eq', 'left', 'include'].includes(type) || Object.keys(params).some(key =>
		!allowed.includes(key) || typeof params[key] !== 'string' || params[key].includes('\0')
	)) throw new BizError(t('invalidCleanupFilters'), 400);

	const filters = { type, startTime, endTime };
	const conditions = [];
	for (const [field, column] of Object.entries(fields)) {
		const value = params[field]?.trim();
		if (!value) continue;
		filters[field] = value;
		conditions.push(matches(column, textPattern(value, type)));
	}
	if (startTime || endTime) {
		if (!validUtcTime(startTime) || !validUtcTime(endTime) || startTime >= endTime) {
			throw new BizError(t('invalidCleanupDates'), 400);
		}
		conditions.push(sql`${email.createTime} >= ${startTime}`, sql`${email.createTime} < ${endTime}`);
	}
	if (!conditions.length) throw new BizError(t('invalidCleanupFilters'), 400);
	conditions.push(sql`${email.status} != ${emailConst.status.SAVING}`);
	return { conditions, filters };
}

// 发信的收件人是 JSON 数组，旧数据也可能用逗号或分号分隔。逐个地址匹配，排除显示名和 JSON 键名。
function recipientAddress(pattern) {
	const recipients = sql`CASE WHEN json_valid(${email.recipient}) THEN ${email.recipient}
		ELSE '[' || replace(json_quote(replace(${email.recipient}, ';', ',')), ',', '","') || ']' END`;
	const address = sql`trim(CASE WHEN r.type = 'object' THEN json_extract(r.value, '$.address') ELSE r.value END)`;
	return or(matches(email.toEmail, pattern), sql`(${email.type} = ${emailConst.type.SEND} AND EXISTS (
		SELECT 1 FROM json_each(${recipients}) AS r WHERE ${matches(address, pattern)}
	))`);
}

// 站内邮箱的收、发地址分别扫描窄索引。UNION 去重，避免同时命中时重复计数。
function mailboxAddress(pattern) {
	return sql`${email.emailId} IN (
		SELECT e.email_id FROM email AS e INDEXED BY idx_email_to_email_nocase WHERE e.to_email COLLATE NOCASE LIKE ${pattern} ESCAPE '!'
		UNION
		SELECT e.email_id FROM email AS e INDEXED BY idx_email_send_email_nocase WHERE e.send_email COLLATE NOCASE LIKE ${pattern} ESCAPE '!'
	)`;
}

/** 全部邮件：保留原有单字段和前缀查询，额外字段用 q.<field> 叠加。列表和总数共用条件。 */
export function adminMailSearch(params) {
	const conditions = [];
	const patternFor = field => {
		const value = (params.searchType === field ? params.text : params[`q.${field}`])?.trim();
		return value ? textPattern(value, params.textMatch) : '';
	};
	for (const [field, column] of Object.entries(adminFields)) {
		const pattern = patternFor(field);
		if (pattern) conditions.push(matches(column, pattern));
	}
	const any = patternFor('any');
	// 正文可能包含大段 HTML，只有明确选择正文时才扫描。
	if (any) conditions.push(or(matches(email.subject, any), matches(email.name, any),
		matches(email.sendEmail, any), matches(email.code, any), recipientAddress(any)));
	const to = patternFor('recipientAddress');
	if (to) conditions.push(recipientAddress(to));
	const body = patternFor('content');
	if (body) conditions.push(or(matches(email.text, body), matches(email.content, body)));
	const account = patternFor('account');
	if (account) conditions.push(mailboxAddress(account));
	if (Number(params.hasCode) === 1) conditions.push(code);
	if (Number(params.hasAttachment) === 1) conditions.push(attachment);
	if (params.type === 'unread') conditions.push(unread);

	if (params.userEmail) conditions.push(matches(user.email, escapeLike(params.userEmail) + '%'));
	if (params.accountEmail) conditions.push(mailboxAddress(escapeLike(params.accountEmail) + '%'));
	if (params.name) conditions.push(matches(email.name, escapeLike(params.name) + '%'));
	if (params.subject) conditions.push(matches(email.subject, escapeLike(params.subject) + '%'));
	return { conditions, needsUser: Boolean(params.userEmail || patternFor('user')) };
}

export function mailSearch(text, quick) {
	const conditions = [];
	if (quick === 'attachment') conditions.push(attachment);
	if (quick === 'code') conditions.push(code);
	if (quick === 'unread') conditions.push(unread);
	if (!text?.trim()) return conditions;
	const terms = text.trim().match(/(?:[^\s"]+|"[^"]*")+/g) || [];
	if (terms.length > 12 || text.length > 512) throw new BizError('Search: max 12 terms / 512 characters');
	for (const term of terms) {
		const match = /^(from|to|subject|body|code|is|has|after|before):(.+)$/i.exec(term);
		const field = match?.[1].toLowerCase();
		const value = (match?.[2] ?? term).replace(/^"|"$/g, '');
		if (!value) continue;
		switch (field) {
			case 'from': conditions.push(or(contains(email.sendEmail, value), contains(email.name, value))); break;
			case 'to': conditions.push(or(contains(email.toEmail, value), contains(email.recipient, value))); break;
			case 'subject': conditions.push(contains(email.subject, value)); break;
			case 'body': conditions.push(or(contains(email.text, value), contains(email.content, value))); break;
			case 'code': conditions.push(contains(email.code, value)); break;
			case 'after':
			case 'before': {
				const date = new Date(value + 'T00:00:00Z');
				if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
					throw new BizError('Invalid date: YYYY-MM-DD (UTC)');
				}
				conditions.push(field === 'after' ? sql`${email.createTime} >= ${value}` : sql`${email.createTime} < ${value}`);
				break;
			}
			case 'has':
				if (value === 'code') conditions.push(code);
				else if (value === 'attachment') conditions.push(attachment);
				else throw new BizError('has:code / has:attachment');
				break;
			case 'is':
				if (value === 'unread') conditions.push(unread);
				else if (value === 'read') conditions.push(sql`${email.unread} = 1`);
				else throw new BizError('is:read / is:unread');
				break;
			default:
				conditions.push(or(contains(email.subject, value), contains(email.name, value),
					contains(email.sendEmail, value), contains(email.code, value), contains(email.text, value),
					contains(email.content, value)));
		}
	}
	return conditions;
}
