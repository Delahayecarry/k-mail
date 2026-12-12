import { describe, expect, it } from 'vitest';
import { protectTokens } from '../src/utils/translation-tokens';

describe('翻译原文保护', () => {
	it('不把跟踪参数、邮箱和验证码发给模型，允许译文调整语序', () => {
		const url = 'https://mail.example.org/click?token=' + 'x'.repeat(3000) + '&amp;ref=123456';
		const email = 'First.Last+news@dept.example.org';
		const { masked, restore } = protectTokens(`From <1>${email}</1> &amp; visit <2>${url}</2>, use 001234.`);
		expect(masked).toBe('From <1>{{EMAIL_1}}</1> &amp; visit <2>{{URL_2}}</2>, use {{CODE_3}}.');
		expect(restore('请使用{{CODE_3}}访问<2>{{URL_2}}</2>，发件人是<1>{{EMAIL_1}}</1>。'))
			.toBe(`请使用001234访问<2>${url}</2>，发件人是<1>${email}</1>。`);
	});

	it('只匹配独立的 4 到 8 位数字，保留标签及中文边界', () => {
		const source = '发给a@b.co的验证码是0123或12345678。<1234>123</1234><5678/> 123456789 abc1234 1234def';
		const { masked, restore } = protectTokens(source);
		expect(masked).toBe('发给{{EMAIL_1}}的验证码是{{CODE_2}}或{{CODE_3}}。<1234>123</1234><5678/> 123456789 abc1234 1234def');
		expect(restore(masked)).toBe(source);
	});

	it('不与原文中已有的占位符冲突，重复值逐个保护，可多次校验', () => {
		const source = '{{TEXT_1}} {{URL_3}} https://a.test https://a.test';
		const { masked, restore } = protectTokens(source);
		expect(masked).not.toContain('{{TEXT_1}}');
		expect(masked).not.toContain('{{URL_3}}');
		expect(new Set(masked.split(' ')).size).toBe(4);
		expect(restore(masked)).toBe(source);
		expect(restore(masked)).toBe(source);
	});

	it('拒绝标记缺失、修改、重复或凭空新增', () => {
		const { restore } = protectTokens('Code 123456');
		for (const output of ['验证码', '{{code_1}}', '{{URL_1}}', '{{CODE_1}} {{CODE_1}}', '{{CODE_1}} {{CODE_2}}']) {
			expect(restore(output)).toBeNull();
		}
		expect(restore('验证码{{CODE_1}}')).toBe('验证码123456');
		expect(protectTokens('Hello!').restore('你好！')).toBe('你好！');
	});
});
