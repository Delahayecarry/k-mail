import BizError from '../error/biz-error';
import constant from '../const/constant';
import jwtUtils from '../utils/jwt-utils';
import KvConst from '../const/kv-const';
import userContext from './user-context';
import dayjs from 'dayjs';
import userService from '../service/user-service';
import permService from '../service/perm-service';
import apiKeyService, { API_KEY_PREFIX } from '../service/api-key-service';
import { t } from '../i18n/i18n'
import app from '../hono/hono';

const exclude = [
	'/login',
	'/register',
	'/oss',
	'/setting/websiteConfig',
	'/webhooks',
	'/init',
	'/public/genToken',
	'/mail-share/read',
	'/mail-share/content',
	'/mail-share/translate',
	'/telegram',
	'/test',
	'/oauth',
	'/subWorker/notify'
];

const requirePerms = [
	'/email/send',
	'/email/delete',
	'/email/trash/',
	'/account/list',
	'/account/delete',
	'/account/batchDelete',
	'/account/add',
	'/account/random',
	'/mail-share/',
	'/my/delete',
	'/my/telegram',
	'/analysis/echarts',
	'/role/add',
	'/role/list',
	'/role/delete',
	'/role/tree',
	'/role/set',
	'/role/setDefault',
	'/allEmail/list',
	'/allEmail/delete',
	'/allEmail/batchDelete',
	'/allEmail/latest',
	'/allEmail/translate',
	'/setting/setBackground',
	'/setting/deleteBackground',
	'/setting/set',
	'/setting/query',
	'/setting/runtime',
	'/setting/setBlacklist',
	'/setting/translateTest',
	'/setting/translateModels',
	'/setting/translateCacheStats',
	'/setting/translateCacheClear',
	'/setting/translateProvider/',
	'/setting/tgBot',
	'/setting/domainList',
	'/setting/domainCheck',
	'/setting/domainAdd',
	'/setting/domainDelete',
	'/setting/subWorker',
	'/setting/upstreamCommits',
	'/user/delete',
	'/user/setPwd',
	'/user/setStatus',
	'/user/setType',
	'/user/list',
	'/user/restore',
	'/user/resetSendCount',
	'/user/add',
	'/user/deleteAccount',
	'/user/allAccount',
	'/regKey/add',
	'/regKey/list',
	'/regKey/delete',
	'/regKey/clearNotUse',
	'/regKey/history'
];

const premKey = {
	'email:delete': ['/email/delete', '/email/trash/'],
	'email:send': ['/email/send'],
	'account:add': ['/account/add', '/account/random'],
	'account:query': ['/account/list'],
	'account:delete': ['/account/delete', '/account/batchDelete'],
	'account:share': ['/mail-share/'],
	'my:delete': ['/my/delete'],
	'my:telegram': ['/my/telegram'],
	'role:add': ['/role/add'],
	'role:set': ['/role/set','/role/setDefault'],
	'role:query': ['/role/list', '/role/tree'],
	'role:delete': ['/role/delete'],
	'user:query': ['/user/list','/user/allAccount'],
	'user:add': ['/user/add'],
	'user:reset-send': ['/user/resetSendCount'],
	'user:set-pwd': ['/user/setPwd'],
	'user:set-status': ['/user/setStatus', '/user/restore'],
	'user:set-type': ['/user/setType'],
	'user:delete': ['/user/delete','/user/deleteAccount'],
	'all-email:query': ['/allEmail/list','/allEmail/latest','/allEmail/translate'],
	'all-email:delete': ['/allEmail/delete','/allEmail/batchDelete'],
	'setting:query': ['/setting/query', '/setting/runtime', '/setting/translateCacheStats', '/setting/domainList', '/setting/domainCheck', '/setting/subWorkerList', '/setting/upstreamCommits'],
	'setting:set': ['/setting/set', '/setting/setBackground','/setting/deleteBackground','/setting/setBlacklist','/setting/translateTest','/setting/translateModels','/setting/translateCacheClear','/setting/translateProvider/','/setting/tgBot','/setting/domainAdd','/setting/domainDelete','/setting/subWorkerTest','/setting/subWorkerAdd','/setting/subWorkerUpdate','/setting/subWorkerRefresh','/setting/subWorkerSync','/setting/subWorkerRebind','/setting/subWorkerDelete'],
	'analysis:query': ['/analysis/echarts'],
	'reg-key:add': ['/regKey/add'],
	'reg-key:query': ['/regKey/list','/regKey/history'],
	'reg-key:delete': ['/regKey/delete','/regKey/clearNotUse'],
};

app.use('*', async (c, next) => {

	const path = c.req.path;
	const credential = c.req.header(constant.TOKEN_HEADER);
	if (credential?.startsWith(API_KEY_PREFIX)) {
		await apiKeyService.authenticate(c, credential);
		return next();
	}

	const index = exclude.findIndex(item => {
		return path.startsWith(item);
	});

	if (index > -1) {
		return await next();
	}

	if (path.startsWith('/public')) {

		const userPublicToken = await c.env.kv.get(KvConst.PUBLIC_KEY);
		if (!credential || credential !== userPublicToken) {
			throw new BizError(t('publicTokenFail'), 401);
		}
		return await next();
	}


	const result = credential && await jwtUtils.verifyToken(c, credential);

	if (!result || result.gen !== constant.AUTH_GEN) {
		throw new BizError(t('authExpired'), 401);
	}

	const { userId, token } = result;
	const authInfo = await c.env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });

	if (!authInfo) {
		throw new BizError(t('authExpired'), 401);
	}

	if (!authInfo.tokens.includes(token)) {
		throw new BizError(t('authExpired'), 401);
	}

	const permIndex = requirePerms.findIndex(item => {
		return path.startsWith(item);
	});

	if (permIndex > -1) {

		const permKeys = await permService.userPermKeys(c, authInfo.user.userId);

		const userPaths = permKeyToPaths(permKeys);

		const userPermIndex = userPaths.findIndex(item => {
			return path.startsWith(item);
		});

		if (userPermIndex === -1 && authInfo.user.email !== c.env.admin) {
			throw new BizError(t('unauthorized'), 403);
		}

	}

	const refreshTime = dayjs(authInfo.refreshTime).startOf('day');
	const nowTime = dayjs().startOf('day')

	if (!nowTime.isSame(refreshTime)) {
		authInfo.refreshTime = dayjs().toISOString();
		await userService.updateUserInfo(c, authInfo.user.userId);
		await userContext.saveAuthInfo(c, userId, authInfo);
	}

	c.set('user',authInfo.user)
	c.set('session', { token, iat: result.iat, authInfo });

	return await next();
});

function permKeyToPaths(permKeys) {

	const paths = [];

	for (const key of permKeys) {
		const routeList = premKey[key];
		if (routeList && Array.isArray(routeList)) {
			paths.push(...routeList);
		}
	}
	return paths;
}
