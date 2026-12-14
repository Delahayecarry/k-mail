import app from '../hono/hono';
import emailService from '../service/email-service';
import result from '../model/result';
import subWorkerService from '../service/sub-worker-service';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import proxyService from '../service/proxy-service';

app.get('/allEmail/list', async (c) => {
	if (!Number(c.req.query('emailId')) && !c.req.query('detailId') && !c.req.query('text') && !c.req.query('startDate') && !c.req.query('endDate')) {
		await subWorkerService.syncInBackground(c);
	}
	const data = await emailService.allList(c, c.req.query());
	if (c.req.query('detailId')) await proxyService.attachImages(c, data.list[0]);
	return c.json(result.ok(data));
})

app.delete('/allEmail/delete', async (c) => {
	const list = await emailService.physicsDelete(c, c.req.query());
	return c.json(result.ok(list));
})

function cleanupQuery(c) {
	if (Object.values(c.req.queries()).some(values => values.length !== 1)) {
		throw new BizError(t('invalidCleanupFilters'), 400);
	}
	return c.req.query();
}

// 沿用 /allEmail/batchDelete 的 all-email:delete 权限，预览不返回邮件内容。
app.get('/allEmail/batchDelete/preview', async (c) => {
	return c.json(result.ok(await emailService.previewBatchDelete(c, cleanupQuery(c))));
})

app.delete('/allEmail/batchDelete', async (c) => {
	return c.json(result.ok(await emailService.batchDelete(c, cleanupQuery(c))));
})

app.get('/allEmail/latest', async (c) => {
	const list = await emailService.allEmailLatest(c, c.req.query());
	return c.json(result.ok(list));
})
