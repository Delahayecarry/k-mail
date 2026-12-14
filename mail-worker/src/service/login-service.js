import BizError from '../error/biz-error';
import userService from './user-service';
import emailUtils from '../utils/email-utils';
import { isDel, settingConst, userConst } from '../const/entity-const';
import JwtUtils from '../utils/jwt-utils';
import { v4 as uuidv4 } from 'uuid';
import constant from '../const/constant';
import { activeSessions, insertSession, readSession, recordRevocations, renewSession, sessionVersion } from '../security/session-revocation';
import { RENEW_BEFORE } from '../../../shared/session-renewal.mts';
import { sessionId } from '../security/session-id';
import { disconnectSessions } from '../websocket/notify';
import verifyUtils from '../utils/verify-utils';
import accountService from './account-service';
import settingService from './setting-service';
import cryptoUtils from '../utils/crypto-utils';
import turnstileService from './turnstile-service';
import roleService from './role-service';
import regKeyService from './reg-key-service';
import reqUtils from '../utils/req-utils';
import { toUtc } from '../utils/date-uitil';
import { t } from '../i18n/i18n.js';
import verifyRecordService from './verify-record-service';
import securityRateLimit from './security-rate-limit-service';
import legacySessions from './legacy-session-service';

function checkAccount(user) {
	if (!user) throw new BizError(t('notExistUser'));
	if (user.isDel !== isDel.NORMAL) throw new BizError(t('isDelUser'));
	if (user.status !== userConst.status.NORMAL) throw new BizError(t('isBanUser'));
}

async function verifyLoginPassword(user, password) {
	const active = user?.isDel === isDel.NORMAL && user.status === userConst.status.NORMAL;
	if (active && await cryptoUtils.verifyPassword(password, user.salt, user.password)) return;

	// 缺失、不可用的账号和旧版单轮摘要校验失败时，也执行一次当前的密码哈希，减少耗时差异。
	if (!active || cryptoUtils.needsRehash(user.password)) await cryptoUtils.hashPassword(password);
	throw new BizError(t('invalidCredentials'));
}

function webSession(c) {
	const session = c.get('session');
	if (!session || c.get('apiKeyScopes')) throw new BizError(t('unauthorized'), 403);
	return session;
}

async function endSessions(c, session, ids) {
	const { userId } = session.user;
	const removed = await recordRevocations(c.env, session, ids);
	if (removed.length !== ids.length) {
		if (!await readSession(c.env, userId, session.id)) throw new BizError(t('authExpired'), 401);
		throw new BizError(t('sessionChanged'), 409);
	}
	await Promise.all([
		disconnectSessions(c.env, userId, ids),
		legacySessions.remove(c, userId, removed.map(row => row.legacy_hash).filter(Boolean)),
	]);
}

