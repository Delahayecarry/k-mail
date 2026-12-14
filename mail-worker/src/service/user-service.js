import BizError from '../error/biz-error';
import accountService from './account-service';
import orm from '../entity/orm';
import user from '../entity/user';
import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { emailConst, isDel, roleConst, settingConst, userConst } from '../const/entity-const';
import KvConst from '../const/kv-const';
import cryptoUtils from '../utils/crypto-utils';
import emailService from './email-service';
import dayjs from 'dayjs';
import permService from './perm-service';
import roleService from './role-service';
import emailUtils from '../utils/email-utils';
import saltHashUtils from '../utils/crypto-utils';
import constant from '../const/constant';
import { t } from '../i18n/i18n'
import reqUtils from '../utils/req-utils';
import {oauth} from "../entity/oauth";
import oauthService from "./oauth-service";
import settingService from './setting-service';
import starService from './star-service';
import userContext from '../security/user-context';
import { ensureRevocations } from '../security/session-revocation';
import { disconnectSessions, disconnectUser } from '../websocket/notify';
import securityRateLimit from './security-rate-limit-service';
import { verifyPersonalIdentity } from './personal-identity-service';
import passkeys from './user-passkey-service';

// 用户列表也可单独授权给接入程序，查询时就排除密码摘要和盐。
const { password, salt, ...userListFields } = getTableColumns(user);

// 账号状态变更和 D1 会话清除已在同一事务中完成，旧 KV 仅作兼容清理。
async function signOutUser(env, userId, sessionIds) {
	await Promise.all([
		sessionIds ? disconnectSessions(env, userId, sessionIds) : disconnectUser(env, userId),
		env.kv.delete(KvConst.AUTH_INFO + userId).catch(() => console.warn('Unable to clear legacy sessions'))
	]);
}

