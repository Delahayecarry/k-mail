import { afterEach, expect, it, vi } from 'vitest';
import app from '../src/hono/webs';
import settingService from '../src/service/setting-service';
import resendService from '../src/service/resend-service';

afterEach(() => vi.restoreAllMocks());

it('匿名接口不返回底层异常、SQL、绑定值或内部错误码，日志只记路由和类型', async () => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	const policy = vi.spyOn(settingService, 'loginPolicy');
	for (const detail of ['D1_ERROR: no such column: private_value', 'SQLITE_ERROR: private_value',
		'Failed query: SELECT private_value', 'Unexpected private_value']) {
		policy.mockRejectedValueOnce(Object.assign(new Error(detail), { code: 'PRIVATE_CODE' }));
		const response = await app.request('https://mail.example.test/login?extra=private_value', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ email: 'test@example.test', password: 'private_value' }),
		}, {});
		expect(await response.json()).toEqual({ code: 500, message: 'Internal server error' });
	}
	expect(log).toHaveBeenCalledTimes(4);
	expect(JSON.stringify(log.mock.calls)).not.toContain('private_value');
});

it('回调处理失败仍向投递服务返回 HTTP 500，不公开内部错误', async () => {
	vi.spyOn(resendService, 'webhooks').mockRejectedValue(new Error('D1_ERROR: private_value'));
	const response = await app.request('https://mail.example.test/webhooks', { method: 'POST', body: '{}' }, {});
	expect(response.status).toBe(500);
	expect(await response.text()).toBe('Webhook processing failed');
});
