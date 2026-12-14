import BizError from '../error/biz-error';
import settingService from './setting-service';
import { t } from '../i18n/i18n'

const turnstileService = {

	async verify(c, token, { diagnostic = false } = {}) {
		if (typeof token !== 'string' || !token || token.length > 2048) {
			throw new BizError(t('emptyBotToken'),400);
		}

		const { siteKey, secretKey } = await settingService.query(c);
		if (diagnostic && (!siteKey || !secretKey)) throw new BizError(t('turnstileKeysMissing'), 400);
		const body = new URLSearchParams({ secret: secretKey, response: token });
		const ip = c.req.header('cf-connecting-ip');
		if (ip) body.set('remoteip', ip);
		let result;
		try {
			const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
				method: 'POST', body, signal: AbortSignal.timeout(10000)
			});
			if (!res.ok) throw new Error('Siteverify unavailable');
			result = await res.json();
		} catch {
			throw new BizError(t('turnstileUnavailable'), 503);
		}
		if (result?.success === true) return;
		const errors = result?.['error-codes'] || [];
		if (diagnostic && (errors.includes('invalid-input-secret') || errors.includes('missing-input-secret'))) {
			throw new BizError(t('turnstileSecretInvalid'), 400);
		}
		if (errors.includes('timeout-or-duplicate')) throw new BizError(t('turnstileExpired'), 400);
		throw new BizError(t('botVerifyFail'), 400);
	}
};

export default turnstileService;
