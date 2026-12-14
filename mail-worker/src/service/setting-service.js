import KvConst from '../const/kv-const';
import { and, sql } from 'drizzle-orm';
import setting from '../entity/setting';
import orm from '../entity/orm';
import {settingConst, verifyRecordType} from '../const/entity-const';
import fileUtils, { isDeletableObjectKey } from '../utils/file-utils';
import r2Service from './r2-service';
import constant from '../const/constant';
import BizError from '../error/biz-error';
import {t} from '../i18n/i18n'
import verifyRecordService from './verify-record-service';
import { getSessionUser } from '../security/user-context';
import domainUtils from '../utils/domain-uitls';
import { parseProviders, translateAvailable } from '../utils/translate-utils';
import translateCacheService, { normalizeCacheDays } from './translate-cache-service';
import mailDomainStore from '../utils/mail-domain-store';
import subWorkerStore from '../utils/sub-worker-store';
import { hasSendflareToken, listSendflareTokens, setSendflareTokens } from './sendflare-token-service';
import userPasskeys from './user-passkey-service';
import { relyingParty } from '../utils/passkey-utils';
import { DEFAULT_IMAGE_MB, DEFAULT_PREVIEW_MINUTES, IMAGE_LIMITS_MB, PREVIEW_MINUTES } from '../../../shared/mail-media.mts';

const normalizeDomain = domain => String(domain || '').trim().replace(/^@/, '').toLowerCase();

const validTrashRetentionDays = days => Number.isSafeInteger(days) && days >= 1 && days <= 3650;
const loginSwitches = ['passkeyLogin', 'passkeyRegister', 'passwordLogin'];
const validPasskeyMax = value => Number.isSafeInteger(value) && value >= 1 && value <= 20;
const providers = ['google', 'github', 'linuxdo'];

// 旧站在刷新设置缓存或首次保存新字段时自动补列，访客访问不需要查询表结构。
const settingColumnsReady = new WeakSet();
export async function ensureSettingColumns(db) {
	if (settingColumnsReady.has(db)) return;
	const readColumns = async () => new Set((await db.prepare('PRAGMA table_info(setting)').all())
		.results.map(col => col.name));
	const columns = await readColumns();
	for (const [name, definition] of [
		['login_domains', 'TEXT'],
		['passkey_login', 'INTEGER NOT NULL DEFAULT 0'],
		['passkey_register', 'INTEGER NOT NULL DEFAULT 0'],
		['passkey_max', 'INTEGER NOT NULL DEFAULT 10'],
		['password_login', 'INTEGER NOT NULL DEFAULT 0'],
		['tg_preview_minutes', `INTEGER NOT NULL DEFAULT ${DEFAULT_PREVIEW_MINUTES}`],
		['image_proxy', 'INTEGER NOT NULL DEFAULT 0'],
		['image_max_mb', `INTEGER NOT NULL DEFAULT ${DEFAULT_IMAGE_MB}`],
		['trash_retention_days', 'INTEGER NOT NULL DEFAULT 30']
	]) {
		if (columns.has(name)) continue;
		try {
			await db.prepare(`ALTER TABLE setting ADD COLUMN ${name} ${definition}`).run();
		} catch (error) {
			// 仅忽略并发升级时另一实例已经补好列的情况。
			if (!(await readColumns()).has(name)) throw error;
		}
	}
	settingColumnsReady.add(db);
}

function withMediaDefaults(row) {
	if (!PREVIEW_MINUTES.includes(row.tgPreviewMinutes)) row.tgPreviewMinutes = DEFAULT_PREVIEW_MINUTES;
	if (!IMAGE_LIMITS_MB.includes(row.imageMaxMb)) row.imageMaxMb = DEFAULT_IMAGE_MB;
	row.imageProxy ??= 0;
	return row;
}

function withLoginDefaults(row) {
	for (const key of loginSwitches) row[key] ??= 0;
	if (!validPasskeyMax(row.passkeyMax)) row.passkeyMax = 10;
	return row;
}

