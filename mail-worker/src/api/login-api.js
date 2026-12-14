import app from '../hono/hono';
import loginService from '../service/login-service';
import result from '../model/result';

app.post('/login', async (c) => {
	const token = await loginService.login(c, await c.req.json().catch(() => null));
	return c.json(result.ok({ token: token }));
});

app.post('/register', async (c) => {
	const jwt = await loginService.register(c, await c.req.json().catch(() => null));
	return c.json(result.ok(jwt));
});

app.delete('/logout', async (c) => {
	await loginService.logout(c);
	return c.json(result.ok());
});

