import app from '../hono/hono';
import result from '../model/result';
import publicService from '../service/public-service';
import { t } from '../i18n/i18n';

app.post('/public/genToken', (c) => c.json(result.fail(t('publicTokenRetired'), 410), 410));

app.post('/public/emailList', async (c) => {
	const list = await publicService.emailList(c, await c.req.json().catch(() => null));
	return c.json(result.ok(list));
});

app.post('/public/addUser', async (c) => {
	await publicService.addUser(c, await c.req.json().catch(() => null));
	return c.json(result.ok());
});
