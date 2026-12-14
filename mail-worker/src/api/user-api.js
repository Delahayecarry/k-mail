import app from '../hono/hono';
import userService from '../service/user-service';
import result from '../model/result';
import userContext from '../security/user-context';
import accountService from '../service/account-service';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import passkeys from '../service/user-passkey-service';

// 站长密钥不能禁用或删除签发账号（批量操作也一样）。
function protectOwner(c, ids) {
	if (c.get('apiKeyScopes') && ids.map(Number).includes(userContext.getUserId(c))) {
		throw new BizError(t('unauthorized'), 403);
	}
}

app.delete('/user/delete', async (c) => {
	const params = c.req.query();
	// 站长本人只能走带通行密钥确认的账户注销，不允许从管理列表或批量操作删除。
	const ids = (params.userIds || '').split(',').map(Number);
	if (c.env.admin && await c.env.db.prepare(`SELECT 1 FROM user WHERE email COLLATE BINARY = ?
		AND user_id IN (SELECT value FROM json_each(?))`).bind(c.env.admin, JSON.stringify(ids)).first()) {
		throw new BizError(t('ownerDeleteFromProfile'), 403);
	}
	await userService.physicsDelete(c, params);
	return c.json(result.ok());
});

app.put('/user/setPwd', async (c) => {
	await userService.setPwd(c, await c.req.json());
	return c.json(result.ok());
});

app.put('/user/setStatus', async (c) => {
	const params = await c.req.json();
	protectOwner(c, [params.userId]);
	await userService.setStatus(c, params);
	return c.json(result.ok());
});

app.put('/user/setType', async (c) => {
	await userService.setType(c, await c.req.json());
	return c.json(result.ok());
});

app.get('/user/list', async (c) => {
	const data = await userService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/user/passkeys', async c => {
	const data = await passkeys.adminList(c, Number(c.req.query('userId')));
	return c.json(result.ok(data));
});

app.post('/user/passkeys/revoke', async c => {
	const data = await passkeys.adminRevoke(c, await c.req.json().catch(() => null));
	return c.json(result.ok(data));
});

app.post('/user/add', async (c) => {
	const params = await c.req.json();
	// 文档中的添加用户接口创建默认身份的用户，不附带分配角色的权限。
	if (c.get('apiKeyScopes') && params.type !== undefined) throw new BizError(t('unauthorized'), 403);
	await userService.add(c, params);
	return c.json(result.ok());
});

app.put('/user/resetSendCount', async (c) => {
	await userService.resetSendCount(c, await c.req.json());
	return c.json(result.ok());
});

app.put('/user/restore', async (c) => {
	await userService.restore(c, await c.req.json());
	return c.json(result.ok());
});

app.get('/user/allAccount', async (c) => {
	const data = await accountService.allAccount(c, c.req.query());
	return c.json(result.ok(data));
});

app.delete('/user/deleteAccount', async (c) => {
	await accountService.physicsDelete(c, c.req.query());
	return c.json(result.ok());
});


