import { Hono } from 'hono';
import { cors } from 'hono/cors';
import i18next from 'i18next';
import BizError from '../error/biz-error';
import result from '../model/result';
import { allowedApiOrigin } from '../security/response-headers';

const app = new Hono();

app.use('*', cors({
	origin: (origin, c) => allowedApiOrigin(origin, c.req.url, c.env?.cors_allowed_origins),
	maxAge: 86400
}));

app.onError((err, c) => {
	if (err instanceof BizError) {
		if (err.code === 429 && err.retryAfter) {
			c.header('Retry-After', String(err.retryAfter));
			return c.json(result.fail(err.message, err.code), 429);
		}
		return c.json(result.fail(err.message, err.code));
	}

	// D1/ORM 异常可能含 SQL、绑定值和用户数据。只记录路由模板，避免记录 URL 中的凭据。
	console.error('API request failed', { method: c.req.method, route: c.req.routePath, name: err.name });
	return c.json(result.fail(i18next.t('internalError'), 500));
});

export default app;
