import { userConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import userContext from '../security/user-context';
import cryptoUtils from '../utils/crypto-utils';
import { relyingParty } from '../utils/passkey-utils';
import oauthService from './oauth-service';
import securityRateLimit from './security-rate-limit-service';
import userPasskeys from './user-passkey-service';
import userService from './user-service';

const mismatch = () => new BizError(t('identityMismatch'), 403);

// 重新授权只读取提供商签发的身份，不新建关联、不覆盖已有绑定，也不签发登录会话。
async function verifyLinkedIdentity(c, userId, oauth) {
	const { origin } = relyingParty(c);
	const { provider, code, redirectUri } = oauth;
	if (redirectUri !== origin + '/login' || typeof code !== 'string' || !code || code.length > 4096 ||
		!['github', 'google', 'linuxdo'].includes(provider)) throw mismatch();
	await securityRateLimit.consume(c, 'passkey-reauth', String(userId), 10, 60);
	const linked = await c.env.db.prepare('SELECT oauth_user_id AS id FROM oauth WHERE user_id = ? AND platform = ?')
		.bind(userId, provider).first();
	if (!linked?.id) throw mismatch();
	let verified;
	try {
		const method = provider === 'linuxdo' ? 'linuxDoIdentity' : provider + 'Identity';
		verified = await oauthService[method](c, { code, redirectUri });
	} catch {
		throw mismatch();
	}
	if (verified.platform !== provider || verified.oauthUserId !== linked.id) throw mismatch();
}

// 每次只接受一种新鲜的身份凭据。返回批准操作的个人 Passkey ID，供最终写入时复核。
export async function verifyPersonalIdentity(c, userId, action, input) {
	const session = userContext.getUser(c);
	if (!userId || session?.userId !== userId || c.get('apiKeyScopes')) throw new BizError(t('unauthorized'), 403);
	const { password, proof, oauth } = input;
	if ([password, proof, oauth].filter(value => value != null).length !== 1) {
		throw new BizError(t('identityRequired'), 403);
	}
	if (proof != null) return userPasskeys.verify(c, userId, action, input);
	const row = await userService.selectById(c, userId);
	if (!row || row.status !== userConst.status.NORMAL || row.email !== session.email) {
		throw new BizError(t('unauthorized'), 403);
	}
	if (oauth != null) {
		await verifyLinkedIdentity(c, userId, oauth);
	} else {
		await securityRateLimit.loginCredentials(c, row.email);
		if (!await cryptoUtils.verifyPassword(password, row.salt, row.password)) {
			throw new BizError(t('IncorrectPwd'), 403);
		}
		await securityRateLimit.loginSuccess(c, row.email);
	}
	return null;
}