// 在 UPDATE 内检查最新设置、账号和凭证，避免多个管理员并发关闭所有登录方式。
async function loginChecks(c, params) {
	const has = key => Object.hasOwn(params, key);
	const changingOAuth = providers.some(p => ['Switch', 'ClientId', 'ClientSecret'].some(s => has(p + s)));
	if (!changingOAuth && !loginSwitches.some(has) && !has('passkeyMax')) return [];
	if (loginSwitches.some(key => has(key) && ![0, 1].includes(params[key])) ||
		(has('passkeyMax') && !validPasskeyMax(params.passkeyMax))) {
		throw new BizError(t('settingsPasskeyInvalid'), 400);
	}

	const checks = [];
	if (has('passwordLogin')) {
		const owner = c.get?.('user');
		if (!c.env.admin || owner?.email !== c.env.admin || c.get('apiKeyScopes')) throw new BizError(t('unauthorized'), 403);
		checks.push([sql`EXISTS (SELECT 1 FROM user WHERE user_id = ${owner.userId}
			AND email COLLATE BINARY = ${c.env.admin} AND status = 0 AND is_del = 0)`, 'unauthorized']);
	}
	await ensureSettingColumns(c.env.db);
	if (params.passwordLogin === 0) return checks;

	const next = key => has(key) ? params[key] : setting[key];
	if (params.passwordLogin === 1 || params.passkeyLogin === 1 || params.passkeyRegister === 1) {
		checks.push([sql`(${next('passwordLogin')} = 0
			OR (${next('passkeyLogin')} = 0 AND ${next('passkeyRegister')} = 0))`, 'settingsPasskeyRequired']);
	}
	if (params.passwordLogin !== 1 && !changingOAuth) return checks;

	await userPasskeys.ensure(c);
	if (params.passwordLogin === 1) {
		if (Object.keys(params).some(key => !['passwordLogin', 'proof'].includes(key))) {
			throw new BizError(t('settingsPasskeyRequired'), 409);
		}
		const { origin } = relyingParty(c);
		const userId = c.get('user').userId;
		const approver = await userPasskeys.verify(c, userId, 'disablePassword', params);
		checks.push([sql`EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ${userId}
			AND passkey_id = ${approver} AND origin = ${origin} AND owner_email = ${c.env.admin})`, 'unauthorized']);
		checks.push([sql`EXISTS (SELECT 1 FROM user_passkey WHERE user_id = ${userId}
			AND origin = ${origin} AND last_login_at IS NOT NULL)`, 'settingsPasskeyOwner']);
	}
	// 停用第三方提供商时也要检查，以免已关闭密码登录的站点丢失用户的唯一入口。
	const activeProviders = providers.map(p => sql`(platform = ${p} AND ${next(p + 'Switch')} = 0
		AND length(trim(${next(p + 'ClientId')})) > 0 AND length(trim(${next(p + 'ClientSecret')})) > 0)`);
	checks.push([sql`(${next('passwordLogin')} = 0 OR NOT EXISTS (
		SELECT 1 FROM user u WHERE u.is_del = 0 AND u.status = 0
		AND NOT EXISTS (SELECT 1 FROM user_passkey p WHERE p.user_id = u.user_id)
		AND u.user_id NOT IN (SELECT user_id FROM oauth WHERE user_id > 0 AND length(oauth_user_id) > 0
			AND (${sql.join(activeProviders, sql` OR `)}))))`, 'settingsPasskeyUnbound']);
	return checks;
}

async function saveSettings(c, params, checks) {
	const db = orm(c);
	const update = db.update(setting).set(params);
	if (!checks.length) return update.run();
	const saved = await update.where(and(...checks.map(([condition]) => condition)))
		.returning({ passwordLogin: setting.passwordLogin }).get();
	if (saved) return;
	// 写入被拒后再定位原因，成功保存无需额外读取。
	const reasons = checks.map(([condition, reason]) => sql`WHEN NOT ${condition} THEN ${reason}`);
	const row = await db.select({ reason: sql`CASE ${sql.join(reasons, sql` `)} END` }).from(setting).get();
	throw new BizError(t(row?.reason || 'settingsPasskeyRequired'), row?.reason === 'unauthorized' ? 403 : 409);
}