const loginService = {

	async register(c, params, oauth = false) {

		const { email, password, token, code } = params ?? {};
		if (typeof email !== 'string' || typeof password !== 'string') {
			throw new BizError(t('invalidCredentials'), 400);
		}
		// 第三方首次绑定也要经过同一注册额度。
		await securityRateLimit.register(c);
		if (!oauth && (await settingService.loginPolicy(c)).passwordLogin !== 0) {
			throw new BizError(t('passwordLoginDisabled'), 403);
		}

		let { regKey, register, registerVerify, regVerifyCount, minEmailPrefix, emailPrefixFilter } = await settingService.query(c)

		if (oauth) {
			registerVerify = settingConst.registerVerify.CLOSE;
			register = settingConst.register.OPEN;
		}

		if (register === settingConst.register.CLOSE) {
			throw new BizError(t('regDisabled'));
		}

		if (!verifyUtils.isEmail(email)) {
			throw new BizError(t('notEmail'));
		}

		if (emailUtils.getName(email).length < minEmailPrefix) {
			throw new BizError(t('minEmailPrefix', { msg: minEmailPrefix } ));
		}

		if (emailPrefixFilter.some(content => emailUtils.getName(email).includes(content)))  {
			throw new BizError(t('banEmailPrefix'));
		}

		if (emailUtils.getName(email).length > 64) {
			throw new BizError(t('emailLengthLimit'));
		}

		if (password.length > 30) {
			throw new BizError(t('pwdLengthLimit'));
		}

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}

		if (!(await settingService.hasDomain(c, email))) {
			throw new BizError(t('notEmailDomain'));
		}

		// 必须在邀请码和邮箱存在性查询前完成站点配置的人机验证。
		const regVerifyOpen = registerVerify === settingConst.registerVerify.OPEN ||
			(registerVerify === settingConst.registerVerify.COUNT && await verifyRecordService.isOpenRegVerify(c, regVerifyCount));
		if (regVerifyOpen) await turnstileService.verify(c, token);

		const invite = await this.registrationInvite(c, regKey, code);
		let type = invite?.roleId;
		let regKeyId = invite?.regKeyId ?? 0;

		const accountRow = await accountService.selectByEmailIncludeDel(c, email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelUser'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		let defType = null

		if (!type) {
			const roleRow = await roleService.selectDefaultRole(c);
			defType = roleRow.roleId
		}


		const roleRow = await roleService.selectById(c, type || defType);

		if(!roleService.hasAvailDomainPerm(roleRow.availDomain, email)) {

			if (type) {
				throw new BizError(t('noDomainPermRegKey'),403)
			}

			if (defType) {
				throw new BizError(t('noDomainPermReg'),403)
			}

		}

		const { salt, hash } = await cryptoUtils.hashPassword(password);

		if (invite && !await regKeyService.consumeCount(c, invite)) {
			if (regKey === settingConst.regKey.OPEN) {
				throw new BizError(t('invalidRegKey'))
			}
			type = null
			regKeyId = 0
			defType = await this.useDefaultRole(c, email)
		}

		let userId

		try {
			const fields = { email, regKeyId, password: hash, salt, type: type || defType };
			userId = oauth ? await userService.insert(c, fields) : await userService.insertPasswordUser(c, fields);
			await accountService.insert(c, { userId: userId, email, name: emailUtils.getName(email) });
		} catch (error) {
			if (regKeyId) await regKeyService.restoreCount(c, regKeyId);
			throw error
		}

		await userService.updateUserInfo(c, userId, true);

		if (registerVerify === settingConst.registerVerify.COUNT && !regVerifyOpen) {
			const row = await verifyRecordService.increaseRegCount(c);
			return {regVerifyOpen: row.count >= regVerifyCount}
		}

		return {regVerifyOpen}

	},

	async registrationInvite(c, mode, code) {
		const required = mode === settingConst.regKey.OPEN;
		if (!required && mode !== settingConst.regKey.OPTIONAL) return null;
		if (typeof code === 'string' && code.trim()) {
			await securityRateLimit.invite(c);
			const row = await regKeyService.selectByCode(c, code);
			if (row?.count > 0 && toUtc(row.expireTime).isAfter(toUtc())) return row;
		}
		if (required) throw new BizError(t('invalidRegKey'));
		return null;
	},

	async useDefaultRole(c, email) {
		const defaultRole = await roleService.selectDefaultRole(c)
		if (!roleService.hasAvailDomainPerm(defaultRole.availDomain, email)) {
			throw new BizError(t('noDomainPermReg'), 403)
		}
		return defaultRole.roleId
	},

	async login(c, params) {
		const { email, password, token } = params ?? {};
		if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
			throw new BizError(t('invalidCredentials'), 400);
		}
		if ((await settingService.loginPolicy(c)).passwordLogin !== 0) {
			throw new BizError(t('passwordLoginDisabled'), 403);
		}

		await securityRateLimit.loginCredentials(c, email);
		const { loginVerify, loginVerifyCount = 1 } = await settingService.query(c);
		if (loginVerify === settingConst.loginVerify.OPEN ||
			(loginVerify === settingConst.loginVerify.COUNT && !await verifyRecordService.consumeLoginAttempt(c, loginVerifyCount))) {
			await turnstileService.verify(c, token);
		}

		const userRow = await userService.selectByEmailIncludeDel(c, email);
		await verifyLoginPassword(userRow, password);
		await securityRateLimit.loginSuccess(c, email);
		const upgraded = await userService.upgradePasswordHash(c, userRow, password);
		if (upgraded) userRow.password = upgraded.password;
		return this.issueSession(c, userRow);
	},

	// 仅接受经 WebAuthn 或已绑定的 OAuth 身份确认的内部用户 ID，签发前重新检查账号。
	async loginVerifiedUser(c, userId, expectedEmail, passkeyId) {
		const user = await userService.selectByIdIncludeDel(c, userId);
		checkAccount(user);
		if (expectedEmail !== undefined && user.email !== expectedEmail) throw new BizError(t('identityMismatch'), 403);
		return this.issueSession(c, user, passkeyId);
	},

	async issueSession(c, userRow, passkeyId) {
		const version = await sessionVersion(c.env, userRow);
		const { userId } = userRow;
		const uuid = uuidv4();
		const agent = await userService.updateUserInfo(c, userId);
		const now = Date.now();
		const expiresAt = (Math.floor(now / 1000) + constant.TOKEN_EXPIRE) * 1000;
		const jwt = await JwtUtils.generateToken(c, { userId, token: uuid, gen: constant.AUTH_GEN, exp: expiresAt / 1000 });
		const removed = await insertSession(c.env, userRow, version, await sessionId(uuid), expiresAt,
			{ ...agent, ip: reqUtils.sessionIp(c), loginAt: new Date(now).toISOString() }, passkeyId);
		if (!removed) throw new BizError(t('authExpired'), 401);
		await disconnectSessions(c.env, userId, removed);
		return jwt;
	},

	async listSessions(c) {
		const { id, user, iat } = webSession(c);
		const active = await activeSessions(c.env, user.userId);
		const current = active.find(item => item.sessionId === id);
		if (!current) throw new BizError(t('authExpired'), 401);
		const visits = await legacySessions.list(c, user.userId, active.map(row => row.legacyHash).filter(Boolean));
		return [current, ...active.filter(item => item !== current)].map(item => {
			const login = item.details && JSON.parse(item.details);
			const visit = visits.get(item.legacyHash);
			const details = login ?? visit;
			return {
				sessionId: item.sessionId,
				current: item === current, legacy: !login,
				device: details?.device || '', browser: details?.browser || '', os: details?.os || '',
				ip: item === current && !login ? reqUtils.sessionIp(c) : details?.ip || '',
				loginAt: details?.loginAt ?? (item === current && iat ? new Date(iat * 1000).toISOString() : null),
				observedAt: visit?.observedAt
			};
		});
	},

	async refreshSession(c) {
		const session = webSession(c);
		// 无 exp 的旧会话按原来的 KV 剩余有效期过渡，不能靠续期永久保留旧凭据。
		if (!session.exp || session.exp > Math.floor(Date.now() / 1000) + RENEW_BEFORE) return null;
		const expiresAt = await renewSession(c.env, session);
		if (!expiresAt) throw new BizError(t('authExpired'), 401);
		const token = await JwtUtils.generateToken(c, {
			userId: session.user.userId, token: session.token, gen: constant.AUTH_GEN, exp: expiresAt / 1000
		});
		return { token };
	},

	async revokeSessions(c, input) {
		const session = webSession(c);
		const ids = input?.sessionIds;
		// 只撤销用户确认的具体目标，确认期间的新登录不受影响。退出自己使用原 /logout。
		if (!Array.isArray(ids) || !ids.length || ids.length > 10 ||
			ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) ||
			new Set(ids).size !== ids.length || ids.includes(session.id)) {
			throw new BizError(t('invalidSessionSelection'), 400);
		}
		await endSessions(c, session, ids);
		return this.listSessions(c);
	},

	async logout(c) {
		const session = webSession(c);
		await endSessions(c, session, [session.id]);
	}

};

export default loginService;
