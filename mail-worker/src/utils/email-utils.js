import { parseHTML } from 'linkedom';
import { hiddenInMail } from '../../../shared/html-segments.mts';

const NAMED_ENTITIES = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
	ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™'
};

const emailUtils = {

	getDomain(email) {
		if (typeof email !== 'string') return '';
		const parts = email.split('@');
		return parts.length === 2 ? parts[1] : '';
	},

	getName(email) {
		if (typeof email !== 'string') return '';
		const parts = email.trim().split('@');
		return parts.length === 2 ? parts[0] : '';
	},

	getBaseEmail(email) {
		const parts = email.split('@');
		if (parts.length !== 2) return '';
		const localPart = parts[0].split('+')[0];
		return localPart + '@' + parts[1];
	},

	formatText(text) {
		if (!text) return ''
		return text
			.split('\n')
			.map(line => {
				return line.replace(/[\u200B-\u200F\uFEFF\u034F\u200B-\u200F\u00A0\u3000\u00AD]/g, '')
					.replace(/\s+/g, ' ')
					.trim();
			})
			.join('\n')
			.replace(/\n{3,}/g, '\n')
			.trim();
	},

	htmlToText(content, { includeLinks = false } = {}) {
		if (!content) return ''
		try {
			// 为片段和不规范的完整邮件提供固定根节点，避免 linkedom 补出空 body。
			const { document } = parseHTML(`<!DOCTYPE html><html><body>${content}</body></html>`);
			document.querySelectorAll('head, style, script, title, noscript, template').forEach(el => el.remove());
			document.querySelectorAll('[style], [hidden]').forEach(el => {
				if (hiddenInMail(el)) el.remove();
			});
			if (includeLinks) {
				// 与阅读器的纯文本视图一致，仅为可见的网页链接保留目标地址。
				document.querySelectorAll('a[href]').forEach(anchor => {
					const href = anchor.getAttribute('href').trim();
					const label = anchor.textContent.trim();
					if (/^https?:\/\/\S+$/i.test(href) && label && label !== href) {
						anchor.appendChild(document.createTextNode(` (${href})`));
					}
				});
			}
			return this.formatText(document.body.innerText);
		} catch (e) {
			console.error(e)
			return ''
		}
	},

	// 邮件列表只需纯文本摘要，避免为整封正文构造 DOM。
	htmlToListText(content) {
		if (!content) return '';
		const text = String(content)
			.replace(/<!--[\s\S]*?-->/g, ' ')
			.replace(/<(script|style|title|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
			.replace(/<\/?(?:br|p|div|li|tr|td|th|h[1-6]|blockquote|section|article|table|ul|ol)\b[^>]*>/gi, ' ')
			.replace(/<[^>]*>/g, ' ');
		return this.formatText(this.decodeEntities(text));
	},

	// 还原 HTML 转义字符。有些邮件（如 Meta）的纯文本部分里也直接写着 &#160; 这类转义
	decodeEntities(text) {
		if (!text) return '';
		return String(text).replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip|copy|reg|trade);/gi, (entity, name) => {
			if (name[0] !== '#') return NAMED_ENTITIES[name.toLowerCase()] || entity;
			const codePoint = name[1]?.toLowerCase() === 'x'
				? Number.parseInt(name.slice(2), 16)
				: Number.parseInt(name.slice(1), 10);
			// 不换行空格按普通空格处理，formatText 会直接删掉 \u00A0
			if (codePoint === 0xa0) return ' ';
			try {
				return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity;
			} catch {
				return entity;
			}
		});
	}
};

export default emailUtils;
