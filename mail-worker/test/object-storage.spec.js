import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import attService from '../src/service/att-service';
import r2Service from '../src/service/r2-service';
import settingService from '../src/service/setting-service';
import s3Service from '../src/service/s3-service';
import fileUtils, { isObjectKey } from '../src/utils/file-utils';

vi.mock('../src/websocket/hub', () => ({ MailHub: class {} }));

const hash = '0123456789abcdef0123456789abcdef';
const attachment = `attachments/${hash}.eml`;
const background = `static/background/${hash}.jpeg`;
const request = (env, path) => worker.fetch(new Request('https://mail.example.test' + path), env, {});

afterEach(() => vi.restoreAllMocks());

describe('对象存储与系统 KV 隔离', () => {
	it('两个 OSS 入口和文件直链都在访问存储之前拒绝系统键及非规范路径', async () => {
		const settings = vi.spyOn(settingService, 'query').mockResolvedValue({});
		const env = { kv: { get: vi.fn(), getWithMetadata: vi.fn() } };
		const paths = ['/static/config.json', '/attachments/setting:', '/static/background/private.json'];
		for (const prefix of ['/oss/', '/api/oss/']) {
			for (const key of [
				'public_key:', 'setting:', 'auth-uid:42', 'other', 'setting%3A', 'attachments/%2e%2e/setting:',
				'attachments%2Fsetting:', 'attachments/%252e%252e%252fsetting:', attachment + '/oss/extra',
				attachment + '%2fextra', background + '.html', 'static/background/' + hash + '.png%00'
			]) paths.push(prefix + key);
		}
		for (const path of paths) {
			expect((await request(env, path)).status, path).toBe(404);
		}
		expect(settings).not.toHaveBeenCalled();
		expect(env.kv.get).not.toHaveBeenCalled();
		expect(env.kv.getWithMetadata).not.toHaveBeenCalled();
	});

	it('不能经内部文件接口读写系统键，批量删除先检查整批', async () => {
		const c = { env: { kv: { getWithMetadata: vi.fn(), delete: vi.fn(), put: vi.fn() } } };
		const settings = vi.spyOn(settingService, 'query').mockResolvedValue({});
		await expect(r2Service.getObj(c, 'setting:')).resolves.toBeNull();
		await expect(r2Service.putObj(c, 'setting:', 'invalid', {})).rejects.toThrow('Invalid object key');
		await expect(r2Service.delete(c, [attachment, 'setting:'])).rejects.toThrow('Invalid object key');
		expect(settings).not.toHaveBeenCalled();
		expect(c.env.kv.delete).not.toHaveBeenCalled();
		expect(c.env.kv.put).not.toHaveBeenCalled();
	});

	it('旧版特殊后缀仅供内部清理，分隔符和控制字符始终拒绝', async () => {
		vi.spyOn(settingService, 'query').mockResolvedValue({});
		const remove = vi.fn();
		const c = { env: { kv: { delete: remove } } };
		for (const suffix of ['.文档', '.old file', '.']) {
			const key = 'attachments/' + hash + suffix;
			expect(await r2Service.getObj(c, key)).toBeNull();
			await expect(r2Service.putObj(c, key, 'invalid', {})).rejects.toThrow('Invalid object key');
			await r2Service.delete(c, key);
			expect(remove).toHaveBeenLastCalledWith(key);
		}
		for (const suffix of ['.a/b', '.a\\b', '.a%2fb', '.a:b', '.a\n', '.a\0', '.a.b', '.\u2028', '.\u202e']) {
			await expect(r2Service.delete(c, 'attachments/' + hash + suffix)).rejects.toThrow('Invalid object key');
		}
		expect(remove).toHaveBeenCalledTimes(3);
	});

	it('回收任务跳过非附件键，不记录键值，不吞掉真实的存储故障', async () => {
		vi.spyOn(settingService, 'query').mockResolvedValue({});
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const remove = vi.fn();
		const c = { env: { kv: { delete: remove } } };
		const legacy = 'attachments/' + hash + '.文件';
		await attService.batchDelete(c, [attachment, 'setting:', null, background, legacy, 'attachments/unknown']);
		expect(remove.mock.calls).toEqual([[attachment], [legacy]]);
		expect(warn.mock.calls).toEqual([['跳过无效附件引用，数量', 4]]);
		remove.mockRejectedValueOnce(new Error('storage unavailable'));
		await expect(attService.batchDelete(c, [attachment])).rejects.toThrow('storage unavailable');
	});

	it('原有附件、背景和无后缀对象仍可通过 KV 的每个入口读取', async () => {
		vi.spyOn(settingService, 'query').mockResolvedValue({});
		const getWithMetadata = vi.fn(async () => ({ value: 'file', metadata: { contentType: 'image/jpeg' } }));
		const env = { kv: { getWithMetadata } };
		for (const key of [attachment, background, 'attachments/' + hash]) {
			for (const prefix of ['/oss/', '/api/oss/', '/']) {
				const response = await request(env, prefix + key);
				expect(response.status).toBe(200);
				expect(await response.text()).toBe('file');
				expect(response.headers.get('Content-Security-Policy')).toBe('sandbox');
				expect(getWithMetadata).toHaveBeenLastCalledWith(key, { type: 'arrayBuffer' });
			}
		}
		getWithMetadata.mockResolvedValueOnce({ value: null });
		expect((await request(env, '/oss/' + attachment)).status).toBe(404);
	});

	it('R2、S3 使用同一入口并保留文件头及缺失对象的处理', async () => {
		const settings = vi.spyOn(settingService, 'query').mockResolvedValue({});
		const get = vi.fn().mockResolvedValue({ body: 'r2', httpMetadata: { contentType: 'text/html' } });
		const env = { r2: { get } };
		const r2 = await request(env, '/' + attachment);
		expect(r2.headers.get('Content-Type')).toBe('application/octet-stream');
		expect(await r2.text()).toBe('r2');
		expect(get).toHaveBeenCalledWith(attachment);

		settings.mockResolvedValue({ bucket: 'files', endpoint: 'local', s3AccessKey: 'test', s3SecretKey: 'test' });
		const s3 = vi.spyOn(s3Service, 'getObj').mockResolvedValueOnce(new Response('s3')).mockRejectedValueOnce({ name: 'NoSuchKey' });
		expect(await (await request(env, '/oss/' + background)).text()).toBe('s3');
		expect((await request(env, '/oss/' + background)).status).toBe(404);
		expect((await request(env, '/oss/setting:')).status).toBe(404);
		expect(s3).toHaveBeenCalledTimes(2);
	});

	it('文件名不改变对象目录，保留合法后缀，异常后缀退回内容摘要', async () => {
		const digest = await fileUtils.getBuffHash(new Uint8Array([1, 2]));
		for (const [file, ext] of [
			['mail.eml', '.eml'], ['file.tar.gz', '.gz'], ['image.svg+xml', '.svg+xml'], ['邮件.PDF', '.PDF'],
			['LICENSE', ''], [undefined, ''], ['foo.txt/other', ''], ['x.unsafe%2ffile', ''], ['x.abc\n', '']
		]) {
			expect(fileUtils.getExtFileName(file)).toBe(ext);
			expect(isObjectKey('attachments/' + digest + ext)).toBe(true);
		}
	});
});
