import BizError from '../error/biz-error';
import verifyUtils from '../utils/verify-utils';
import emailUtils from '../utils/email-utils';
import userService from './user-service';
import emailService from './email-service';
import orm from '../entity/orm';
import account from '../entity/account';
import { and, asc, eq, gt, inArray, count, sql, ne, or, lt, desc, isNotNull, lte } from 'drizzle-orm';
import {accountConst, isDel, settingConst} from '../const/entity-const';
import settingService from './setting-service';
import turnstileService from './turnstile-service';
import roleService from './role-service';
import { t } from '../i18n/i18n';
import verifyRecordService from './verify-record-service';
import tempMailUtils from '../utils/temp-mail-utils';

const accountService = {

	async add(c, params, userId) {

		const { addEmailVerify , addEmail, manyEmail, addVerifyCount, minEmailPrefix, emailPrefixFilter } = await settingService.query(c);

		let { email, token, ttlMinutes, isTemp } = params;


		if (!(addEmail === settingConst.addEmail.OPEN && manyEmail === settingConst.manyEmail.OPEN)) {
			throw new BizError(t('addAccountDisabled'));
		}


		if (!email) {
			throw new BizError(t('emptyEmail'));
		}

		if (!verifyUtils.isEmail(email)) {
			throw new BizError(t('notEmail'));
		}

		if (!(await settingService.hasDomain(c, email))) {
			throw new BizError(t('notExistDomain'));
		}

		if (emailUtils.getName(email).length < minEmailPrefix) {
			throw new BizError(t('minEmailPrefix', { msg: minEmailPrefix } ));
		}

		if (emailPrefixFilter.some(content => emailUtils.getName(email).includes(content))) {
			throw new BizError(t('banEmailPrefix'));
		}

		let accountRow = await this.selectByEmailIncludeDel(c, email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelAccount'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		if (email.includes('+')) {
			const baseEmail = emailUtils.getBaseEmail(email);
			const baseAccount = await this.selectByEmailIncludeDel(c, baseEmail);
			if (!baseAccount || baseAccount.userId !== userId) {
				throw new BizError(t('notOwner'));
			}
		}

		const userRow = await userService.selectById(c, userId);
		const roleRow = await roleService.selectById(c, userRow.type);

		if (userRow.email !== c.env.admin) {

			if (roleRow.accountCount > 0) {
				const userAccountCount = await accountService.countUserAccount(c, userId)
				if(userAccountCount >= roleRow.accountCount) throw new BizError(t('accountLimit'), 403);
			}

			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, email)) {
				throw new BizError(t('noDomainPermAdd'),403)
			}

		}

		let addVerifyOpen = false

		if (addEmailVerify === settingConst.addEmailVerify.OPEN) {
			addVerifyOpen = true
			await turnstileService.verify(c, token);
		}

		if (addEmailVerify === settingConst.addEmailVerify.COUNT) {
			addVerifyOpen = await verifyRecordService.isOpenAddVerify(c, addVerifyCount);
			if (addVerifyOpen) {
				await turnstileService.verify(c,token)
			}
		}


		const expireTime = ttlMinutes !== undefined && ttlMinutes !== null
			? tempMailUtils.calcExpireTime(ttlMinutes)
			: null;
		const tempFlag = isTemp || expireTime ? accountConst.isTemp.YES : accountConst.isTemp.NO;

		accountRow = await orm(c).insert(account).values({
			email: email,
			userId: userId,
			name: emailUtils.getName(email),
			expireTime,
			isTemp: tempFlag
		}).returning().get();

		if (addEmailVerify === settingConst.addEmailVerify.COUNT && !addVerifyOpen) {
			const row = await verifyRecordService.increaseAddCount(c);
			addVerifyOpen = row.count >= addVerifyCount
		}

		accountRow.addVerifyOpen = addVerifyOpen
		return accountRow;
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(account).where(sql`${account.email} COLLATE NOCASE = ${email}`).get();
	},

	async list(c, params, userId) {

		let { accountId, size, lastSort } = params;

		accountId = Number(accountId);
		size = Number(size);
		lastSort = Number(lastSort);

		const paged = Number(params.paged) === 1;
		size = Math.min(paged ? 200 : 30, Math.max(1, Math.trunc(size) || 30));

		if (!accountId) {
			accountId = 0;
		}

		if(Number.isNaN(lastSort)) {
			lastSort = 9999999999;
		}

		const own = and(eq(account.userId, userId), eq(account.isDel, isDel.NORMAL));
		const focus = Number(params.focus);
		if (paged && params.lookup === '1') {
			const selected = await orm(c).select().from(account).where(and(own, eq(account.accountId, focus))).get();
			return { list: selected ? [selected] : [], more: false };
		}
		const filters = [];
		if (paged && params.kind === 'temp') filters.push(isNotNull(account.expireTime));
		if (paged && params.kind === 'perm') filters.push(sql`${account.expireTime} IS NULL`);
		const query = paged ? String(params.q || '').trim().slice(0, 254) : '';
		if (query) {
			const escape = value => value.replace(/[!_%]/g, '!$&');
			if (params.suggest === '1') {
				const pattern = `%${escape(query)}%`;
				filters.push(or(sql`${account.email} LIKE ${pattern} ESCAPE '!'`, sql`${account.name} LIKE ${pattern} ESCAPE '!'`));
			} else {
				for (const word of query.split(/\s+/).slice(0, 16)) {
					const pattern = '%' + Array.from(word, escape).join('%') + '%';
					filters.push(sql`${account.email} LIKE ${pattern} ESCAPE '!'`);
				}
			}
		}
		const rows = await orm(c).select().from(account).where(
			and(
				own, ...filters,
					or(
						lt(account.sort, lastSort),
						and(
							eq(account.sort, lastSort),
							gt(account.accountId, accountId)
						)
					))
				)
			.orderBy(desc(account.sort), asc(account.accountId))
			.limit(size + Number(paged))
			.all();
		if (!paged) return rows;

		const list = rows.slice(0, size);
		const page = { list, more: rows.length > size };
		if (!accountId && (page.more || filters.length) && params.suggest !== '1') {
			const [counts, selected] = await Promise.all([
				orm(c).select({ all: count(), temp: count(account.expireTime) }).from(account).where(own).get(),
				focus && !list.some(item => item.accountId === focus)
					? orm(c).select().from(account).where(and(own, eq(account.accountId, focus))).get()
					: null
			]);
			return { ...page, counts, selected };
		}
		return page;
	},

	async delete(c, params, userId) {

		let { accountId } = params;

		const user = await userService.selectById(c, userId);
		const accountRow = await this.selectById(c, accountId);

		if (accountRow.email === user.email) {
			throw new BizError(t('delMyAccount'));
		}

		if (accountRow.userId !== user.userId) {
			throw new BizError(t('noUserAccount'));
		}

		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { accountId });
			return;
		}

		await orm(c).update(account).set({ isDel: isDel.DELETE }).where(
			and(eq(account.userId, userId),
				eq(account.accountId, accountId)))
			.run();
	},

	/** 批量删除自己的邮箱，自动跳过主邮箱与不属于自己的邮箱，返回实际删除数 */
	async batchDelete(c, params, userId) {

		const ids = [...new Set(String(params.accountIds || '')
			.split(',')
			.map(Number)
			.filter(id => Number.isInteger(id) && id > 0))]
			// D1 单条语句最多 100 个绑定参数，留出其他条件的余量
			.slice(0, 90);

		if (ids.length === 0) {
			return { deleted: 0 };
		}

		const user = await userService.selectById(c, userId);
		const rows = await orm(c).select().from(account).where(
			and(inArray(account.accountId, ids),
				eq(account.userId, userId),
				eq(account.isDel, isDel.NORMAL)))
			.all();

		const targetIds = rows
			.filter(row => row.email.toLowerCase() !== user.email.toLowerCase())
			.map(row => row.accountId);

		if (targetIds.length === 0) {
			return { deleted: 0 };
		}

		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			for (const accountId of targetIds) {
				await this.physicsDelete(c, { accountId });
			}
		} else {
			await orm(c).update(account).set({ isDel: isDel.DELETE }).where(
				and(eq(account.userId, userId),
					inArray(account.accountId, targetIds)))
				.run();
		}

		return { deleted: targetIds.length };
	},

	selectById(c, accountId) {
		return orm(c).select().from(account).where(
			and(eq(account.accountId, accountId),
				eq(account.isDel, isDel.NORMAL)))
			.get();
	},

	async insert(c, params) {
		await orm(c).insert(account).values({ ...params }).returning();
	},

	async insertList(c, list) {
		await orm(c).insert(account).values(list).run();
	},

	async physicsDeleteByUserIds(c, userIds) {
		await emailService.physicsDeleteUserIds(c, userIds);
		await orm(c).delete(account).where(inArray(account.userId,userIds)).run();
	},

	async selectUserAccountCountList(c, userIds, del = isDel.NORMAL) {
		const result = await orm(c)
			.select({
				userId: account.userId,
				count: count(account.accountId)
			})
			.from(account)
			.where(and(
				inArray(account.userId, userIds),
				eq(account.isDel, del)
			))
			.groupBy(account.userId)
		return result;
	},

	async countUserAccount(c, userId) {
		const { num } = await orm(c).select({num: count()}).from(account).where(and(eq(account.userId, userId),eq(account.isDel, isDel.NORMAL))).get();
		return num;
	},

	async restoreByEmail(c, email) {
		await orm(c).update(account).set({isDel: isDel.NORMAL}).where(sql`${account.email} COLLATE NOCASE = ${email}`).run();
	},

	async restoreByUserId(c, userId) {
		await orm(c).update(account).set({isDel: isDel.NORMAL}).where(eq(account.userId, userId)).run();
	},

	async setName(c, params, userId) {
		const { name, accountId } = params
		if (name.length > 30) {
			throw new BizError(t('usernameLengthLimit'));
		}
		await orm(c).update(account).set({name}).where(and(eq(account.userId, userId),eq(account.accountId, accountId))).run();
	},

	async allAccount(c, params) {

		let { userId, num, size } = params

		userId = Number(userId)

		num = Number(num)
		size = Number(size)

		if (size > 30) {
			size = 30;
		}

		num = (num - 1) * size;

		const userRow = await userService.selectByIdIncludeDel(c, userId);

		const list = await orm(c).select().from(account).where(and(eq(account.userId, userId),ne(account.email,userRow.email))).limit(size).offset(num);
		const { total } = await orm(c).select({ total: count() }).from(account).where(eq(account.userId, userId)).get();

		return { list, total }
	},

	async physicsDelete(c, params) {
		const { accountId } = params
		await emailService.physicsDeleteByAccountId(c, accountId)
		await orm(c).delete(account).where(eq(account.accountId, accountId)).run();
	},

	async setAllReceive(c, params, userId) {
		let a = null
		const { accountId } = params;
		const accountRow = await this.selectById(c, accountId);
		if (accountRow.userId !== userId) {
			return;
		}
		await orm(c).update(account).set({ allReceive: accountConst.allReceive.CLOSE }).where(eq(account.userId, userId)).run();
		await orm(c).update(account).set({ allReceive: accountRow.allReceive ? 0 : 1 }).where(eq(account.accountId, accountId)).run();
	},

	async setAsTop(c, params, userId) {
		const batch = params?.accountIds !== undefined;
		const accountId = typeof params?.accountId === 'string' ? Number(params.accountId) : params?.accountId;
		const input = batch ? params.accountIds : [accountId];
		if (!Array.isArray(input) || (batch && params.pinned === false)) return;
		const ids = [...new Set(input.filter(id => Number.isSafeInteger(id) && id > 0))];
		if (!ids.length) return;

		const userRow = await userService.selectById(c, userId);
		if (params.pinned === false) {
			// 取消置顶只复原本人的副邮箱，保留主邮箱和其他置顶邮箱的排序值。
			await orm(c).update(account).set({ sort: 0 }).where(and(
				eq(account.accountId, accountId),
				eq(account.userId, userId),
				eq(account.isDel, isDel.NORMAL),
				sql`${account.email} COLLATE NOCASE <> ${userRow.email}`
			)).run();
			return;
		}
		// 单条语句同步更新主邮箱和同批副邮箱。用一个 JSON 参数传入所有 ID，避免 D1 绑定数量限制。
		// 同一批共用一个排序值，list 再按 account_id 升序分页。没有可操作的副邮箱时主邮箱也不动。
		await c.env.db.prepare(`
			WITH targets AS (
				SELECT account_id FROM account
				WHERE user_id = ?1 AND is_del = 0 AND email COLLATE NOCASE <> ?2
					AND account_id IN (SELECT value FROM json_each(?3))
			), main AS (
				SELECT account_id, MAX(sort, 1) AS top_sort FROM account
				WHERE user_id = ?1 AND is_del = 0 AND email COLLATE NOCASE = ?2
				LIMIT 1
			)
			UPDATE account
			SET sort = CASE WHEN account.account_id = main.account_id THEN main.top_sort + 1 ELSE main.top_sort END
			FROM main
			WHERE EXISTS (SELECT 1 FROM targets)
				AND (account.account_id = main.account_id OR account.account_id IN (SELECT account_id FROM targets))
		`).bind(userId, userRow.email, JSON.stringify(ids)).run();
	},

	async addRandom(c, params = {}, userId) {
		const { minEmailPrefix, emailPrefixFilter } = await settingService.query(c);
		const envDomains = await settingService.domains(c);
		if (envDomains.length === 0) {
			throw new BizError(t('noDomainVariable'));
		}

		const userRow = await userService.selectById(c, userId);
		const roleRow = await roleService.selectById(c, userRow.type);
		const allowedDomains = userRow.email === c.env.admin
			? envDomains
			: envDomains.filter(d => roleService.hasAvailDomainPerm(roleRow.availDomain, `a@${d}`));

		if (allowedDomains.length === 0) {
			throw new BizError(t('noDomainPermAdd'), 403);
		}

		// 指定了可用域名就用它；否则每次尝试都在可用域名里随机挑一个，不再总落在第一个域名上
		const requestedDomain = typeof params.domain === 'string' ? params.domain.replace(/^@/, '').trim() : '';
		const fixedDomain = requestedDomain && allowedDomains.includes(requestedDomain) ? requestedDomain : '';

		const style = params.style === 'random' ? 'random' : 'readable';
		const ttlMinutes = tempMailUtils.normalizeTtlMinutes(params.ttlMinutes, 1440);

		for (let i = 0; i < 5; i++) {
			const prefix = tempMailUtils.generatePrefix({
				style,
				minLength: minEmailPrefix,
				forbidden: emailPrefixFilter
			});
			const domain = fixedDomain || tempMailUtils.pickRandom(allowedDomains);
			const candidateEmail = `${prefix}@${domain}`;
			const existing = await this.selectByEmailIncludeDel(c, candidateEmail);
			if (!existing) {
				return await this.add(c, {
					email: candidateEmail,
					token: params.token,
					ttlMinutes,
					isTemp: accountConst.isTemp.YES
				}, userId);
			}
		}

		throw new BizError(t('isRegAccount'));
	},

	async extend(c, params, userId) {
		const { accountId, ttlMinutes } = params;
		const accountRow = await this.selectById(c, Number(accountId));
		if (!accountRow || accountRow.userId !== userId) {
			throw new BizError(t('noUserAccount'));
		}

		const userRow = await userService.selectById(c, userId);
		const expireTime = tempMailUtils.calcExpireTime(ttlMinutes);
		if (expireTime && userRow && accountRow.email.toLowerCase() === userRow.email.toLowerCase()) {
			throw new BizError(t('tempMyAccount'));
		}

		const updated = await orm(c)
			.update(account)
			.set({
				expireTime,
				isTemp: expireTime ? accountConst.isTemp.YES : accountConst.isTemp.NO
			})
			.where(and(eq(account.accountId, accountRow.accountId), eq(account.userId, userId)))
			.returning()
			.get();

		return updated;
	},

	async cleanExpired(c) {
		try {
			const nowUtc = tempMailUtils.calcExpireTime(0) || new Date().toISOString().replace('T', ' ').slice(0, 19);
			const expiredList = await orm(c)
				.select()
				.from(account)
				.where(and(
					isNotNull(account.expireTime),
					lte(account.expireTime, nowUtc)
				))
				.limit(100)
				.all();

			if (!expiredList || expiredList.length === 0) {
				return 0;
			}

			const affectedUserIds = new Set();
			for (const row of expiredList) {
				try {
					const ownerRow = await userService.selectByIdIncludeDel(c, row.userId);
					if (ownerRow && ownerRow.email && row.email.toLowerCase() === ownerRow.email.toLowerCase()) {
						await orm(c)
							.update(account)
							.set({ expireTime: null, isTemp: accountConst.isTemp.NO })
							.where(eq(account.accountId, row.accountId))
							.run();
						continue;
					}
					await this.physicsDelete(c, { accountId: row.accountId });
					affectedUserIds.add(row.userId);
				} catch (e) {
					console.error(`清理过期临时邮箱 ${row.email} 失败:`, e);
				}
			}

			// 若临时访客用户的全部邮箱都已过期清理，顺带清理该访客账号
			for (const uid of affectedUserIds) {
				try {
					const userRow = await userService.selectByIdIncludeDel(c, uid);
					if (!userRow || userRow.email === c.env.admin) continue;
					const remaining = await this.countUserAccount(c, uid);
					if (remaining === 0 && userRow.email.startsWith('guest-')) {
						await userService.physicsDeleteByUserIds(c, [uid]);
					}
				} catch (e) {
					console.warn(`清理过期访客用户 ${uid} 跳过:`, e.message);
				}
			}

			return expiredList.length;
		} catch (e) {
			console.warn('清理过期临时邮箱跳过:', e.message);
			return 0;
		}
	}
};

export default accountService;
