import app from '../hono/hono';
import telegramService from '../service/telegram-service';
import userTelegramService from '../service/user-telegram-service';
import userContext from '../security/user-context';
import result from '../model/result';

app.get('/telegram/getEmail/:token', async (c) => {
	const nonce = crypto.randomUUID().replaceAll('-', '');
	const content = await telegramService.getEmailContent(c, c.req.param(), nonce);
	c.header('Cache-Control', 'private, no-store');
	c.header('Referrer-Policy', 'no-referrer');
	c.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
	if (!content) {
		const zh = !c.req.header('accept-language') || c.req.header('accept-language').startsWith('zh');
		c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
		return c.html(`<!doctype html><html lang="${zh ? 'zh' : 'en'}"><meta charset="utf-8">
			<meta name="viewport" content="width=device-width,initial-scale=1">
			<title>K-Mail</title><style>body{font:16px/1.6 system-ui;color-scheme:light dark;text-align:center;
			margin:15vh auto;padding:24px}h1{font-size:21px}a{display:inline-block;background:#4544cf;border-radius:24px;
			padding:10px 22px;text-decoration:none;color:white;margin-top:12px}</style>
			<h1>${zh ? '邮件预览链接已过期或失效' : 'Email preview expired or unavailable'}</h1>
			<p>${zh ? '请登录邮箱查看原始邮件。' : 'Sign in to your mailbox to view the original email.'}</p>
			<a href="/" target="_blank" rel="noopener noreferrer">${zh ? '前往邮箱' : 'Open mailbox'}</a></html>`, 410);
	}
	c.header('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`);
	return c.html(content)
});


// Telegram 机器人 Webhook：用 secret_token 请求头校验，不需要登录
app.post('/telegram/webhook', async (c) => {
	try {
		const ok = await userTelegramService.handleUpdate(c, c.req.header('X-Telegram-Bot-Api-Secret-Token'), await c.req.json().catch(() => null));
		if (!ok) return c.text('Forbidden', 403);
	} catch (e) {
		// 返回 200，避免 Telegram 对同一条消息反复重试
		console.error('Telegram webhook failed:', e);
	}
	return c.json({ ok: true });
});

// 用户自建机器人的 Webhook：每个用户一个地址，口令由该机器人的 token 派生
app.post('/telegram/webhook/u/:userId', async (c) => {
	const userId = Number(c.req.param('userId'));
	if (!Number.isSafeInteger(userId) || userId <= 0) return c.text('Forbidden', 403);
	try {
		const ok = await userTelegramService.handleUpdate(c, c.req.header('X-Telegram-Bot-Api-Secret-Token'), await c.req.json().catch(() => null), userId);
		if (!ok) return c.text('Forbidden', 403);
	} catch (e) {
		console.error('Telegram own bot webhook failed:', e);
	}
	return c.json({ ok: true });
});

// 管理员连接、更换或移除站点机器人
app.put('/setting/tgBot', async (c) => {
	const { token } = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await userTelegramService.setSiteBot(c, token)));
});

app.delete('/setting/tgBot', async (c) => {
	await userTelegramService.removeSiteBot(c);
	return c.json(result.ok());
});

// 系统设置：管理员修改机器人在 Telegram 里显示的名称与介绍
app.get('/setting/tgBotProfile', async (c) => {
	return c.json(result.ok(await userTelegramService.botProfile(c, await userTelegramService.siteToken(c))));
});

app.put('/setting/tgBotProfile', async (c) => {
	await userTelegramService.setBotProfile(c, await userTelegramService.siteToken(c), await c.req.json().catch(() => ({})));
	return c.json(result.ok());
});

// 个人设置：绑定自己的 Telegram，接收发给自己邮箱的新邮件
app.get('/my/telegram', async (c) => {
	return c.json(result.ok(await userTelegramService.status(c, userContext.getUserId(c))));
});

app.get('/my/telegram/bot', async (c) => {
	return c.json(result.ok(await userTelegramService.botCard(c, userContext.getUserId(c))));
});

// 使用自己的机器人：在 @BotFather 建好后把 Token 填进来，名称和介绍可以自己改
app.put('/my/telegram/own-bot', async (c) => {
	const { token } = await c.req.json().catch(() => ({}));
	return c.json(result.ok(await userTelegramService.setOwnBot(c, userContext.getUserId(c), token)));
});

// 一键创建自己的机器人：返回站点机器人的 Start 链接，在 Telegram 里点按钮完成创建
app.post('/my/telegram/create-bot', async (c) => {
	return c.json(result.ok(await userTelegramService.createBotLink(c, userContext.getUserId(c))));
});

app.delete('/my/telegram/own-bot', async (c) => {
	await userTelegramService.removeOwnBot(c, userContext.getUserId(c));
	return c.json(result.ok());
});

app.get('/my/telegram/bot-profile', async (c) => {
	return c.json(result.ok(await userTelegramService.ownBotProfile(c, userContext.getUserId(c))));
});

app.put('/my/telegram/bot-profile', async (c) => {
	await userTelegramService.setOwnBotProfile(c, userContext.getUserId(c), await c.req.json().catch(() => ({})));
	return c.json(result.ok());
});

app.post('/my/telegram/bind', async (c) => {
	return c.json(result.ok(await userTelegramService.createBindLink(c, userContext.getUserId(c))));
});

app.put('/my/telegram/mode', async (c) => {
	const { mode } = await c.req.json().catch(() => ({}));
	await userTelegramService.setMode(c, userContext.getUserId(c), mode);
	return c.json(result.ok());
});

app.delete('/my/telegram', async (c) => {
	await userTelegramService.unbind(c, userContext.getUserId(c));
	return c.json(result.ok());
});
