import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import translateService from '../src/service/translate-service';
import translateCacheService from '../src/service/translate-cache-service';
import settingService from '../src/service/setting-service';
import app from '../src/hono/hono';
import userContext from '../src/security/user-context';
import mailShareService from '../src/service/mail-share-service';
import '../src/api/translate-api';
import {
	cleanOutput,
	normalizeBaseUrl,
	parseProviders,
	resolveProviders,
	splitChunks,
	translateAvailable,
	DEFAULT_WORKERS_AI_MODEL
} from '../src/utils/translate-utils';

function fakeD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => ({ success: true, meta: db.prepare(sql).run(...args) }),
		first: async () => db.prepare(sql).get(...args) || null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
	});
	return { prepare };
}

const provider = (extra = {}) => ({
	id: 'a',
	name: 'Primary',
	baseUrl: 'https://llm.example.com/v1',
	apiKey: 'sk-test',
	model: 'demo-model',
	enabled: true,
	...extra,
});

const apiSetting = (extra = {}) => ({
	aiTranslate: 0,
	translateProviders: [provider()],
	translateFallbackAi: 1,
	translateDailyLimit: 50,
	...extra,
});

describe('translate-utils', () => {
	it('splitChunks 不超过上限，拼回去与原文一致', () => {
		const text = Array.from({ length: 80 }, (_, i) => `line ${i} `.repeat(8)).join('\n');
		const chunks = splitChunks(text, 500);
		expect(chunks.length).toBeGreaterThan(1);
		chunks.forEach(chunk => expect(chunk.length).toBeLessThanOrEqual(500));
		expect(chunks.join('\n')).toBe(text);
	});

	it('splitChunks 单行过长时硬切', () => {
		const chunks = splitChunks('x'.repeat(1250), 500);
		expect(chunks.map(c => c.length)).toEqual([500, 500, 250]);
	});

	it('硬切不破坏 URL 标记', () => {
		for (let i = 1; i < 9; i++) {
			const chunks = splitChunks('x'.repeat(30 - i) + '{{URL_1}}' + 'y'.repeat(10), 30);
			expect(chunks[1]).toMatch(/^\{\{URL_1\}\}/);
		}
	});

	it('cleanOutput 去掉推理过程和代码块', () => {
		expect(cleanOutput('<think>hmm</think>\n你好')).toBe('你好');
		expect(cleanOutput('```\n你好\n世界\n```')).toBe('你好\n世界');
		expect(cleanOutput(null)).toBe('');
	});

	it('normalizeBaseUrl 去掉末尾斜杠，拒绝非 http 地址', () => {
		expect(normalizeBaseUrl(' https://api.example.com/v1/ ')).toBe('https://api.example.com/v1');
		expect(normalizeBaseUrl('')).toBe('');
		expect(() => normalizeBaseUrl('ftp://x')).toThrow();
		expect(() => normalizeBaseUrl('api.example.com')).toThrow();
	});

	it('resolveProviders：按列表顺序，跳过停用和不完整的，最后追加 Workers AI', () => {
		const env = { ai: {} };
		const list = resolveProviders(env, apiSetting({
			translateFallbackAi: 0,
			translateProviders: [
				provider({ id: 'a' }),
				provider({ id: 'b', enabled: false }),
				provider({ id: 'c', model: '' }),
				provider({ id: 'd', name: '', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }),
			],
		}));
		expect(list.map(item => item.id || item.type)).toEqual(['a', 'd', 'workers-ai']);
		expect(list[1].name).toBe('api.deepseek.com');
		expect(list[2]).toMatchObject({ type: 'workers-ai', model: DEFAULT_WORKERS_AI_MODEL });
		expect(resolveProviders({ ai: {}, ai_translate_model: '@cf/x' }, apiSetting({ translateProviders: [], translateFallbackAi: 0 }))[0].model).toBe('@cf/x');
		expect(resolveProviders(env, apiSetting({ translateProviders: [], translateFallbackAi: 1 }))).toEqual([]);
		expect(resolveProviders({}, apiSetting({ translateProviders: [], translateFallbackAi: 0 }))).toEqual([]);
	});

	it('parseProviders 兼容 JSON 字符串并丢弃坏数据', () => {
		expect(parseProviders('[{"id":"x","baseUrl":"u","model":"m"},{"name":"no id"},null]')).toEqual([
			{ id: 'x', name: '', baseUrl: 'u', apiKey: '', model: 'm', enabled: true },
		]);
		expect(parseProviders('oops')).toEqual([]);
		expect(parseProviders(undefined)).toEqual([]);
	});

	it('translateAvailable 需要开关打开且有可用服务', () => {
		expect(translateAvailable({}, apiSetting())).toBe(true);
		expect(translateAvailable({}, apiSetting({ aiTranslate: 1 }))).toBe(false);
		expect(translateAvailable({}, apiSetting({ translateProviders: [] }))).toBe(false);
		expect(translateAvailable({}, apiSetting({ translateProviders: [provider({ enabled: false })] }))).toBe(false);
		expect(translateAvailable({}, {})).toBe(false);
	});
});

