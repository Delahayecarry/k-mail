import app from '../hono/hono';
import result from '../model/result';
import apiKeyService from '../service/api-key-service';
import passkeys from '../service/api-key-passkey-service';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

app.get('/api-key/passkey/list', async c => {
	const userId = await apiKeyService.owner(c);
	return c.json(result.ok(await passkeys.list(c, userId)));
});

app.post('/api-key/passkey/options', async c => {
	const userId = await apiKeyService.owner(c);
	return c.json(result.ok(await passkeys.options(c, userId, await c.req.json().catch(() => null))));
});

// 旧版页面不能再走独立的注册和移除流程。
for (const action of ['registerOptions', 'register', 'remove']) {
	app.post(`/api-key/passkey/${action}`, async c => {
		await apiKeyService.owner(c);
		throw new BizError(t('passkeyUnified'), 410);
	});
}

app.get('/api-key/list', async c => c.json(result.ok(await apiKeyService.list(c))));

app.post('/api-key/create', async c => {
	const input = await c.req.json().catch(() => null);
	return c.json(result.ok(await apiKeyService.create(c, input)));
});

for (const [method, action] of [
	['PUT', 'update'], ['PUT', 'setPaused'], ['POST', 'rotate'], ['DELETE', 'revoke'],
]) {
	app.on(method, `/api-key/${action}`, async c => {
		const input = method === 'DELETE' ? c.req.query() : await c.req.json().catch(() => null);
		return c.json(result.ok(await apiKeyService.change(c, action, input)));
	});
}
