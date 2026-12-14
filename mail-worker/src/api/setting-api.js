import app from '../hono/hono';
import result from '../model/result';
import settingService from '../service/setting-service';
import userContext from "../security/user-context";
import mailDomainService from '../service/mail-domain-service';
import subWorkerService from '../service/sub-worker-service';
import upstreamService from '../service/upstream-service';
import turnstileService from '../service/turnstile-service';

app.put('/setting/set', async (c) => {
	await settingService.set(c, await c.req.json());
	return c.json(result.ok());
});

app.get('/setting/query', async (c) => {
	const setting = await settingService.get(c);
	return c.json(result.ok(setting));
});

// 仅验证当前站点已保存的配置，不接收密钥，不消费任何业务操作的次数。
app.post('/setting/turnstileTest', async c => {
	const input = await c.req.json().catch(() => null);
	await turnstileService.verify(c, input?.token, { diagnostic: true });
	return c.json(result.ok());
});

app.get('/setting/runtime', async (c) => {
	const runtime = await settingService.runtime(c);
	return c.json(result.ok(runtime));
});

app.get('/setting/websiteConfig', async (c) => {
	const setting = await settingService.websiteConfig(c);
	return c.json(result.ok(setting));
})

app.put('/setting/setBackground', async (c) => {
	const key = await settingService.setBackground(c, await c.req.json());
	return c.json(result.ok(key));
});

app.delete('/setting/deleteBackground', async (c) => {
	await settingService.deleteBackground(c);
	return c.json(result.ok());
});

app.put('/setting/setBlacklist', async (c) => {
	const setting = await settingService.setBlacklist(c, await c.req.json());
	return c.json(result.ok(setting));
})


// 邮箱域名：部署变量里的只读，后台可以添加 / 删除；添加时顺便检查 MX 是否接入了 Cloudflare 邮件路由
app.get('/setting/domainList', async (c) => {
	return c.json(result.ok(await mailDomainService.list(c)));
});

app.get('/setting/domainCheck', async (c) => {
	return c.json(result.ok(await mailDomainService.checkMx(c.req.query('domain'))));
});

app.post('/setting/domainAdd', async (c) => {
	const { domain } = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await mailDomainService.add(c, domain)));
});

app.delete('/setting/domainDelete', async (c) => {
	await mailDomainService.remove(c, c.req.query('domain'));
	return c.json(result.ok());
});

// 收信子服务器：其他 Worker 上的 mail-sub-worker 收信暂存，主站增量拉取
app.get('/setting/subWorkerList', async (c) => {
	return c.json(result.ok(await subWorkerService.list(c)));
});

app.post('/setting/subWorkerTest', async (c) => {
	return c.json(result.ok(await subWorkerService.test(c, await c.req.json().catch(() => ({})))));
});

app.post('/setting/subWorkerAdd', async (c) => {
	return c.json(result.ok(await subWorkerService.add(c, await c.req.json().catch(() => ({})))));
});

app.put('/setting/subWorkerUpdate', async (c) => {
	return c.json(result.ok(await subWorkerService.update(c, await c.req.json().catch(() => ({})))));
});

app.post('/setting/subWorkerRefresh', async (c) => {
	const { id } = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await subWorkerService.refreshDomains(c, id)));
});

app.post('/setting/subWorkerSync', async (c) => {
	const { id, retry } = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await subWorkerService.syncNow(c, id, retry === true)));
});

app.post('/setting/subWorkerRebindPreview', async (c) => {
	const { id } = await c.req.json();
	return c.json(result.ok(await subWorkerService.previewRebind(c, id)));
});

app.post('/setting/subWorkerRebind', async (c) => {
	return c.json(result.ok(await subWorkerService.rebind(c, await c.req.json())));
});

app.delete('/setting/subWorkerDelete', async (c) => {
	await subWorkerService.remove(c, c.req.query('id'));
	return c.json(result.ok());
});

// 检查更新：Worker 代查上游仓库最近的提交并缓存，后台拿它和当前部署的提交比较
app.get('/setting/upstreamCommits', async (c) => {
	return c.json(result.ok(await upstreamService.commits(c, c.req.query('force') === '1')));
});
