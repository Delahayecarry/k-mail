import app from '../hono/hono';
import result from '../model/result';
import apiKeyService from '../service/api-key-service';
import passkeys from '../service/api-key-passkey-service';

app.get('/api-key/passkey/list', async c => {
	const userId = await apiKeyService.owner(c);
	return c.json(result.ok(await passkeys.list(c, userId)));
});

for (const action of ['registerOptions', 'register', 'options', 'remove']) {
	app.post(`/api-key/passkey/${action}`, async c => {
		const userId = await apiKeyService.owner(c);
		const input = await c.req.json().catch(() => null);
		return c.json(result.ok(await passkeys[action](c, userId, input)));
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
