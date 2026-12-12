import { describe, it, expect } from 'vitest';
import { parseHTML } from 'linkedom';
import emailUtils from '../src/utils/email-utils';
import { applyTranslations } from '../../mail-web/src/lib/html-segments.ts';
import {
	batchSegments,
	extractSegments,
	parseJsonArray,
	placeholderSignature,
	sameStructure
} from '../src/utils/html-segments';

const segs = html => extractSegments(html, 100000).segments;

describe('extractSegments', () => {
	it('块级元素各成一段，行内标签换成占位符', () => {
		expect(segs('<p>Hello <b>world</b></p><p>Click <a href="https://x.com">here</a> to verify.</p>')).toEqual([
			'Hello <1>world</1>',
			'Click <1>here</1> to verify.',
		]);
	});

	it('表格单元格、列表项分别切开', () => {
		expect(segs('<table><tr><td>Order</td><td>Shipped today</td></tr></table><ul><li>First item</li><li>Second</li></ul>')).toEqual([
			'Order', 'Shipped today', 'First item', 'Second',
		]);
	});

	it('块级元素里混排的文字按块级子元素分段', () => {
		expect(segs('<div>Intro text<p>Inner paragraph</p>Outro <i>text</i></div>')).toEqual([
			'Intro text', 'Inner paragraph', 'Outro <1>text</1>',
		]);
	});

	it('行内元素里包着块级元素时当作容器处理', () => {
		expect(segs('<a href="#"><div>Open the app</div></a>')).toEqual(['Open the app']);
	});

	it('换行、图片、代码和 translate="no" 原样保留为自闭合占位符', () => {
		expect(segs('<p>Line one<br>Line two <img src="x.png"> use <code>npm i</code> and <span translate="no">ACME</span> now</p>')).toEqual([
			'Line one<1/>Line two <2/> use <3/> and <4/> now',
		]);
	});

	it('跳过脚本、样式、pre、纯数字和纯链接，并去重', () => {
		expect(segs(`<style>p{color:red}</style><p>Same text</p><p>Same text</p>
			<pre>keep this code</pre><p>123 456</p><p>https://example.com/a</p><div class="notranslate">Brand</div>`)).toEqual(['Same text']);
	});

	it('转义尖括号，占位符不会和正文混淆', () => {
		expect(segs('<p>If a &lt; b &amp; c</p>')).toEqual(['If a &lt; b &amp; c']);
	});

	it('Outlook 的 o:p 等带冒号的标签只看内容', () => {
		expect(segs('<p>Hello<o:p> there</o:p></p>')).toEqual(['Hello there']);
	});

	it('超出总长的段落不再提取', () => {
		const { segments, truncated } = extractSegments('<p>aaaa aaaa</p><p>bbbb bbbb</p><p>cc</p><p>d</p>', 19);
		expect(segments).toEqual(['aaaa aaaa', 'bbbb bbbb']);
		expect(truncated).toBe(true);
	});

	it('完整 HTML 文档只取 body', () => {
		expect(segs('<!DOCTYPE html><html><head><title>Title</title></head><body><p>Body text</p></body></html>')).toEqual(['Body text']);
	});

	it.each([
		'<body>BODY_TEXT</body>',
		'<head><title>Title</title></head><BODY>BODY_TEXT</BODY>',
		'<meta charset="utf-8"><html><body>BODY_TEXT</body></html>',
		'<html><head></head><style>.foo{}</style><body>BODY_TEXT</body></html>',
		'<!--<body>-->BODY_TEXT',
	])('无标准外壳的邮件也能提取正文 %s', template => {
		const content = template.replace('BODY_TEXT', '<h1>Invitation</h1><p>Hi&nbsp; there</p>');
		expect(segs(content)).toEqual(['Invitation', 'Hi there']);
		expect(emailUtils.htmlToText(content)).toBe('Invitation\nHi there');
	});

	it('忽略预览文字且不消耗长度，保留与邮箱紧邻的中文', () => {
		const html = '<div style="display: none !important">Hidden preheader</div><p hidden>Hidden</p>' +
			'<p>发给a@example.test的邀请</p>';
		expect(extractSegments(html, 24)).toEqual({ segments: ['发给a@example.test的邀请'], truncated: false });
		expect(segs('<a style="mso-hide:all">Accept invitation</a>')).toEqual(['Accept invitation']);
	});
});