const userService = {

	async loginUserInfo(c, userId) {

		const userRow = await userService.selectById(c, userId);

		if (!userRow || userRow.status !== userConst.status.NORMAL) {
			throw new BizError(t('authExpired'), 401);
		}

		const [account, roleRow, permKeys] = await Promise.all([
			accountService.selectByEmailIncludeDel(c, userRow.email),
			roleService.selectById(c, userRow.type),
			userRow.email === c.env.admin ? Promise.resolve(['*']) : permService.userPermKeys(c, userId)
		]);

		const user = {};
		user.userId = userRow.userId;
		user.sendCount = userRow.sendCount;
		user.email = userRow.email;
		user.account = account;
		user.name = account.name;
		user.permKeys = permKeys;
		user.role = roleRow;
		user.type = userRow.type;

		if (c.env.admin === userRow.email) {
			user.role = constant.ADMIN_ROLE
			user.type = 0;
		} else if (!permKeys.includes('account:query')) {
			// 邮箱添加与查看是独立权限。没有列表时只补充本人的额度用量。
			user.accountCount = await accountService.countUserAccount(c, userId);
		}

		return user;
	},


	// 密码校验通过后调用：哈希不是当前算法时，用明文重新计算并落库。
	// 更新条件带旧哈希，并发改密时不会把新密码覆盖回去。
	async upgradePasswordHash(c, userRow, password) {
		if (!userRow?.userId || !cryptoUtils.needsRehash(userRow.password)) {
			return;
		}
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		await orm(c).update(user).set({ password: hash, salt })
			.where(and(eq(user.userId, userRow.userId), eq(user.password, userRow.password))).run();
		return { password: hash, salt };
	},

	async verifyOwnerPassword(c, userId, password) {
		if (!c.env.admin || userContext.getUserId(c) !== userId) throw new BizError(t('unauthorized'), 403);
		await securityRateLimit.loginCredentials(c, c.env.admin);
		const row = await this.selectById(c, userId);
		if (!row || row.email !== c.env.admin || row.status !== userConst.status.NORMAL ||
			!await cryptoUtils.verifyPassword(password, row.salt, row.password)) {
			throw new BizError(t('IncorrectPwd'), 403);
		}
		await securityRateLimit.loginSuccess(c, c.env.admin);
	},

	async resetPassword(c, params, userId) {

		const { password } = params;

		if (typeof password !== 'string' || password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}
		// 站长首次绑定前验证当前密码，已有凭证后还要针对本次改密重新签名。
		const target = await this.selectByIdIncludeDel(c, userId);
		if (!target) throw new BizError(t('notExistUser'));
		let approval;
		if (target.email === c.env.admin) {
			await this.verifyOwnerPassword(c, target.userId, params.currentPassword);
			const approver = await passkeys.verifyOwnerPasswordChange(c, target.userId, params);
			approval = approver
				? sql`EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ${target.userId}
					AND passkey_id = ${approver} AND owner_email = ${c.env.admin})`
				: sql`NOT EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ${target.userId})
					AND NOT EXISTS (SELECT 1 FROM api_key_passkey WHERE user_id = ${target.userId})`;
		} else if (userContext.getUserId(c) === target.userId) {
			await verifyPersonalIdentity(c, target.userId, 'password', {
				password: params.currentPassword, proof: params.proof, oauth: params.oauth
			});
		}
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		const keep = userContext.getUserId(c) === target.userId ? c.get('session')?.id : null;
		const current = keep ? sql`EXISTS (SELECT 1 FROM web_session WHERE user_id = ${target.userId}
			AND session_id = ${keep} AND expires_at > ${Date.now()})` : undefined;
		const update = orm(c).update(user).set({ password: hash, salt })
			.where(and(eq(user.userId, target.userId), eq(user.password, target.password), approval, current))
			.returning({ userId: user.userId }).toSQL();
		// 新摘要带随机盐。只有本次条件更新成功才递增版本并撤销设备，避免并发改密互相踢下线。
		await ensureRevocations(c.env);
		const { db } = c.env;
		const [updated, , removed] = await db.batch([
			db.prepare(update.sql).bind(...update.params),
			db.prepare(`INSERT INTO session_account SELECT user_id, 1 FROM user WHERE user_id = ? AND password = ?
				ON CONFLICT(user_id) DO UPDATE SET version = version + 1`).bind(target.userId, hash),
			db.prepare(`DELETE FROM web_session WHERE user_id = ? AND session_id <> ?
				AND EXISTS (SELECT 1 FROM user WHERE user_id = ? AND password = ?) RETURNING session_id`)
				.bind(target.userId, keep || '', target.userId, hash)
		]);
		if (!updated.results.length) throw new BizError(t('identityRequired'), 409);
		await signOutUser(c.env, target.userId, removed.results.map(row => row.session_id));
	},

	selectByEmail(c, email) {
		return orm(c).select().from(user).where(
			and(
				sql`${user.email} COLLATE NOCASE = ${email}`,
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	async insert(c, params) {
		const { userId } = await orm(c).insert(user).values({ ...params }).returning().get();
		return userId;
	},

	// 密码哈希和注册验证可能耗时。跟关闭密码登录的操作并发时，写入前再原子检查一次。
	async insertPasswordUser(c, { email, password, salt, type, regKeyId = 0 }) {
		const row = await c.env.db.prepare(`INSERT INTO user (email, password, salt, type, reg_key_id)
			SELECT ?, ?, ?, ?, ? FROM setting WHERE password_login = 0 LIMIT 1 RETURNING user_id AS userId`)
			.bind(email, password, salt, type, regKeyId).first();
		if (!row) throw new BizError(t('passwordLoginDisabled'), 403);
		return row.userId;
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(user).where(sql`${user.email} COLLATE NOCASE = ${email}`).get();
	},

	selectByIdIncludeDel(c, userId) {
		return orm(c).select().from(user).where(eq(user.userId, userId)).get();
	},

	selectById(c, userId) {
		return orm(c).select().from(user).where(
			and(
				eq(user.userId, userId),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	async delete(c, userId, input) {
		const target = await this.selectById(c, userId);
		if (!target || target.email !== userContext.getUser(c)?.email) throw new BizError(t('unauthorized'), 403);
		if (target.email === c.env.admin) await passkeys.verify(c, userId, 'deleteAccount', input);
		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { userIds: String(userId) });
			return;
		}
		await ensureRevocations(c.env);
		await orm(c).update(user).set({ isDel: isDel.DELETE }).where(eq(user.userId, userId)).run();
		await signOutUser(c.env, userId);
	},

	async physicsDelete(c, params) {
		let { userIds } = params;
		userIds = userIds.split(',').map(Number);
		await ensureRevocations(c.env);
		await starService.removeByUserIds(c, userIds);
		await accountService.physicsDeleteByUserIds(c, userIds);
		await oauthService.deleteByUserIds(c, userIds);
		const deleted = await orm(c).delete(user).where(inArray(user.userId, userIds)).returning({ userId: user.userId });
		await Promise.all(deleted.map(row => signOutUser(c.env, row.userId)));
	},

	async list(c, params) {
		const requestedSize = Number(params.size ?? 50);
		const size = Math.min(50, requestedSize);
		const page = Number(params.num ?? 1);
		const offset = (page - 1) * size;
		const status = Number(params.isDel) === 1 ? -2 : Number(params.status ?? -1);
		const roleId = Number(params.roleId ?? -1);
		const keyword = params.keyword?.trim() || '';
		const web = Boolean(c.get('session')) && !c.get('apiKeyScopes');
		if (!Number.isSafeInteger(requestedSize) || size < 1 || !Number.isSafeInteger(page) || page < 1 ||
			!Number.isSafeInteger(offset) || ![-2, -1, 0, 1].includes(status) || keyword.length > 320 ||
			!Number.isSafeInteger(roleId) || roleId < -1 ||
			(params.passkey !== undefined && !['bound', 'unbound'].includes(params.passkey))) {
			throw new BizError(t('invalidUserFilter'), 400);
		}
		if (!web && params.passkey) throw new BizError(t('unauthorized'), 403);
		if (web) await passkeys.ensure(c);

		const conditions = [];
		const admin = c.env.admin || '';
		// 站长的实际身份由部署邮箱决定，即使表中仍是默认角色也只归入「超级管理员」。
		if (roleId === 0) conditions.push(sql`${user.email} COLLATE BINARY = ${admin}`);
		if (roleId > 0) conditions.push(eq(user.type, roleId), sql`${user.email} COLLATE BINARY <> ${admin}`);
		if (params.email) conditions.push(sql`instr(lower(${user.email}), lower(${params.email})) = 1`);
		if (keyword) {
			const matchId = /^#\d+$/.test(keyword) && Number.isSafeInteger(Number(keyword.slice(1)));
			conditions.push(matchId ? eq(user.userId, Number(keyword.slice(1))) :
				sql`instr(lower(${user.email}), lower(${keyword})) > 0`);
		}
		const hasKey = sql`EXISTS (SELECT 1 FROM user_passkey p WHERE p.user_id = user.user_id)`;
		if (params.passkey) conditions.push(params.passkey === 'bound' ? hasKey : sql`NOT ${hasKey}`);

		// 状态栏的四个数字共用其余筛选条件，不受当前页或选中状态影响。
		const counts = await orm(c).select({
			all: count(),
			active: sql`count(*) FILTER (WHERE is_del = 0 AND status = 0)`,
			banned: sql`count(*) FILTER (WHERE is_del = 0 AND status = 1)`,
			deleted: sql`count(*) FILTER (WHERE is_del = 1)`
		}).from(user).where(and(...conditions)).get();
		const total = status === -2 ? counts.deleted : status === 0 ? counts.active : status === 1 ? counts.banned : counts.all;
		const summary = web ? { total, counts } : { total };
		if (offset >= total) return { list: [], ...summary };
		if (status === -2) conditions.push(eq(user.isDel, isDel.DELETE));
		if (status >= 0) conditions.push(eq(user.status, status), eq(user.isDel, isDel.NORMAL));

		// 多个 OAuth 绑定只展示最近的一个，不能重复占用分页名额。
		const query = orm(c).select({
			...userListFields,
			...(web ? { passkeyCount: sql`(SELECT count(*) FROM user_passkey p WHERE p.user_id = user.user_id)` } : {}),
			username: oauth.username,
			trustLevel: oauth.trustLevel,
			avatar: oauth.avatar,
			name: oauth.name,
			platform: oauth.platform
		}).from(user).leftJoin(oauth, eq(oauth.oauthId, sql`(SELECT max(o.oauth_id) FROM oauth o WHERE o.user_id = user.user_id)`))
			.where(and(...conditions));

		if (params.sort === 'activity') {
			query.orderBy(desc(user.activeTime), desc(user.userId));
		} else if (Number(params.timeSort)) {
			query.orderBy(asc(user.userId));
		} else {
			query.orderBy(desc(user.userId));
		}

		const list = await query.limit(size).offset(offset);
		const userIds = list.map(user => user.userId);

		const types = [...new Set(list.map(user => user.type))];

		const [emailCounts, delEmailCounts, sendCounts, delSendCounts, accountCounts, delAccountCounts, roleList] = await Promise.all([
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.RECEIVE),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.RECEIVE, isDel.DELETE),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.SEND),
			emailService.selectUserEmailCountList(c, userIds, emailConst.type.SEND, isDel.DELETE),
			accountService.selectUserAccountCountList(c, userIds),
			accountService.selectUserAccountCountList(c, userIds, isDel.DELETE),
			roleService.selectByIdsHasPermKey(c, types,'email:send')
		]);

		const receiveMap = Object.fromEntries(emailCounts.map(item => [item.userId, item.count]));
		const sendMap = Object.fromEntries(sendCounts.map(item => [item.userId, item.count]));
		const accountMap = Object.fromEntries(accountCounts.map(item => [item.userId, item.count]));

		const delReceiveMap = Object.fromEntries(delEmailCounts.map(item => [item.userId, item.count]));
		const delSendMap = Object.fromEntries(delSendCounts.map(item => [item.userId, item.count]));
		const delAccountMap = Object.fromEntries(delAccountCounts.map(item => [item.userId, item.count]));

		for (const user of list) {

			const userId = user.userId;

			user.receiveEmailCount = receiveMap[userId] || 0;
			user.sendEmailCount = sendMap[userId] || 0;
			user.accountCount = accountMap[userId] || 0;

			user.delReceiveEmailCount = delReceiveMap[userId] || 0;
			user.delSendEmailCount = delSendMap[userId] || 0;
			user.delAccountCount = delAccountMap[userId] || 0;

			const roleIndex = roleList.findIndex(roleRow => user.type === roleRow.roleId);
			let sendAction = {};

			if (roleIndex > -1) {
				sendAction.sendType = roleList[roleIndex].sendType;
				sendAction.sendCount = roleList[roleIndex].sendCount;
				sendAction.hasPerm = true;
			} else {
				sendAction.hasPerm = false;
			}

			if (user.email === c.env.admin) {
				sendAction.sendType = constant.ADMIN_ROLE.sendType;
				sendAction.sendCount = constant.ADMIN_ROLE.sendCount;
				sendAction.hasPerm = true;
				user.type = 0
			}

			user.sendAction = sendAction;
		}

		return { list, ...summary };
	},

	async updateUserInfo(c, userId, recordCreateIp = false) {
		const activeIp = reqUtils.getIp(c);
		const agent = reqUtils.getUserAgent(c);

		const params = {
			...agent,
			activeIp,
			activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss')
		};

		if (recordCreateIp) {
			params.createIp = activeIp;
		}

		await orm(c)
			.update(user)
			.set(params)
			.where(eq(user.userId, userId))
			.run();
		return agent;
	},

	async setPwd(c, params) {

		const { password, userId } = params;
		await this.resetPassword(c, { password }, userId);
	},

	async setStatus(c, params) {

		const { status, userId } = params;

		await ensureRevocations(c.env);
		await orm(c)
			.update(user)
			.set({ status })
			.where(eq(user.userId, userId))
			.run();

		if (Number(status) === userConst.status.BAN) {
			await signOutUser(c.env, Number(userId));
		}
	},

	async setType(c, params) {
		const { type, userId, userIds } = params ?? {};
		const ids = userIds === undefined ? [Number(userId)] : userIds;
		if (!Number.isSafeInteger(type) || type < 1 || (userIds !== undefined && userId !== undefined) ||
			!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length ||
			ids.some(id => !Number.isSafeInteger(id) || id < 1)) {
			throw new BizError(t('invalidUserSelection'), 400);
		}
		// 同时校验整批用户和身份；页面打开后账号被删除或身份已移除时，不部分修改。
		const selected = JSON.stringify(ids);
		const result = await c.env.db.prepare(`UPDATE user SET type = ?
			WHERE user_id IN (SELECT value FROM json_each(?))
			AND EXISTS (SELECT 1 FROM role WHERE role_id = ?)
			AND (SELECT count(*) FROM user WHERE user_id IN (SELECT value FROM json_each(?))
				AND is_del = 0 AND email COLLATE BINARY <> ?) = ?`)
			.bind(type, selected, type, selected, c.env.admin || '', ids.length).run();
		if (result.meta.changes !== ids.length) throw new BizError(t('invalidUserSelection'), 409);
	},

	async incrUserSendCount(c, quantity, userId) {
		await orm(c).update(user).set({
			sendCount: sql`${user.sendCount}
	  +
	  ${quantity}`
		}).where(eq(user.userId, userId)).run();
	},

	async updateAllUserType(c, type, curType) {
		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.type, curType))
			.run();
	},

	async initAdmin(c) {
		const email = c.env.admin;
		const password = c.env.password;

		if (!email || !password) {
			return;
		}

		const exist = await userService.selectByEmailIncludeDel(c, email);
		if (exist) {
			return;
		}

		const role = await roleService.selectDefaultRole(c);
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		const userId = await userService.insert(c, {
			email,
			password: hash,
			salt,
			type: role?.roleId || 1
		});
		await userService.updateUserInfo(c, userId, true);
		await accountService.insert(c, {
			userId,
			email,
			name: emailUtils.getName(email)
		});
	},

	async add(c, params) {

		let { email, type, password } = params;

		if ((await settingService.loginPolicy(c)).passwordLogin !== 0) {
			throw new BizError(t('passwordLoginDisabled'), 403);
		}

		if (!(await settingService.hasDomain(c, email))) {
			throw new BizError(t('notEmailDomain'));
		}

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}

		const accountRow = await accountService.selectByEmailIncludeDel(c, email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelUser'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		let role;
		if (type === undefined) {
			role = await roleService.selectDefaultRole(c);
			type = role?.roleId;
		} else {
			role = await roleService.selectById(c, type);
		}

		if (!role) {
			throw new BizError(t('roleNotExist'));
		}

		const { salt, hash } = await saltHashUtils.hashPassword(password);

		const userId = await userService.insertPasswordUser(c, { email, password: hash, salt, type });

		await userService.updateUserInfo(c, userId, true);

		await accountService.insert(c, { userId: userId, email, type, name: emailUtils.getName(email) });
	},

	async resetDaySendCount(c) {
		// 仅 UTC 0 点执行，便于配合每小时 cron
		if (new Date().getUTCHours() !== 0) {
			return;
		}
		const roleList = await roleService.selectByIdsAndSendType(c, 'email:send', roleConst.sendType.DAY);
		const roleIds = roleList.map(action => action.roleId);
		await orm(c).update(user).set({ sendCount: 0 }).where(inArray(user.type, roleIds)).run();
	},

	async resetSendCount(c, params) {
		await orm(c).update(user).set({ sendCount: 0 }).where(eq(user.userId, params.userId)).run();
	},

	async restore(c, params) {
		const { userId, type } = params
		await ensureRevocations(c.env);
		await orm(c)
			.update(user)
			.set({ isDel: isDel.NORMAL })
			.where(eq(user.userId, userId))
			.run();
		const userRow = await this.selectById(c, userId);
		await accountService.restoreByEmail(c, userRow.email);

		if (type) {
			await emailService.restoreByUserId(c, userId);
			await accountService.restoreByUserId(c, userId);
		}

	},

	listByRegKeyId(c, regKeyId) {
		return orm(c)
			.select({email: user.email,createTime: user.createTime})
			.from(user)
			.where(eq(user.regKeyId, regKeyId))
			.orderBy(desc(user.userId))
			.all();
	}
};

export default userService;
