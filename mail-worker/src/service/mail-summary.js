import { inArray, sql } from 'drizzle-orm';
import { Parser } from 'htmlparser2';
import { extractAnchorActionLink, extractTextActionLink, hasActionIntent } from '../../../shared/action-link';
import email from '../entity/email';
import orm from '../entity/orm';
import { attConst } from '../const/entity-const';
import emailUtils from '../utils/email-utils';
import { EMAIL_LIST_TEXT_LEN, emailBriefColumns } from '../lib/email-list-columns';

const TEXT_LIMIT = 1024;
const HTML_LIMIT = 3072;
const LINK_LIMIT = 12;
const MAX_PREVIEW_URL = 4096;
const EXTENDED_TEXT = 4096;
const EXTENDED_HTML = 16384;
const textPrefix = sql`substr(${email.text}, 1, ${TEXT_LIMIT + 1})`;
const bodyStart = sql`max(1, instr(${email.content}, '<body'))`;

// 控制 D1 到 Worker 的单页大小；详情仍使用完整正文。计数走既有 (email_id, type) 索引。
export const summaryColumns = {
	...emailBriefColumns,
	accountId: email.accountId,
	userId: email.userId,
	text: textPrefix.as('text'),
	content: sql`CASE WHEN trim(${textPrefix}, ' ' || char(9,10,13)) != ''
		AND (${email.type} = 1 OR ${textPrefix} LIKE '%https://%' OR ${textPrefix} LIKE '%http://%')
		THEN NULL ELSE substr(${email.content}, ${bodyStart}, ${HTML_LIMIT}) END`.as('content'),
	attCount: sql`(SELECT count(*) FROM attachments a WHERE a.email_id = ${email.emailId} AND a.type = ${attConst.type.ATT})`
};

export function listText(item) {
	const raw = emailUtils.formatText(emailUtils.decodeEntities(item.text)) || emailUtils.htmlToListText(item.content);
	return raw.replace(/\s+/g, ' ').trim().slice(0, EMAIL_LIST_TEXT_LEN);
}

// 只保留有限个完整锚点和附近的说明文字，不为列表中的每封邮件构建 DOM。
function htmlLink(html, subject) {
	if (!html || !/<a\s/i.test(html)) return null;
	const anchors = [];
	let hidden = 0;
	let anchor = null;
	let context = '';
	let intro = '';
	const parser = new Parser({
		onopentag(tag, attrs) {
			if (hidden || /^(head|script|style|template|title)$/.test(tag) || 'hidden' in attrs
				|| attrs['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all/i.test(attrs.style)) {
				hidden++;
				return;
			}
			if (tag === 'a' && attrs.href && attrs.href.length <= MAX_PREVIEW_URL) {
				anchor = {
					href: attrs.href, label: '', context: context.trim(), alt: attrs.title || attrs['aria-label'] || '',
					button: attrs.role === 'button' || /\b(?:btn|button|cta)\b/i.test(attrs.class) || /background|padding/i.test(attrs.style)
				};
			} else if (tag === 'img' && anchor) {
				anchor.image = true;
				anchor.alt = attrs.alt || anchor.alt;
			}
		},
		ontext(text) {
			if (hidden) return;
			if (intro.length < 2000) intro += text.slice(0, 2000) + ' ';
			if (anchor) {
				if (anchor.label.length < 320) anchor.label += text.slice(0, 320);
			} else {
				context = (context + text + ' ').slice(-240);
			}
		},
		onclosetag(tag, implied) {
			if (hidden) {
				hidden--;
				return;
			}
			if (tag !== 'a' || !anchor) return;
			if (!implied) {
				const label = anchor.label.replace(/\s+/g, ' ').trim();
				anchors.push({ ...anchor, label: label || anchor.alt, imageOnly: !label && anchor.image });
				if (anchors.length >= LINK_LIMIT) parser.pause();
			}
			anchor = null;
			context = '';
		}
	});
	// 截断处不隐式补齐结束标签，防止把不完整的链接作为操作入口。
	parser.write(html);
	return extractAnchorActionLink(anchors, subject, intro.slice(0, 160), intro);
}

function previewLink(item, textLimit) {
	const subject = (item.subject || '').slice(0, 200);
	const raw = item.text || '';
	// D1 多读一个字符，截断时丢弃末尾可能不完整的 URL。
	let end = Math.min(raw.length, textLimit);
	if (raw.length > textLimit) while (end > 0 && !/\s/.test(raw[end])) end--;
	try {
		return htmlLink(item.content, subject) || extractTextActionLink(raw.slice(0, end), subject, LINK_LIMIT);
	} catch {
		return null;
	}
}

export function summarize(list, missing) {
	for (const item of list) {
		const clipped = item.content?.length >= HTML_LIMIT || item.text?.length > TEXT_LIMIT;
		// 截断的标签不能进入可见摘要。
		if (item.content && item.content.lastIndexOf('<') > item.content.lastIndexOf('>')) {
			item.content = item.content.slice(0, item.content.lastIndexOf('<'));
		}
		item.summaryOnly = true;
		item.listText = listText(item);
		if (!item.type) {
			item.actionLink = previewLink(item, TEXT_LIMIT);
			const skippedHtml = item.content == null && /https?:\/\//i.test(item.text);
			if (missing && !item.actionLink && (clipped || skippedHtml)
				&& (!item.listText || item.code || hasActionIntent((item.subject || '').slice(0, 200) + ' ' + item.listText))) {
				missing.set(item.emailId, item);
			}
		}
		delete item.content;
		delete item.text;
	}
	return list;
}

// 仅在摘要未命中且有截断/跳过 HTML 时，按本页已授权的 ID 批量补读一次。
export async function summarizePage(c, list) {
	const missing = new Map();
	summarize(list, missing);
	if (!missing.size) return list;
	let rows;
	try {
		rows = await orm(c).select({
			emailId: email.emailId,
			text: sql`substr(${email.text}, 1, ${EXTENDED_TEXT + 1})`,
			content: sql`substr(${email.content}, ${bodyStart}, ${EXTENDED_HTML})`
		}).from(email).where(inArray(email.emailId, [...missing.keys()]));
	} catch {
		// 补充按钮失败时仍可打开原列表和完整邮件。
		console.warn('Could not load extended mail previews');
		return list;
	}
	for (const row of rows) {
		const item = missing.get(row.emailId);
		item.actionLink = previewLink({ ...row, subject: item.subject }, EXTENDED_TEXT);
	}
	return list;
}