// null 跟随全部域名，明确选择的列表按保存顺序展示，首个有效项为默认域名。
function normalizeLoginDomains(input, domains) {
	if (input === null) return null;
	const invalid = () => new BizError(t('invalidLoginDomains'), 400);
	if (!Array.isArray(input) || !input.length) throw invalid();
	const available = new Set(domains);
	const selected = new Set();
	for (const item of input) {
		const domain = typeof item === 'string' ? normalizeDomain(item) : '';
		if (!domain || !available.has(domain)) throw invalid();
		selected.add('@' + domain);
	}
	return [...selected];
}

function visibleLoginDomains(setting) {
	if (setting.loginDomain === 1) return [];
	if (setting.loginDomains == null) return setting.domainList;
	const available = new Set(setting.domainList);
	// 子站停用或域名被移除时只隐藏失效项，即使全部失效也不回退到展示全部。
	return Array.isArray(setting.loginDomains) ? setting.loginDomains.filter(item => available.has(item)) : [];
}

/** 部署变量 domain：JSON 字符串或数组；格式不对时抛错，提示检查部署配置 */
function parseEnvDomains(raw) {
	if (!raw) return [];
	let list = raw;
	if (typeof raw === 'string') {
		try {
			list = JSON.parse(raw);
		} catch {
			throw new BizError(t('notJsonDomain'));
		}
	}
	return Array.isArray(list) ? list.map(normalizeDomain).filter(Boolean) : [];
}

const masked = '******';
const editableSecrets = ['webhookSecret', ...providers.map(p => p + 'ClientSecret')];
const tokenFields = ['secretKey', 's3AccessKey', 's3SecretKey', 'tgBotToken'];

/** 邮箱域名 = 部署变量 domain + 后台添加的域名 + 已启用的收信子服务器的域名 */
function mergeDomains(c, setting) {
	const envDomains = parseEnvDomains(c.env.domain);
	const extraDomains = (setting.extraDomains || []).map(normalizeDomain).filter(Boolean);
	const subDomains = (setting.subWorkers || []).flatMap(item => item.domains || []).map(normalizeDomain).filter(Boolean);
	return { envDomains, domains: [...new Set([...envDomains, ...extraDomains, ...subDomains])] };
}

