import BizError from '../error/biz-error';
import userService from './user-service';
import emailUtils from '../utils/email-utils';
import { isDel, settingConst, userConst } from '../const/entity-const';
import JwtUtils from '../utils/jwt-utils';
import { v4 as uuidv4 } from 'uuid';
import KvConst from '../const/kv-const';
import constant from '../const/constant';
import userContext from '../security/user-context';
import { activeSessions, recordRevocations } from '../security/session-revocation';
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
	const { user, token, authInfo } = session;
	const { userId } = user;
	const active = await activeSessions(c.env, userId, authInfo.tokens);
	if (!active.has(token)) throw new BizError(t('authExpired'), 401);
	const targets = [...active].filter(([, id]) => ids.includes(id)).map(([key]) => key);
	if (targets.length !== ids.length || !await recordRevocations(c.env, user, active.get(token), ids)) {
		throw new BizError(t('sessionChanged'), 409);
	}

	// 撤销已落库。清理前重读 KV，避免拿请求开始时的旧列表覆盖后来登录的设备。
	async function pruneSessions() {
		const latest = await c.env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });
		if (latest?.user?.userId !== userId || latest.user.email !== user.email) return;
		session.authInfo = latest;
		latest.tokens = latest.tokens.filter(item => !targets.includes(item));
		await userContext.saveAuthInfo(c, userId, latest);
	}
	await Promise.all([
		disconnectSessions(c.env, userId, ids),
		legacySessions.remove(c, userId, targets.filter(item => !authInfo.sessions?.[item])),
		// D1 已生效，KV 短暂限流时，下次登录或续期也会过滤撤销记录。
		pruneSessions().catch(() => console.warn('Unable to prune revoked KV sessions')),
	]);
}

