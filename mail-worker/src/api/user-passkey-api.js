import app from '../hono/hono';
import result from '../model/result';
import userContext from '../security/user-context';
import loginService from '../service/login-service';
import passkeys from '../service/user-passkey-service';

// /login 下只有无账号提示的登录流程。管理操作始终从当前用户会话取身份。
app.post('/login/passkey/options', async c => {
	const body = await c.req.json().catch(() => null);
	return c.json(result.ok(await passkeys.loginOptions(c, body)));
});

app.post('/login/passkey', async c => {
	const body = await c.req.json().catch(() => null);
	const { userId, email, retryOptions } = await passkeys.login(c, body);
	if (retryOptions) return c.json(result.ok({ retryOptions }));
	const token = await loginService.loginVerifiedUser(c, userId, email);
	return c.json(result.ok({ token }));
});

app.get('/my/passkey/list', async c => {
	return c.json(result.ok(await passkeys.list(c, userContext.getUserId(c))));
});

for (const action of ['options', 'registerOptions', 'register', 'rename', 'remove', 'enable', 'migrate']) {
	app.post(`/my/passkey/${action}`, async c => {
		const input = await c.req.json().catch(() => null);
		return c.json(result.ok(await passkeys[action](c, userContext.getUserId(c), input)));
	});
}
