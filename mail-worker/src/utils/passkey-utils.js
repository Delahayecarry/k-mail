import { decodeClientDataJSON } from '@simplewebauthn/server/helpers';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { allowedApiOrigin } from '../security/response-headers';

export const TTL = 120_000;
export const ALGORITHMS = [-7, -257]; // ES256 / RS256
export const invalidPasskey = () => new BizError(t('passkeyInvalid'), 403);
export const wrongOrigin = () => new BizError(t('passkeyOrigin'), 403);
export const passkeyChanged = () => new BizError(t('passkeyChanged'), 409);

// 仅接受本站或管理员在 CORS 配置里明确允许的前端。首次绑定后，所有凭证固定在同一来源。
export function relyingParty(c) {
	const origin = c.req.header('Origin');
	if (!allowedApiOrigin(origin, c.req.url, c.env.cors_allowed_origins)) throw wrongOrigin();
	const url = new URL(origin);
	if (url.origin !== origin || !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))) {
		throw wrongOrigin();
	}
	return { origin, rpID: url.hostname };
}

export function deviceName(input) {
	const name = typeof input?.name === 'string' ? input.name.trim() : '';
	if (!name || name.length > 40) throw new BizError(t('passkeyName'), 400);
	return name;
}

export async function verifyResponse(verify, options) {
	try {
		const client = decodeClientDataJSON(options.response.response.clientDataJSON);
		if (client.crossOrigin || client.topOrigin) throw invalidPasskey();
		const result = await verify({ requireUserVerification: true, ...options });
		if (!result.verified) throw invalidPasskey();
		return result;
	} catch {
		// 验证库的异常可能包含客户端数据或挑战值，不写日志也不原样返回。
		throw invalidPasskey();
	}
}