describe('translateService', () => {
	let db, c, setting, fetchMock;

	beforeEach(() => {
		db = new DatabaseSync(':memory:');
		db.exec(`
			CREATE TABLE email (email_id INTEGER PRIMARY KEY, user_id INTEGER, subject TEXT, text TEXT, content TEXT, is_del INTEGER DEFAULT 0);
			INSERT INTO email (email_id, user_id, subject, text, content) VALUES
				(1, 1, 'Hi', 'Hello\nWorld', ''),
				(2, 1, 'Html only', '', '<p>From <b>HTML</b></p>'),
				(3, 2, 'Other', 'Not yours', '');
			INSERT INTO email (email_id, user_id, subject, text, is_del) VALUES (4, 1, 'Deleted', 'x', 1);
		`);
		c = { env: { db: fakeD1(db) }, req: { header: () => '203.0.113.9' } };
		setting = apiSetting();
		vi.spyOn(settingService, 'query').mockImplementation(async () => setting);
		fetchMock = vi.fn(async (url, init) => {
			const { messages } = JSON.parse(init.body);
			return new Response(JSON.stringify({ choices: [{ message: { content: `[T] ${messages[1].content}` } }] }));
		});
		vi.stubGlobal('fetch', fetchMock);
		translateService.resetProviderState();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		db.close();
	});

	const cacheRows = () => db.prepare('SELECT COUNT(*) AS n FROM translate_cache').get().n;

	it('userEmail 只能取自己未删除的邮件', async () => {
		expect((await translateService.userEmail(c, 1, 1)).subject).toBe('Hi');
		await expect(translateService.userEmail(c, 3, 1)).rejects.toThrow();
		await expect(translateService.userEmail(c, 4, 1)).rejects.toThrow();
		await expect(translateService.userEmail(c, 'abc', 1)).rejects.toThrow();
	});

	it('调用 OpenAI 兼容接口翻译主题和正文，并写入缓存', async () => {
		const email = await translateService.userEmail(c, 1, 1);
		const data = await translateService.translate(c, email, 'zh', null);
		expect(data).toMatchObject({ subject: '[T] Hi', text: '[T] Hello\nWorld', truncated: false, cached: false, lang: 'zh' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://llm.example.com/v1/chat/completions');
		expect(init.headers.Authorization).toBe('Bearer sk-test');
		expect(JSON.parse(init.body).messages[0].content).toContain('Simplified Chinese');
		// 翻译不需要推理，请求里关闭思考
		expect(JSON.parse(init.body)).toMatchObject({ chat_template_kwargs: { enable_thinking: false }, reasoning_effort: 'none' });
		expect(data.provider).toBe('Primary');
		expect(data.model).toBe('demo-model');
		expect(data.ms).toBeTypeOf('number');

		setting = apiSetting({ translateProviders: [provider({ model: 'changed-model' })] });
		const again = await translateService.translate(c, email, 'zh', null);
		expect(again).toMatchObject({ subject: '[T] Hi', cached: true, model: 'demo-model' });
		expect(again.ms).toBeUndefined();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('站点管理员看到模型，普通用户和分享页读取同一份缓存时隐藏服务和模型', async () => {
		const email = await translateService.userEmail(c, 1, 1);
		setting = apiSetting({ translateProviders: [provider({ name: '11', model: 'example-model' })] });
		c.env.admin = 'admin@example.test';
		const user = vi.spyOn(userContext, 'getUser').mockReturnValue({ userId: 1, email: c.env.admin });
		vi.spyOn(mailShareService, 'translateSource').mockResolvedValue(email);
		const request = async path => (await app.request(path, {
			method: 'POST', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ emailId: 1, lang: 'zh' })
		}, c.env)).json();
		const fresh = await request('/email/translate');
		expect(fresh.data).toMatchObject({ provider: '11', model: 'example-model', cached: false });
		expect((await request('/allEmail/translate')).data).toMatchObject({ model: 'example-model', cached: true });
		user.mockReturnValue({ userId: 1, email: 'user@example.test' });
		for (const path of ['/email/translate', '/allEmail/translate', '/mail-share/translate']) {
			const { data } = await request(path);
			expect(data.cached).toBe(true);
			expect(data).not.toHaveProperty('model');
			expect(data).not.toHaveProperty('provider');
		}
	});

	it('没有纯文本时从 HTML 提取', async () => {
		const email = await translateService.userEmail(c, 2, 1);
		const data = await translateService.translate(c, email, 'en', null);
		expect(data.text).toBe('[T] From HTML');
	});

	it('只有 HTML 时的纯文本译文保留原网址，跳过隐藏预览和不可用地址', async () => {
		const url = 'https://example.test/invite?key=test&ref=1';
		const content = `<body><p style="display:none">Preview</p><p><a href="${url}">Accept</a></p>
			<p><a href="javascript:alert(1)">Caption</a></p></body>`;
		const data = await translateService.translate(c, { emailId: 12, content }, 'zh', null, 'text');
		expect(data.text).toBe(`[T] Accept (${url})\nCaption`);
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[1].content).toBe('Accept ({{URL_1}})\nCaption');
	});

	it('长链接、验证码和邮箱由本地还原，主题和纯文本都不发送这些值', async () => {
		const url = 'https://example.test/ls/click?token=' + 'test-2F'.repeat(600) + '&id=654321';
		const email = { emailId: 10, subject: 'Your code 123456', text: `Invite a@example.test\n${url}\nHelp` };
		const data = await translateService.translate(c, email, 'zh', null);
		expect(data).toMatchObject({ subject: '[T] ' + email.subject, text: '[T] ' + email.text });
		expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content)).toEqual([
			'Your code {{CODE_1}}', 'Invite {{EMAIL_1}}\n{{URL_2}}\nHelp',
		]);
	});

	it('模型破坏纯文本关键内容时不返回错误链接也不写缓存', async () => {
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'https://wrong.test' } }] })));
		await expect(translateService.translate(c, { emailId: 11, text: 'Visit https://example.test' }, 'zh', null))
			.rejects.toMatchObject({ name: 'BizError' });
		expect(cacheRows()).toBe(0);
	});

	it('主题只有验证码时原样保留，不发起额外模型请求', async () => {
		const data = await translateService.translate(c, { emailId: 13, subject: '123456', text: 'Hello' }, 'zh', null);
		expect(data.subject).toBe('123456');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('超长正文截断并分段', async () => {
		const text = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} `.repeat(5)).join('\n');
		const data = await translateService.translate(c, { emailId: 9, subject: '', text, content: '' }, 'zh', null);
		expect(data.truncated).toBe(true);
		const inputs = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content);
		expect(inputs.length).toBeGreaterThan(1);
		inputs.forEach(input => expect(input.length).toBeLessThanOrEqual(3000));
		expect(inputs.join('\n').length).toBeLessThanOrEqual(15000);
	});

	it('每日次数用完后返回 429，命中缓存不计次数', async () => {
		setting = apiSetting({ translateDailyLimit: 1 });
		const quota = { scope: 'translate-user', subject: 1 };
		const first = await translateService.userEmail(c, 1, 1);
		await translateService.translate(c, first, 'zh', quota);
		await translateService.translate(c, first, 'zh', quota);
		const second = await translateService.userEmail(c, 2, 1);
		await expect(translateService.translate(c, second, 'zh', quota)).rejects.toMatchObject({ code: 429 });
		// 不同用户单独计数
		await translateService.translate(c, second, 'zh', { scope: 'translate-user', subject: 2 });
	});

	it('上限为 0 表示不限次数', async () => {
		setting = apiSetting({ translateDailyLimit: 0 });
		const quota = { scope: 'translate-user', subject: 1 };
		await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', quota);
		await translateService.translate(c, await translateService.userEmail(c, 2, 1), 'zh', quota);
	});

	it('关闭、未配置、语言不支持时报错', async () => {
		const email = await translateService.userEmail(c, 1, 1);
		await expect(translateService.translate(c, email, 'fr', null)).rejects.toThrow();
		setting = apiSetting({ aiTranslate: 1 });
		await expect(translateService.translate(c, email, 'zh', null)).rejects.toThrow();
		setting = apiSetting({ translateProviders: [] });
		await expect(translateService.translate(c, email, 'zh', null)).rejects.toThrow();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('接口报错时抛出业务错误，不写缓存', async () => {
		fetchMock.mockImplementation(async () => new Response('{"error":"bad key"}', { status: 401 }));
		const email = await translateService.userEmail(c, 1, 1);
		await expect(translateService.translate(c, email, 'zh', null)).rejects.toMatchObject({ name: 'BizError' });
		expect(cacheRows()).toBe(0);
	});

	describe('HTML 就地翻译', () => {
		const htmlEmail = {
			emailId: 20,
			subject: 'Verify',
			text: '',
			content: '<p>Click <a href="https://x.com">here</a> to verify.</p><p>Thanks</p>',
		};
		const reply = arr => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(arr) } }] }));
		const userInputs = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content);

		it('按段落批量翻译，返回原文与译文对照，并单独缓存', async () => {
			fetchMock.mockImplementation(async (url, init) => {
				const input = JSON.parse(init.body).messages[1].content;
				if (input === 'Verify') return new Response(JSON.stringify({ choices: [{ message: { content: '验证' } }] }));
				if (input.startsWith('Click ')) return new Response(JSON.stringify({ choices: [{ message: { content: '点击这里 ({{URL_1}}) 完成验证。\n谢谢' } }] }));
				return reply(['点击<1>这里</1>完成验证。', '谢谢']);
			});
			const data = await translateService.translate(c, htmlEmail, 'zh', null, 'html');
			expect(data).toMatchObject({
				format: 'html',
				subject: '验证',
				segments: [
					{ src: 'Click <1>here</1> to verify.', dst: '点击<1>这里</1>完成验证。' },
					{ src: 'Thanks', dst: '谢谢' },
				],
				cached: false,
			});
			expect(userInputs()).toContain(JSON.stringify(['Click <1>here</1> to verify.', 'Thanks']));

			const again = await translateService.translate(c, htmlEmail, 'zh', null, 'html');
			expect(again).toMatchObject({ format: 'html', cached: true });
			// 纯文本翻译另有缓存
			const plain = await translateService.translate(c, htmlEmail, 'zh', null, 'text');
			expect(plain.text).toBe('点击这里 (https://x.com) 完成验证。\n谢谢');
			expect(cacheRows()).toBe(2);
		});

		it('占位符被弄乱的条目单独重试，仍失败则丢弃', async () => {
			let batchCalls = 0;
			fetchMock.mockImplementation(async (url, init) => {
				const input = JSON.parse(init.body).messages[1].content;
				if (input === 'Verify') return new Response(JSON.stringify({ choices: [{ message: { content: '验证' } }] }));
				batchCalls++;
				const arr = JSON.parse(input);
				return reply(arr.map(src => (src === 'Thanks' ? '谢谢' : '点击这里完成验证')));
			});
			const data = await translateService.translate(c, htmlEmail, 'zh', null, 'html');
			expect(data.segments).toEqual([{ src: 'Thanks', dst: '谢谢' }]);
			expect(data.partial).toBe(true);
			expect(cacheRows()).toBe(0);
			expect(batchCalls).toBe(2);
		});

		it('标签丢失时重译文本片段并在本地恢复链接，保留无误的段落', async () => {
			fetchMock.mockImplementationOnce(async () => reply(['点击这里验证。', '谢谢']))
				.mockImplementationOnce(async () => reply(['点击', '这里', '进行验证。']));
			const data = await translateService.translate(c, { ...htmlEmail, subject: '' }, 'zh', null, 'html');
			expect(userInputs()[1]).toBe(JSON.stringify(['Click', 'here', 'to verify.']));
			expect(data).toMatchObject({ format: 'html', partial: false, segments: [
				{ dst: '点击 <1>这里</1> 进行验证。' }, { dst: '谢谢' }
			] });
		});

		it('邀请邮件跳过旧纯文本降级缓存，段落恢复后按真实格式命中，整封仅计一次', async () => {
			const url = 'https://click.example.test/ls/click?token=' + 'secret'.repeat(300);
			const email = {
				emailId: 25, subject: '', text: 'Invite\n' + url,
				content: `<body><h1>Invitation</h1><p>From <a href="mailto:a@example.test">a@example.test</a></p>
					<p><a href="${url}">Accept invitation</a></p></body>`,
			};
			await translateCacheService.put(c, 25, 'zh', 'html', { format: 'text', text: email.text });
			setting = apiSetting({ translateDailyLimit: 1 });
			const quota = { scope: 'translate-user', subject: 1 };
			fetchMock.mockImplementationOnce(async () => reply(['邀请', '来自<1>{{EMAIL_1}}</1>', '接受邀请']));
			const data = await translateService.translate(c, email, 'zh', quota, 'html');
			expect(userInputs()).toEqual([JSON.stringify(['Invitation', 'From <1>{{EMAIL_1}}</1>', 'Accept invitation'])]);
			expect(data).toMatchObject({ format: 'html', cached: false, segments: [
				{ dst: '邀请' }, { dst: '来自<1>a@example.test</1>' }, { dst: '接受邀请' }
			] });
			expect(await translateService.translate(c, email, 'zh', quota, 'html')).toMatchObject({ format: 'html', cached: true });
			expect(cacheRows()).toBe(1);
		});

		it('整批返回格式不对时拆开重试', async () => {
			fetchMock.mockImplementation(async (url, init) => {
				const input = JSON.parse(init.body).messages[1].content;
				if (input === 'Verify') return new Response(JSON.stringify({ choices: [{ message: { content: '验证' } }] }));
				const arr = JSON.parse(input);
				if (arr.length > 1) return new Response(JSON.stringify({ choices: [{ message: { content: 'Sorry, here you go' } }] }));
				return reply([arr[0] === 'Thanks' ? '谢谢' : '点击<1>这里</1>完成验证。']);
			});
			const data = await translateService.translate(c, htmlEmail, 'zh', null, 'html');
			expect(data.segments.map(s => s.dst)).toEqual(['点击<1>这里</1>完成验证。', '谢谢']);
		});

		it('提取不到段落或全部失败时退回纯文本翻译', async () => {
			const imageOnly = { emailId: 21, subject: 'Promo', text: 'Big sale', content: '<p><img src="a.png"></p>' };
			const data = await translateService.translate(c, imageOnly, 'zh', null, 'html');
			expect(data).toMatchObject({ format: 'text', text: '[T] Big sale' });

			fetchMock.mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'nope' } }] })));
			const fallback = await translateService.translate(c, { ...htmlEmail, emailId: 22, text: 'Thanks' }, 'zh', null, 'html');
			expect(fallback).toMatchObject({ format: 'text', fallback: true });
			expect(userInputs().filter(input => input === 'Verify')).toHaveLength(1);
			expect(db.prepare('SELECT DISTINCT format FROM translate_cache').all()).toEqual([{ format: 'text' }]);
			fetchMock.mockImplementation(async () => reply(['点击<1>这里</1>完成验证。', '谢谢']));
			const retry = await translateService.translate(c, { ...htmlEmail, emailId: 22, text: 'Thanks' }, 'zh', null, 'html');
			expect(retry).toMatchObject({ format: 'html', cached: false });
		});

		it('次数只计一次', async () => {
			setting = apiSetting({ translateDailyLimit: 1 });
			fetchMock.mockImplementation(async (url, init) => {
				const input = JSON.parse(init.body).messages[1].content;
				return input.startsWith('[') ? reply(JSON.parse(input).map(() => '好')) : new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }));
			});
			const quota = { scope: 'translate-user', subject: 1 };
			await translateService.translate(c, htmlEmail, 'zh', quota, 'html');
			await expect(translateService.translate(c, { ...htmlEmail, emailId: 23 }, 'zh', quota, 'html')).rejects.toMatchObject({ code: 429 });
		});
	});

	describe('翻译缓存', () => {
		it('按设置的天数判断过期，改短后立即不再命中', async () => {
			const email = await translateService.userEmail(c, 1, 1);
			await translateService.translate(c, email, 'zh', null);
			db.prepare('UPDATE translate_cache SET created_at = ?').run(Date.now() - 5 * 86400_000);

			setting = apiSetting({ translateCacheDays: 7 });
			expect((await translateService.translate(c, email, 'zh', null)).cached).toBe(true);

			setting = apiSetting({ translateCacheDays: 3 });
			expect((await translateService.translate(c, email, 'zh', null)).cached).toBe(false);
		});

		it('永久保留时不过期', async () => {
			setting = apiSetting({ translateCacheDays: 0 });
			const email = await translateService.userEmail(c, 1, 1);
			await translateService.translate(c, email, 'zh', null);
			db.prepare('UPDATE translate_cache SET created_at = 1').run();
			expect((await translateService.translate(c, email, 'zh', null)).cached).toBe(true);
		});

		it('统计条数和大小，按译文类型分开', async () => {
			await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null);
			await translateService.translate(c, await translateService.userEmail(c, 2, 1), 'en', null);
			const stats = await translateService.cacheStats(c);
			expect(stats).toMatchObject({ count: 2, text: { count: 2 }, html: { count: 0, size: 0 }, days: 7 });
			expect(stats.size).toBeGreaterThan(0);
			expect(stats.size).toBe(stats.text.size);
			expect(stats.oldest).toBeTypeOf('number');
		});

		it('全部清除', async () => {
			await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null);
			await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'en', null);
			expect(await translateService.clearCache(c)).toEqual({ cleared: 2 });
			expect(cacheRows()).toBe(0);
			expect((await translateService.cacheStats(c)).count).toBe(0);
		});

		it('定时清理过期的和邮件已删除的缓存', async () => {
			const now = Date.now();
			await translateCacheService.ensure(c);
			const insert = db.prepare('INSERT INTO translate_cache (email_id, lang, format, content, size, created_at) VALUES (?, ?, ?, ?, 2, ?)');
			insert.run(1, 'zh', 'text', '{}', now);
			insert.run(2, 'zh', 'text', '{}', now - 10 * 86400_000);
			insert.run(999, 'zh', 'text', '{}', now);
			await translateService.cleanupCache(c);
			expect(db.prepare('SELECT email_id FROM translate_cache').all().map(r => r.email_id)).toEqual([1]);
		});
	});

	describe('故障转移', () => {
		const second = provider({ id: 'b', name: 'Backup', model: 'backup-model', baseUrl: 'https://backup.example.com/v1', apiKey: 'sk-b' });

		it('两个同名服务分别翻译主题和正文，显示正文实际使用的备用模型', async () => {
			setting = apiSetting({ translateProviders: [provider({ name: '11' }), { ...second, name: '11' }] });
			fetchMock.mockImplementation(async (url, init) => {
				const { messages, model } = JSON.parse(init.body);
				if (model === 'demo-model' && messages[1].content !== 'Hi') return new Response('down', { status: 401 });
				return new Response(JSON.stringify({ choices: [{ message: { content: model } }] }));
			});
			const data = await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null);
			expect(data).toMatchObject({ subject: 'demo-model', text: 'backup-model', model: 'backup-model' });
		});

		it('HTML 全部无效后只标注生成最终纯文本的模型', async () => {
			setting = apiSetting({ translateProviders: [provider(), second] });
			fetchMock.mockImplementation(async (url, init) => {
				const { messages, model } = JSON.parse(init.body);
				if (model === 'demo-model' && !messages[1].content.startsWith('[')) return new Response('down', { status: 401 });
				const content = model === 'demo-model' ? 'invalid JSON' : '你好';
				return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
			});
			const data = await translateService.translate(c, { emailId: 31, content: '<p>Hello</p>' }, 'zh', null, 'html');
			expect(data).toMatchObject({ format: 'text', text: '你好', model: 'backup-model' });
		});

		it('前一个服务出错时先重试一次再换下一个，同一次翻译里不再用出错的服务', async () => {
			setting = apiSetting({ translateProviders: [provider(), second] });
			fetchMock.mockImplementation(async (url, init) => {
				if (url.startsWith('https://llm.example.com')) return new Response('down', { status: 503 });
				const { messages } = JSON.parse(init.body);
				return new Response(JSON.stringify({ choices: [{ message: { content: `[B] ${messages[1].content}` } }] }));
			});
			const text = Array.from({ length: 300 }, (_, i) => `Paragraph ${i} `.repeat(5)).join('\n');
			const data = await translateService.translate(c, { emailId: 30, subject: 'Hi', text, content: '' }, 'zh', null);
			expect(data.subject).toBe('[B] Hi');
			expect(data.provider).toBe('Backup');
			expect(data.model).toBe('backup-model');
			const primaryCalls = fetchMock.mock.calls.filter(([url]) => url.startsWith('https://llm.example.com')).length;
			const backupCalls = fetchMock.mock.calls.length - primaryCalls;
			// 并发发出的请求各自在主服务上试两次（503 属于偶发错误，重试一次），再换备用
			expect(primaryCalls).toBe(backupCalls * 2);
			expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('https://backup')).every(([, init]) => init.headers.Authorization === 'Bearer sk-b')).toBe(true);
		});

		it('出错的服务在同一次翻译的后续请求里直接跳过', async () => {
			fetchMock.mockImplementation(async (url, init) => {
				if (url.startsWith('https://llm.example.com')) return new Response('down', { status: 503 });
				return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
			});
			const chain = { providers: [{ type: 'api', name: 'A', baseUrl: 'https://llm.example.com/v1', model: 'm' }, { type: 'api', name: 'B', baseUrl: 'https://backup.example.com/v1', model: 'm' }], skip: new Set() };
			await translateService.call(c, chain, 'sys', 'one');
			await translateService.call(c, chain, 'sys', 'two');
			expect(fetchMock.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['llm.example.com', 'llm.example.com', 'backup.example.com', 'backup.example.com']);
		});

		it('偶发错误重试一次就成功时不换服务', async () => {
			let calls = 0;
			fetchMock.mockImplementation(async () => (++calls === 1
				? new Response('busy', { status: 502 })
				: new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))));
			const chain = { providers: [{ type: 'api', name: 'A', baseUrl: 'https://llm.example.com/v1', model: 'm' }, { type: 'api', name: 'B', baseUrl: 'https://backup.example.com/v1', model: 'm' }], skip: new Set() };
			expect(await translateService.call(c, chain, 'sys', 'one')).toBe('ok');
			expect(fetchMock.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['llm.example.com', 'llm.example.com']);
		});

		it('鉴权等非偶发错误不重试，直接换下一个', async () => {
			fetchMock.mockImplementation(async (url) => (url.startsWith('https://llm.example.com')
				? new Response('bad key', { status: 401 })
				: new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))));
			const chain = { providers: [{ type: 'api', name: 'A', baseUrl: 'https://llm.example.com/v1', model: 'm' }, { type: 'api', name: 'B', baseUrl: 'https://backup.example.com/v1', model: 'm' }], skip: new Set() };
			await translateService.call(c, chain, 'sys', 'one');
			expect(fetchMock.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['llm.example.com', 'backup.example.com']);
		});

		it('刚出过错的服务在之后的翻译里排到后面', async () => {
			setting = apiSetting({ translateProviders: [provider(), second] });
			let primaryDown = true;
			fetchMock.mockImplementation(async (url, init) => {
				if (url.startsWith('https://llm.example.com') && primaryDown) return new Response('bad key', { status: 401 });
				const { messages } = JSON.parse(init.body);
				return new Response(JSON.stringify({ choices: [{ message: { content: `[${new URL(url).hostname}] ${messages[1].content}` } }] }));
			});
			await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null);
			primaryDown = false;
			fetchMock.mockClear();
			const data = await translateService.translate(c, await translateService.userEmail(c, 2, 1), 'zh', null);
			expect(data.provider).toBe('Backup');
			expect(fetchMock.mock.calls.every(([url]) => url.startsWith('https://backup.example.com'))).toBe(true);
		});

		it('接口不认识关闭思考的参数时去掉参数重试，并记住不再发送', async () => {
			fetchMock.mockImplementation(async (url, init) => {
				const body = JSON.parse(init.body);
				if ('chat_template_kwargs' in body) return new Response('{"error":"Unrecognized request argument: chat_template_kwargs"}', { status: 400 });
				return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
			});
			const chain = { providers: [{ type: 'api', name: 'A', baseUrl: 'https://llm.example.com/v1', model: 'm' }], skip: new Set() };
			expect(await translateService.call(c, chain, 'sys', 'one')).toBe('ok');
			expect(await translateService.call(c, chain, 'sys', 'two')).toBe('ok');
			const sent = fetchMock.mock.calls.map(([, init]) => 'reasoning_effort' in JSON.parse(init.body));
			expect(sent).toEqual([true, false, false]);
		});

		it('返回空内容也会换下一个；全部失败时最后用 Workers AI', async () => {
			setting = apiSetting({ translateProviders: [provider(), second], translateFallbackAi: 0 });
			fetchMock.mockImplementation(async (url) => url.startsWith('https://llm.example.com')
				? new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }))
				: new Response('bad key', { status: 401 }));
			c.env.ai = { run: vi.fn(async (model, { messages }) => ({ response: `AI: ${messages[1].content}` })) };
			const data = await translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null);
			expect(data.subject).toBe('AI: Hi');
		});

		it('全部失败时抛出最后一个错误，不写缓存', async () => {
			setting = apiSetting({ translateProviders: [provider(), second] });
			fetchMock.mockImplementation(async () => new Response('down', { status: 502 }));
			await expect(translateService.translate(c, await translateService.userEmail(c, 1, 1), 'zh', null)).rejects.toThrow(/502/);
			expect(cacheRows()).toBe(0);
		});
	});

	it('未配置接口时回退 Workers AI', async () => {
		setting = apiSetting({ translateProviders: [], translateFallbackAi: 0 });
		c.env.ai = { run: vi.fn(async (model, { messages }) => ({ response: `<think>...</think>AI: ${messages[1].content}` })) };
		const email = await translateService.userEmail(c, 1, 1);
		const data = await translateService.translate(c, email, 'zh', null);
		expect(data.subject).toBe('AI: Hi');
		expect(data.model).toBe(DEFAULT_WORKERS_AI_MODEL);
		expect(c.env.ai.run).toHaveBeenCalledWith(DEFAULT_WORKERS_AI_MODEL, expect.objectContaining({ max_tokens: 4096 }));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('拉取模型列表：去重排序，兼容多种返回格式', async () => {
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: [{ id: 'gpt-b' }, { id: 'gpt-a' }, { id: 'gpt-b' }] })));
		expect(await translateService.models(c, { id: 'a', baseUrl: 'https://llm.example.com/v1' })).toEqual(['gpt-a', 'gpt-b']);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://llm.example.com/v1/models');
		expect(init.headers.Authorization).toBe('Bearer sk-test');

		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ models: [{ name: 'qwen3' }] })));
		expect(await translateService.models(c, { baseUrl: 'http://localhost:11434/v1', apiKey: 'k2' })).toEqual(['qwen3']);
		expect(fetchMock.mock.calls[1][0]).toBe('http://localhost:11434/v1/models');
		expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer k2');

		fetchMock.mockImplementation(async () => new Response('unauthorized', { status: 401 }));
		await expect(translateService.models(c, { baseUrl: 'https://llm.example.com/v1' })).rejects.toThrow(/401/);
		await expect(translateService.models(c, { baseUrl: '' })).rejects.toThrow();
	});

	it('测试连接：密钥留空时沿用已保存的，并返回详细错误', async () => {
		c.req.header = () => 'zh';
		const data = await translateService.test(c, { id: 'a', baseUrl: 'https://other.example.com/v1/', model: 'm2', apiKey: '' });
		expect(data).toMatchObject({ provider: 'api', model: 'm2' });
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://other.example.com/v1/chat/completions');
		expect(init.headers.Authorization).toBe('Bearer sk-test');

		fetchMock.mockImplementation(async () => new Response('{"error":"bad key"}', { status: 401 }));
		await expect(translateService.test(c, { id: 'a', baseUrl: 'https://llm.example.com/v1', model: 'm' })).rejects.toThrow(/401.*bad key/);
		await expect(translateService.test(c, { baseUrl: 'https://llm.example.com/v1' })).rejects.toThrow();
	});
});
