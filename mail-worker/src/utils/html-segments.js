import { parseHTML } from 'linkedom';
import { collectRuns, isTranslatable, serializeRun } from '../../../shared/html-segments.mts';

export { collectRuns, isTranslatable, plainOf, placeholderSignature, sameStructure, serializeRun, unescapeText } from '../../../shared/html-segments.mts';

/** 从邮件 HTML 中按顺序提取去重后的段落，累计超过 maxChars 后的部分不再提取 */
export function extractSegments(html, maxChars) {
	if (!html) return { segments: [], truncated: false };
	const { document } = parseHTML(html);
	// linkedom 的 document.body 在缺少标准 html 外壳时可能新建一个空 body。
	const root = document.querySelector('body') || document;

	const seen = new Set();
	const segments = [];
	let total = 0;
	let truncated = false;
	for (const run of collectRuns(root)) {
		const { src } = serializeRun(run);
		if (!src || seen.has(src) || !isTranslatable(src)) continue;
		if (total + src.length > maxChars) {
			truncated = true;
			break;
		}
		seen.add(src);
		segments.push(src);
		total += src.length;
	}
	return { segments, truncated };
}

/** 按总长和条数分批 */
export function batchSegments(segments, maxChars, maxCount) {
	const batches = [];
	let current = [];
	let size = 0;
	for (const src of segments) {
		if (current.length && (size + src.length > maxChars || current.length >= maxCount)) {
			batches.push(current);
			current = [];
			size = 0;
		}
		current.push(src);
		size += src.length;
	}
	if (current.length) batches.push(current);
	return batches;
}

/** 解析模型返回的 JSON 数组；长度不符或格式不对返回 null */
export function parseJsonArray(content, length) {
	const text = String(content ?? '');
	const start = text.indexOf('[');
	const end = text.lastIndexOf(']');
	if (start === -1 || end <= start) return null;
	try {
		const arr = JSON.parse(text.slice(start, end + 1));
		if (!Array.isArray(arr) || arr.length !== length || !arr.every(item => typeof item === 'string')) return null;
		return arr;
	} catch {
		return null;
	}
}
