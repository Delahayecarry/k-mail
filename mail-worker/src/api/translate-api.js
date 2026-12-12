import app from '../hono/hono';
import result from '../model/result';
import userContext from '../security/user-context';
import translateService from '../service/translate-service';
import mailShareService from '../service/mail-share-service';
import translateProviderService from '../service/translate-provider-service';

const body = c => c.req.json().catch(() => ({}));
const formatOf = params => (params.format === 'html' ? 'html' : 'text');

// 站点管理员不计每日次数
const isAdmin = (c, user) => user.email === c.env.admin;
const userQuota = (c, user) => isAdmin(c, user) ? null : { scope: 'translate-user', subject: user.userId };

// 服务名和模型配置仅对站点管理员可见，缓存命中也走相同的过滤。
const forViewer = (data, showDetails) => {
	if (showDetails) return data;
	const { provider, model, ...rest } = data;
	return rest;
};

app.post('/email/translate', async (c) => {
	const params = await body(c);
	const user = userContext.getUser(c);
	const email = await translateService.userEmail(c, params.emailId, user.userId);
	const data = await translateService.translate(c, email, params.lang, userQuota(c, user), formatOf(params));
	return c.json(result.ok(forViewer(data, isAdmin(c, user))));
});

app.post('/allEmail/translate', async (c) => {
	const params = await body(c);
	const user = userContext.getUser(c);
	const email = await translateService.anyEmail(c, params.emailId);
	const data = await translateService.translate(c, email, params.lang, userQuota(c, user), formatOf(params));
	return c.json(result.ok(forViewer(data, isAdmin(c, user))));
});

// 免登录，凭分享 token 访问，按 IP 计每日次数
app.post('/mail-share/translate', async (c) => {
	const params = await body(c);
	const email = await mailShareService.translateSource(c, params);
	const quota = { scope: 'translate-share-ip', subject: c.req.header('CF-Connecting-IP') || 'unknown' };
	const data = await translateService.translate(c, email, params.lang, quota, formatOf(params));
	return c.json(result.ok(forViewer(data, false)));
});

app.get('/setting/translateCacheStats', async (c) => {
	return c.json(result.ok(await translateService.cacheStats(c)));
});

app.delete('/setting/translateCacheClear', async (c) => {
	return c.json(result.ok(await translateService.clearCache(c)));
});

app.post('/setting/translateProvider/save', async (c) => {
	return c.json(result.ok(await translateProviderService.save(c, await body(c))));
});

app.put('/setting/translateProvider/toggle', async (c) => {
	return c.json(result.ok(await translateProviderService.toggle(c, await body(c))));
});

app.put('/setting/translateProvider/sort', async (c) => {
	return c.json(result.ok(await translateProviderService.sort(c, await body(c))));
});

app.delete('/setting/translateProvider/delete', async (c) => {
	return c.json(result.ok(await translateProviderService.remove(c, c.req.query())));
});

app.post('/setting/translateModels', async (c) => {
	const data = await translateService.models(c, await body(c));
	return c.json(result.ok(data));
});

app.post('/setting/translateTest', async (c) => {
	const data = await translateService.test(c, await body(c));
	return c.json(result.ok(data));
});