const loginService = {

	async register(c, params, oauth = false) {

		const { email, password, token, code } = params;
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

		let type = null;
		let regKeyId = 0

		if (regKey === settingConst.regKey.OPEN) {
			const result = await this.handleOpenRegKey(c, regKey, code)
			type = result?.type
			regKeyId = result?.regKeyId
		}

		if (regKey === settingConst.regKey.OPTIONAL) {
			const result = await this.handleOpenOptional(c, regKey, code)
			type = result?.type
			regKeyId = result?.regKeyId
		}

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

		let regVerifyOpen = false

		if (registerVerify === settingConst.registerVerify.OPEN) {
			regVerifyOpen = true
			await turnstileService.verify(c,token)
		}

		if (registerVerify === settingConst.registerVerify.COUNT) {
			regVerifyOpen = await verifyRecordService.isOpenRegVerify(c, regVerifyCount);
			if (regVerifyOpen) {
				await turnstileService.verify(c,token)
			}
		}

		const { salt, hash } = await cryptoUtils.hashPassword(password);

		let consumedCode = null
		const usingRegKey = regKey !== settingConst.regKey.CLOSE && type

		if (usingRegKey && !await regKeyService.consumeCount(c, code)) {
			if (regKey === settingConst.regKey.OPEN) {
				throw new BizError(t('noRegKeyCount'))
			}
			type = null
			regKeyId = 0
			defType = await this.useDefaultRole(c, email)
		}

		if (usingRegKey && type) {
			consumedCode = code
		}

		let userId

		try {
			const fields = { email, regKeyId, password: hash, salt, type: type || defType };
			userId = oauth ? await userService.insert(c, fields) : await userService.insertPasswordUser(c, fields);
			await accountService.insert(c, { userId: userId, email, name: emailUtils.getName(email) });
		} catch (error) {
			if (consumedCode) {
				await regKeyService.restoreCount(c, consumedCode)
			}
			throw error
		}

		await userService.updateUserInfo(c, userId, true);

		if (registerVerify === settingConst.registerVerify.COUNT && !regVerifyOpen) {
			const row = await verifyRecordService.increaseRegCount(c);
			return {regVerifyOpen: row.count >= regVerifyCount}
		}

		return {regVerifyOpen}

	},

	async registerVerify() {

	},

	async handleOpenRegKey(c, regKey, code) {

		if (!code) {
			throw new BizError(t('emptyRegKey'));
		}

		const regKeyRow = await regKeyService.selectByCode(c, code);

		if (!regKeyRow) {
			throw new BizError(t('notExistRegKey'));
		}

		if (regKeyRow.count <= 0) {
			throw new BizError(t('noRegKeyCount'));
		}

		if (!toUtc(regKeyRow.expireTime).isAfter(toUtc())) {
			throw new BizError(t('regKeyExpire'));
		}

		return { type: regKeyRow.roleId, regKeyId: regKeyRow.regKeyId };
	},

	async useDefaultRole(c, email) {
		const defaultRole = await roleService.selectDefaultRole(c)
		if (!roleService.hasAvailDomainPerm(defaultRole.availDomain, email)) {
			throw new BizError(t('noDomainPermReg'), 403)
		}
		return defaultRole.roleId
	},

	async handleOpenOptional(c, regKey, code) {

		if (!code) {
			return null
		}

		const regKeyRow = await regKeyService.selectByCode(c, code);

		if (!regKeyRow) {
			return null
		}

		if (regKeyRow.count <= 0 || !toUtc(regKeyRow.expireTime).isAfter(toUtc())) {
			return null
		}

		return { type: regKeyRow.roleId, regKeyId: regKeyRow.regKeyId };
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
		await userService.upgradePasswordHash(c, userRow, password);
		return this.issueSession(c, userRow);
	},

	// 仅接受经 WebAuthn 或已绑定的 OAuth 身份确认的内部用户 ID，签发前重新检查账号。
	async loginVerifiedUser(c, userId, expectedEmail) {
		const user = await userService.selectByIdIncludeDel(c, userId);
		checkAccount(user);
		if (expectedEmail !== undefined && user.email !== expectedEmail) throw new BizError(t('identityMismatch'), 403);
		return this.issueSession(c, user);
	},

	async issueSession(c, userRow) {
		const uuid = uuidv4();
		const jwt = await JwtUtils.generateToken(c,{ userId: userRow.userId, token: uuid, gen: constant.AUTH_GEN });

		const previous = await c.env.kv.get(KvConst.AUTH_INFO + userRow.userId, { type: 'json' });
		const existing = previous?.user?.email === userRow.email ? previous : null;
		const tokens = existing?.tokens.slice(-10) ?? [];
		tokens.push(uuid);
		// 只缓存会话识别所需的身份，新增的用户字段不得自动进入 KV。
		const user = { userId: userRow.userId, email: userRow.email };
		const loginAt = new Date().toISOString();
		const agent = await userService.updateUserInfo(c, userRow.userId);
		const sessions = { ...existing?.sessions, [uuid]: { ...agent, ip: reqUtils.sessionIp(c), loginAt } };
		await userContext.saveAuthInfo(c, userRow.userId, { tokens, sessions, user, refreshTime: loginAt });
		const expired = existing?.tokens.filter(item => !sessions[item] && !tokens.includes(item)) ?? [];
		await legacySessions.remove(c, userRow.userId, expired);
		return jwt;
	},

	async listSessions(c) {
		const { token, authInfo, iat } = webSession(c);
		const user = await userService.selectById(c, authInfo.user.userId);
		if (user?.status !== userConst.status.NORMAL || user.email !== authInfo.user.email) {
			throw new BizError(t('authExpired'), 401);
		}

		const active = await activeSessions(c.env, user.userId, authInfo.tokens);
		if (!active.has(token)) throw new BizError(t('authExpired'), 401);
		const tokens = [...active.keys()];
		const visits = await legacySessions.list(c, { ...authInfo, tokens });
		const others = tokens.filter(item => item !== token).reverse();
		return [token, ...others].map(item => {
			const login = authInfo.sessions?.[item];
			const visit = visits.get(item);
			const details = login ?? visit;
			return {
				sessionId: active.get(item),
				current: item === token, legacy: !login,
				device: details?.device || '', browser: details?.browser || '', os: details?.os || '',
				ip: item === token && !login ? reqUtils.sessionIp(c) : details?.ip || '',
				loginAt: details?.loginAt ?? (item === token && iat ? new Date(iat * 1000).toISOString() : null),
				observedAt: visit?.observedAt
			};
		});
	},

	async revokeSessions(c, input) {
		const session = webSession(c);
		const ids = input?.sessionIds;
		// 只撤销用户确认的具体目标，确认期间的新登录不受影响。退出自己使用原 /logout。
		if (!Array.isArray(ids) || !ids.length || ids.length > 10 ||
			ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) ||
			new Set(ids).size !== ids.length || ids.includes(await sessionId(session.token))) {
			throw new BizError(t('invalidSessionSelection'), 400);
		}
		await endSessions(c, session, ids);
		return this.listSessions(c);
	},

	async logout(c) {
		const session = webSession(c);
		await endSessions(c, session, [await sessionId(session.token)]);
	}

};

export default loginService;
