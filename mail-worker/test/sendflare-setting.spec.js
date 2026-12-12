import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import settingService from '../src/service/setting-service';
import verifyRecordService from '../src/service/verify-record-service';
import { getSendflareToken } from '../src/service/sendflare-token-service';

let db, c;

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		run: async () => db.prepare(sql).run(...args),
		first: async () => db.prepare(sql).get(...args) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...args) })
	});
	c = {
		req: { header: () => '' },
		env: {
			db: { prepare: vi.fn(prepare), batch: statements => Promise.all(statements.map(s => s.run())) },
			kv: {
				get: async () => ({
					emailPrefixFilter: '', resendTokens: { 'example.com': 'other-provider-test-key' },
					subWorkers: [{ domains: ['sub.test'] }]
				}),
				put: vi.fn()
			},
			domain: ['example.com']
		}
	};
	vi.spyOn(verifyRecordService, 'selectListByIP').mockResolvedValue([]);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

const save = sendflareTokens => settingService.set(c, { sendflareTokens });

describe('Sendflare 发件凭据', () => {
	it('旧站自动建表，按域名增改，运行状态和后台列表均不返回密钥原文', async () => {
		expect((await settingService.get(c)).sendflareTokens).toEqual({});
		expect((await settingService.runtime(c)).sendflare).toBe(false);
		await save({ ' @ExAmple.com ': ' sf_first-test-key ', 'sub.test': 'short' });
		await save({ 'example.com': 'sf_replacement-key' });
		expect(await getSendflareToken(c, 'EXAMPLE.COM')).toBe('sf_replacement-key');
		expect(await getSendflareToken(c, 'sub.test')).toBe('short');
		expect(await getSendflareToken(c, 'other.test')).toBeNull();
		expect((await settingService.get(c)).sendflareTokens).toEqual({
			'example.com': 'sf_r******', 'sub.test': '******'
		});
		const runtime = await settingService.runtime(c);
		expect(runtime).toMatchObject({ sendflare: true, resend: true });
		expect(runtime).not.toHaveProperty('sendflareTokens');
		expect(c.env.kv.put).not.toHaveBeenCalled();
	});

	it('删除指定密钥不影响其他域名或 Resend，已移除域名仍能清理旧密钥', async () => {
		await save({ 'example.com': 'old', 'sub.test': 'kept' });
		c.env.domain = ['another.test'];
		await save({ 'sub.test': '' });
		expect((await settingService.runtime(c)).sendflare).toBe(false);
		await save({ 'sub.test': 'kept' });
		await save({ 'example.com': '' });
		expect(await getSendflareToken(c, 'example.com')).toBeNull();
		expect(await getSendflareToken(c, 'sub.test')).toBe('kept');
		await save({ 'sub.test': '' });
		expect(await settingService.runtime(c)).toMatchObject({ sendflare: false, resend: true });
		expect(c.env.kv.put).not.toHaveBeenCalled();
	});

	it('拒绝错误域名、掩码和无效值，校验失败不写入任何修改', async () => {
		await save({ 'example.com': 'sf_valid-test-key' });
		const masked = (await settingService.get(c)).sendflareTokens;
		for (const patch of [
			masked, null, [], {}, { 'unlisted.test': 'x' }, { 'not a domain': '' },
			{ 'example.com': null }, { 'example.com': '  ' }, { 'example.com': 'a\nb' },
			{ 'example.com': 'x', '@EXAMPLE.COM': 'y' }, { 'example.com': '', 'sub.test': '******' }
		]) {
			await expect(save(patch)).rejects.toMatchObject({ code: 400 });
		}
		await expect(settingService.set(c, { sendflareTokens: { 'example.com': '' }, title: 'other' }))
			.rejects.toMatchObject({ code: 400 });
		expect(await getSendflareToken(c, 'example.com')).toBe('sf_valid-test-key');
	});

	it('公开配置不读取 Sendflare 表', async () => {
		await save({ 'example.com': 'sf_private-test-key' });
		c.env.db.prepare.mockClear();
		expect(await settingService.websiteConfig(c)).not.toHaveProperty('sendflareTokens');
		expect(c.env.db.prepare).not.toHaveBeenCalled();
	});
});