const settingService = {

	// 登录和凭证管理使用 D1 的当前策略，不依赖可能尚未刷新的 KV 副本。
	async loginPolicy(c) {
		await ensureSettingColumns(c.env.db);
		const row = await c.env.db.prepare(`SELECT passkey_login AS passkeyLogin, passkey_register AS passkeyRegister,
			passkey_max AS passkeyMax, password_login AS passwordLogin FROM setting LIMIT 1`).first();
		if (!row) throw new BizError('数据库未初始化 Database not initialized.');
		return withLoginDefaults(row);
	},

	async refresh(c) {
		await ensureSettingColumns(c.env.db);
		const settingRow = await orm(c).select().from(setting).get();
		withLoginDefaults(settingRow);
		settingRow.resendTokens = JSON.parse(settingRow.resendTokens);
		settingRow.translateProviders = parseProviders(settingRow.translateProviders);
		settingRow.r2Domain = '';
		// 后台添加的邮箱域名一起放进设置缓存，读设置时不用再查表
		settingRow.extraDomains = (await mailDomainStore.list(c)).map(row => row.domain);
		// 启用的收信子服务器（不含密钥）：合并域名、判断要不要同步时直接用
		settingRow.subWorkers = (await subWorkerStore.list(c))
			.filter(row => row.status === 1)
			.map(({ id, name, domains }) => ({ id, name, domains }));
		c.set?.('setting', settingRow);
		await c.env.kv.put(KvConst.SETTING, JSON.stringify(settingRow));
	},

	async query(c) {

		if (c.get?.('setting')) {
			return withMediaDefaults(withLoginDefaults(c.get('setting')));
		}

		const setting = await c.env.kv.get(KvConst.SETTING, { type: 'json' });

		if (!setting) {
			throw new BizError('数据库未初始化 Database not initialized.');
		}

		const { envDomains, domains } = mergeDomains(c, setting);
		if (domains.length === 0) {
			throw new BizError(t('noDomainVariable'));
		}
		setting.envDomains = envDomains;
		setting.domainList = domains.map(item => '@' + item);
		setting.loginDomains ??= null;
		withLoginDefaults(setting);
		withMediaDefaults(setting);
		if (!validTrashRetentionDays(setting.trashRetentionDays)) setting.trashRetentionDays = 30;

		let projectLink = c.env.project_link;
		if (typeof projectLink === 'string' && projectLink === 'false') {
			projectLink = false
		} else if (projectLink === false) {
			projectLink = false
		} else {
			projectLink = true
		}

		setting.projectLink = projectLink;
		setting.loginVerify ??= settingConst.loginVerify.CLOSE;
		setting.loginVerifyCount ??= 1;

		setting.emailPrefixFilter = setting.emailPrefixFilter.split(",").filter(Boolean);
		setting.translateProviders = parseProviders(setting.translateProviders);
		setting.autoRefresh = Number(setting.autoRefresh) === 1 ? 1 : 2; // 1 关闭，2 开启

		c.set?.('setting', setting);
		return setting;
	},

	/** 当前可用的全部邮箱域名（不带 @） */
	async domains(c) {
		const setting = await this.query(c);
		// refresh 之后同一个请求里缓存的是数据库原始行，还没有 domainList
		if (!setting.domainList) return mergeDomains(c, setting).domains;
		return setting.domainList.map(item => item.slice(1));
	},

	/** 邮箱地址的域名是否是本站的邮箱域名 */
	async hasDomain(c, email) {
		const domain = normalizeDomain(String(email || '').split('@').pop());
		return Boolean(domain) && (await this.domains(c)).includes(domain);
	},

	async get(c) {
		const [base, sendflareTokens] = await Promise.all([this.getBase(c), listSendflareTokens(c)]);
		return { ...base, sendflareTokens };
	},

	async getBase(c) {
		const [stored, recordList] = await Promise.all([
			this.query(c),
			verifyRecordService.selectListByIP(c)
		]);

		// 管理界面只需知道是否已配置。脱敏副本不能覆盖当前请求的实际配置。
		const settingRow = { ...stored };
		for (const key of editableSecrets) settingRow[key] = stored[key] ? masked : '';
		for (const key of tokenFields) {
			settingRow[key] = stored[key] ? masked : null;
		}
		settingRow.resendTokens = Object.fromEntries(Object.keys(stored.resendTokens ?? {}).map(domain => [domain, masked]));
		settingRow.translateProviders = stored.translateProviders.map(item => ({ ...item, apiKey: item.apiKey ? masked : '' }));
		settingRow.hasR2 = !!c.env.r2
		settingRow.hasCfEmail = !!c.env.email
		settingRow.hasAi = !!c.env.ai

		let regVerifyOpen = false
		let addVerifyOpen = false
		let loginVerifyOpen = false

		recordList.forEach(row => {
			if (row.type === verifyRecordType.REG) {
				regVerifyOpen = row.count >= settingRow.regVerifyCount
			}
			if (row.type === verifyRecordType.ADD) {
				addVerifyOpen = row.count >= settingRow.addVerifyCount
			}
			if (row.type === verifyRecordType.LOGIN) {
				loginVerifyOpen = row.count >= settingRow.loginVerifyCount
			}
		})

		settingRow.regVerifyOpen = regVerifyOpen
		settingRow.addVerifyOpen = addVerifyOpen
		settingRow.loginVerifyOpen = loginVerifyOpen

		settingRow.storageType = await r2Service.storageType(c);

		return settingRow;
	},

	// 运行环境概览：只返回绑定是否存在与域名，不含任何密钥
	async runtime(c) {
		const { resendTokens, domainList } = await this.query(c);
		const domains = (domainList || []).map(normalizeDomain);
		return {
			d1: !!c.env.db,
			kv: !!c.env.kv,
			r2: !!c.env.r2,
			ai: !!c.env.ai,
			cfEmail: !!c.env.email,
			resend: Object.values(resendTokens || {}).some(Boolean),
			sendflare: await hasSendflareToken(c, domains),
			storageType: await r2Service.storageType(c),
			domains
		};
	},

	async set(c, params) {
		if (Object.hasOwn(params, 'sendflareTokens')) {
			if (Object.keys(params).length !== 1) throw new BizError(t('sendflareTokenInvalid'), 400);
			return setSendflareTokens(c, params.sendflareTokens, await this.domains(c));
		}
		if (Object.hasOwn(params, 'loginDomains')) {
			if (Object.keys(params).length !== 1) throw new BizError(t('invalidLoginDomains'), 400);
			const loginDomains = normalizeLoginDomains(params.loginDomains, await this.domains(c));
			await ensureSettingColumns(c.env.db);
			await orm(c).update(setting).set({ loginDomains }).run();
			return this.refresh(c);
		}
		// 部分表单会回传占位符。只有明确输入新值或清空时才更新密钥。
		for (const key of [...editableSecrets, ...tokenFields]) {
			if (params[key] === masked) delete params[key];
		}
		if (params.resendTokens) {
			params.resendTokens = Object.fromEntries(Object.entries(params.resendTokens).filter(([, value]) => value !== masked));
			if (!Object.keys(params.resendTokens).length) delete params.resendTokens;
		}
		if (!Object.keys(params).length) return;
		for (const [field, values] of Object.entries({ tgPreviewMinutes: PREVIEW_MINUTES, imageProxy: [0, 1], imageMaxMb: IMAGE_LIMITS_MB })) {
			if (!Object.hasOwn(params, field)) continue;
			if (!values.includes(params[field])) throw new BizError(t('invalidMediaPolicy'), 400);
			await ensureSettingColumns(c.env.db);
		}
		const checks = await loginChecks(c, params);
		delete params.proof;
		if (Object.hasOwn(params, 'trashRetentionDays')) {
			if (!validTrashRetentionDays(params.trashRetentionDays)) throw new BizError(t('invalidTrashRetentionDays'), 400);
			await ensureSettingColumns(c.env.db);
			if (Object.keys(params).length === 1) {
				await orm(c).update(setting).set({ trashRetentionDays: params.trashRetentionDays }).run();
				return this.refresh(c);
			}
		}
		// 切换登录策略等操作不应把旧 KV 缓存里的发信凭据重新写回数据库。
		if (Object.hasOwn(params, 'resendTokens')) {
			const settingData = await this.query(c);
			const resendTokens = { ...settingData.resendTokens, ...params.resendTokens };
			for (const domain of Object.keys(resendTokens)) {
				if (!resendTokens[domain]) delete resendTokens[domain];
			}
			params.resendTokens = JSON.stringify(resendTokens);
		}

		if (Array.isArray(params.emailPrefixFilter)) {
			params.emailPrefixFilter = params.emailPrefixFilter + '';
		}

		if (params.webhookUrl !== undefined) {
			params.webhookUrl = domainUtils.toOssDomain(params.webhookUrl) || '';
		}

		if (params.autoRefresh !== undefined) {
			params.autoRefresh = Number(params.autoRefresh) === 1 ? 1 : 2;
		}

		if (params.loginVerifyCount !== undefined && (!Number.isSafeInteger(params.loginVerifyCount) || params.loginVerifyCount < 1)) {
			params.loginVerifyCount = 1;
		}

		// 翻译服务列表只能通过专门的接口修改（密钥需要按 id 保留）
		delete params.translateProviders;

		if (params.translateDailyLimit !== undefined) {
			const limit = Number(params.translateDailyLimit);
			params.translateDailyLimit = Number.isSafeInteger(limit) && limit >= 0 ? Math.min(limit, 100000) : 50;
		}

		if (params.translateCacheDays !== undefined) {
			params.translateCacheDays = normalizeCacheDays(params.translateCacheDays);
		}

		await saveSettings(c, params, checks);
		await this.refresh(c);

		// 缩短缓存天数后立即清掉已超期的缓存
		if (params.translateCacheDays !== undefined) {
			await translateCacheService.cleanup(c, params.translateCacheDays).catch(e => console.warn(`translate cache cleanup skip:${e.message}`));
		}
	},

	async deleteBackground(c) {

		const { background } = await this.query(c);
		if (!background) return

		// 外部链接和非标准历史值只清除引用，不将设置内容直接作为存储删除指令。
		if (isDeletableObjectKey(background) && background.startsWith(constant.BACKGROUND_PREFIX)) {
			await r2Service.delete(c, background);
		}
		await orm(c).update(setting).set({ background: '' }).run();
		await this.refresh(c);
	},

	async setBackground(c, params) {

		let { background } = params

		await this.deleteBackground(c);

		if (background && !background.startsWith('http')) {

			const file = fileUtils.base64ToFile(background)

			const arrayBuffer = await file.arrayBuffer();
			background = constant.BACKGROUND_PREFIX + await fileUtils.getBuffHash(arrayBuffer) + fileUtils.getExtFileName(file.name);


			await r2Service.putObj(c, background, arrayBuffer, {
				contentType: file.type,
				cacheControl: `public, max-age=31536000, immutable`,
				contentDisposition: `inline; filename="${file.name}"`
			});

		}

		await orm(c).update(setting).set({ background }).run();
		await this.refresh(c);
		return background;
	},


	async setBlacklist(c, params) {
		const { blackSubject, blackContent, blackFrom  } = params
		await orm(c).update(setting).set({ blackSubject, blackContent, blackFrom }).run();
		await this.refresh(c);
		return this.getBase(c);
	},

	async websiteConfig(c) {

		const settingRow = await this.getBase(c);
		const loginDomains = visibleLoginDomains(settingRow);
		const sessionUser = await getSessionUser(c.env, c.req?.header?.(constant.TOKEN_HEADER));
		const needsTurnstile = [settingRow.loginVerify, settingRow.registerVerify,
			sessionUser && settingRow.addEmailVerify].some(mode => mode === 0 || mode === 2);

		// 匿名访问只提供登录、注册和公告的展示信息，域名沿用登录页可见范围。
		const config = {
			register: settingRow.register,
			title: settingRow.title || 'K-Mail',
			registerVerify: settingRow.registerVerify,
			loginVerify: settingRow.loginVerify,
			passkeyLogin: settingRow.passkeyLogin,
			passwordLogin: settingRow.passwordLogin,
			r2Domain: settingRow.r2Domain,
			siteKey: needsTurnstile ? settingRow.siteKey : null,
			background: settingRow.background,
			loginOpacity: settingRow.loginOpacity,
			domainList: loginDomains,
			loginDomains,
			regKey: settingRow.regKey,
			regVerifyOpen: settingRow.regVerifyOpen,
			loginVerifyOpen: settingRow.loginVerifyOpen,
			noticeTitle: settingRow.noticeTitle,
			noticeContent: settingRow.noticeContent,
			noticeType: settingRow.noticeType,
			noticeDuration: settingRow.noticeDuration,
			noticePosition: settingRow.noticePosition,
			noticeWidth: settingRow.noticeWidth,
			noticeOffset: settingRow.noticeOffset,
			notice: settingRow.notice,
			loginDomain: settingRow.loginDomain,
			linuxdoClientId: settingRow.linuxdoSwitch === 0 ? settingRow.linuxdoClientId : '',
			linuxdoSwitch: settingRow.linuxdoSwitch,
			githubClientId: settingRow.githubSwitch === 0 ? settingRow.githubClientId : '',
			githubSwitch: settingRow.githubSwitch,
			googleClientId: settingRow.googleSwitch === 0 ? settingRow.googleClientId : '',
			googleSwitch: settingRow.googleSwitch,
			minEmailPrefix: settingRow.minEmailPrefix,
			projectLink: settingRow.projectLink
		};
		if (!sessionUser) return config;
		return {
			...config,
			domainList: settingRow.domainList,
			manyEmail: settingRow.manyEmail,
			addEmail: settingRow.addEmail,
			autoRefresh: settingRow.autoRefresh,
			trashRetentionDays: settingRow.trashRetentionDays,
			addEmailVerify: settingRow.addEmailVerify,
			addVerifyOpen: settingRow.addVerifyOpen,
			imageProxy: settingRow.imageProxy,
			passkeyRegister: settingRow.passkeyRegister,
			passkeyMax: settingRow.passkeyMax,
			send: settingRow.send,
			translate: translateAvailable(c.env, settingRow)
		};
	},

};

export default settingService;
