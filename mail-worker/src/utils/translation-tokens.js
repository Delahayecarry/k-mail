import { splitLinks } from '../../../shared/translation-links.mts';

const MARKER = /\{\{[A-Z]+_\d+\}\}/g;
// 先匹配完整的 HTML 段落占位符，避免把 <1234/> 里的编号当作验证码。
const FIELD = /<\/?\d+\/?>|\{\{[A-Z]+_\d+\}\}|[\w.+%'-]{1,64}@[\w-]+(?:\.[\w-]+)+|\b\d{4,8}\b/g;

/** 地址、验证码等由本地原样回填。允许翻译调整语序，但每个标记必须且只能出现一次。 */
export function protectTokens(source) {
	const reserved = new Set(source.match(MARKER));
	const values = new Map();
	let next = 1;
	const mask = (kind, value) => {
		let marker;
		do {
			marker = `{{${kind}_${next++}}}`;
		} while (reserved.has(marker));
		values.set(marker, value);
		return marker;
	};

	const masked = splitLinks(source).map(({ text, url }) => {
		if (url) return mask('URL', url);
		return text.replace(FIELD, value => {
			if (value.startsWith('<')) return value;
			// 原文里形如 {{URL_1}} 的字面量也占一个独立标记，防止与模型输出混淆。
			if (value.startsWith('{{')) return mask('TEXT', value);
			return mask(value.includes('@') ? 'EMAIL' : 'CODE', value);
		});
	}).join('');

	const restore = output => {
		if (typeof output !== 'string') return null;
		const missing = new Set(values.keys());
		for (const [marker] of output.matchAll(MARKER)) {
			if (!missing.delete(marker)) return null;
		}
		return missing.size ? null : output.replace(MARKER, marker => values.get(marker));
	};
	return { masked, restore };
}