describe('提取和恢复邀请邮件', () => {
	const invite = 'https://click.example.test/invite?code=' + 'ab-2F'.repeat(200);
	const content = `<body><img src="logo.png"><h1>Invitation</h1>
		<p>Welcome to Fish &amp;&nbsp; Chips</p><table><tr><td>
		<a style="background:purple" href="${invite}">Accept invitation</a>
		</td></tr></table><p>Visit <a href="https://help.example.test">Help Center</a>.</p></body>`;
	const source = segs(content);
	const translations = new Map(source.map((src, i) => [src, ['邀请', '欢迎加入 Fish &amp; Chips', '接受邀请', '请访问<1>帮助中心</1>。'][i]]));

	it.each(['replace', 'bilingual'])('%s 保留图片、按钮样式与真实链接，双语按钮不重复', mode => {
		expect(source).toEqual(['Invitation', 'Welcome to Fish &amp; Chips', 'Accept invitation', 'Visit <1>Help Center</1>.']);
		const { document } = parseHTML(content.replace('&nbsp; ', ' '));
		const root = document.querySelector('body');
		const button = root.querySelector('td a');
		expect(applyTranslations(root, translations, mode)).toEqual({ applied: 4, total: 4 });
		expect(root.querySelector('img').getAttribute('src')).toBe('logo.png');
		expect(root.querySelectorAll('td a')).toHaveLength(1);
		expect(root.querySelector('td a')).toBe(button);
		expect(button.getAttribute('href')).toBe(invite);
		expect(button.textContent).toBe(mode === 'replace' ? '接受邀请' : 'Accept invitation接受邀请');
		expect(root.querySelector('p').textContent).toContain('欢迎加入 Fish & Chips');
		expect(root.querySelector('p a:last-child').getAttribute('href')).toBe('https://help.example.test');
		expect(root.textContent).not.toContain(invite);
	});

	it('未匹配或标签不全时保留原段落，模型提供的标签只当作文本', () => {
		const { document } = parseHTML(content);
		const root = document.querySelector('body');
		const changed = new Map([['Invitation', '<img src="model.png">'], [source[3], '帮助中心']]);
		expect(applyTranslations(root, changed, 'replace')).toEqual({ applied: 1, total: 4 });
		expect(root.querySelector('h1').textContent).toBe('<img src="model.png">');
		expect(root.querySelectorAll('img')).toHaveLength(1);
		expect(root.querySelector('p a').textContent).toBe('Help Center');
	});
});

describe('占位符校验', () => {
	it('结构一致才通过', () => {
		expect(sameStructure('Click <1>here</1> now<2/>', '点击<1>这里</1><2/>')).toBe(true);
		expect(sameStructure('Click <1>here</1>', '点击这里')).toBe(false);
		expect(sameStructure('<1>a</1><2>b</2>', '<2>乙</2><1>甲</1>')).toBe(true);
		expect(sameStructure('<1><2>a</2></1>', '<1><2>a</1></2>')).toBe(false);
		expect(sameStructure('<1/>', '<1/><1/>')).toBe(false);
		expect(sameStructure('<1>a</1><2/>', '<1>甲<2/></1>')).toBe(false);
		expect(sameStructure('<1/>', '</1/>')).toBe(false);
		expect(sameStructure('Click <1>here</1>', '点这里<1> </1>')).toBe(false);
		const emails = '<1>{{EMAIL_1}}</1> and <2>{{EMAIL_2}}</2>';
		expect(sameStructure(emails, '<1>{{EMAIL_2}}</1>和<2>{{EMAIL_1}}</2>')).toBe(false);
		expect(sameStructure(emails, '<2>{{EMAIL_2}}</2>和<1>{{EMAIL_1}}</1>')).toBe(true);
		expect(placeholderSignature('<1>open')).toBeNull();
	});
});

describe('批量与解析', () => {
	it('按总长和条数分批', () => {
		expect(batchSegments(['aaaa', 'bbbb', 'cc', 'd'], 8, 3)).toEqual([['aaaa', 'bbbb'], ['cc', 'd']]);
		expect(batchSegments(['a', 'b', 'c'], 100, 2)).toEqual([['a', 'b'], ['c']]);
	});

	it('解析 JSON 数组，容忍前后多余文字，长度不符返回 null', () => {
		expect(parseJsonArray('Here:\n["甲","乙"]\nDone', 2)).toEqual(['甲', '乙']);
		expect(parseJsonArray('["甲"]', 2)).toBeNull();
		expect(parseJsonArray('not json', 1)).toBeNull();
		expect(parseJsonArray('[1, 2]', 2)).toBeNull();
	});
});
