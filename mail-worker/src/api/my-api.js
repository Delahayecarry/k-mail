import app from '../hono/hono';
import userService from '../service/user-service';
import loginService from '../service/login-service';
import legacySessions from '../service/legacy-session-service';
import userAppearance from '../service/user-appearance-service';
import result from '../model/result';
import userContext from '../security/user-context';

app.get('/my/loginUserInfo', async (c) => {
	const scopes = c.get('apiKeyScopes');
	const [user, appearance] = await Promise.all([
		userService.loginUserInfo(c, userContext.getUserId(c)),
		// 读取失败时省略字段，避免客户端将本地默认值当作首次迁移覆盖云端。
		scopes ? undefined : userAppearance.get(c).catch(() => {
			console.warn('Unable to load account appearance');
		}),
		// 已登录设备重新打开工作台即可补齐信息，补录失败不影响收信。
		legacySessions.observe(c).catch(() => {
			console.warn('Unable to record legacy session details');
		}),
	]);
	if (scopes) user.permKeys = scopes;
	if (appearance !== undefined) user.appearance = appearance;
	return c.json(result.ok(user));
});

app.get('/my/sessions', async (c) => {
	return c.json(result.ok(await loginService.listSessions(c)));
});

app.post('/my/sessions/refresh', async (c) => {
	return c.json(result.ok(await loginService.refreshSession(c)));
});

app.post('/my/sessions/revoke', async (c) => {
	const input = await c.req.json().catch(() => null);
	return c.json(result.ok(await loginService.revokeSessions(c, input)));
});

app.put('/my/appearance', async (c) => {
	const value = await c.req.json().catch(() => null);
	return c.json(result.ok(await userAppearance.save(c, value, c.req.query('initial') === '1')));
});

app.put('/my/resetPassword', async (c) => {
	await userService.resetPassword(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.delete('/my/delete', async (c) => {
	await userService.delete(c, userContext.getUserId(c), await c.req.json().catch(() => null));
	return c.json(result.ok());
});


