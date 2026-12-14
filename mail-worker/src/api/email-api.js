import app from '../hono/hono';
import emailService from '../service/email-service';
import result from '../model/result';
import userContext from '../security/user-context';
import attService from '../service/att-service';
import subWorkerService from '../service/sub-worker-service';
import trashService from '../service/trash-service';
import { trashDetail, trashList } from '../service/trash-query';
import proxyService from '../service/proxy-service';

app.get('/email/list', async (c) => {
	// 打开收件箱（第一页）时顺手从收信子服务器拉一次新邮件，拉到后通过 WebSocket 推给页面
	if (!Number(c.req.query('emailId')) && !Number(c.req.query('type')) && !c.req.query('text') && !c.req.query('quick')
		&& !c.req.query('senderDomain') && !c.req.query('senderName')) await subWorkerService.syncInBackground(c);
	const data = await emailService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/detail', async c => {
	const data = await emailService.detail(c, c.req.query('emailId'), userContext.getUserId(c));
	await proxyService.attachImages(c, data);
	return c.json(result.ok(data));
});

app.get('/email/senders', async (c) => {
	const list = await emailService.senders(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.get('/email/latest', async (c) => {
	const list = await emailService.latest(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.delete('/email/delete', async (c) => {
	return c.json(result.ok(await emailService.delete(c, c.req.query(), userContext.getUserId(c))));
});

app.get('/email/trash/list', async c => {
	return c.json(result.ok(await trashList(c, c.req.query(), userContext.getUserId(c))));
});

app.get('/email/trash/detail', async c => {
	return c.json(result.ok(await trashDetail(c, c.req.query('trashId'), userContext.getUserId(c))));
});

app.post('/email/trash/restore', async c => {
	const body = await c.req.json();
	return c.json(result.ok(await trashService.restore(c, body?.trashIds, userContext.getUserId(c))));
});

app.post('/email/trash/purge', async c => {
	const body = await c.req.json();
	return c.json(result.ok(await trashService.purge(c, body?.trashIds, userContext.getUserId(c))));
});

app.get('/email/trash/empty/preview', async c => {
	return c.json(result.ok(await trashService.previewEmpty(c, userContext.getUserId(c))));
});

app.post('/email/trash/empty', async c => {
	const body = await c.req.json();
	return c.json(result.ok(await trashService.empty(c, body?.preview, userContext.getUserId(c))));
});

app.get('/email/attList', async (c) => {
	const attList = await attService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(attList));
});

app.post('/email/send', async (c) => {
	const email = await emailService.send(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(email));
});

app.put('/email/read', async (c) => {
	await emailService.read(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

