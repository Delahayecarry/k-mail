import KvConst from '../const/kv-const';
import setting from '../entity/setting';
import orm from '../entity/orm';
import {settingConst, verifyRecordType} from '../const/entity-const';
import fileUtils from '../utils/file-utils';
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

const normalizeDomain = domain => String(domain || '').trim().replace(/^@/, '').toLowerCase();

const validTrashRetentionDays = days => Number.isSafeInteger(days) && days >= 1 && days <= 3650;

// 旧站在刷新设置缓存或首次保存新字段时自动补列，访客访问不需要查询表结构。
const settingColumnsReady = new WeakSet();
export async function ensureSettingColumns(db) {
	if (settingColumnsReady.has(db)) return;
	const readColumns = async () => new Set((await db.prepare('PRAGMA table_info(setting)').all())
		.results.map(col => col.name));
	const columns = await readColumns();
	for (const [name, definition] of [
		['login_domains', 'TEXT'],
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

const maskKey = key => (key ? `${key.slice(0, 6)}******` : '');

/** 邮箱域名 = 部署变量 domain + 后台添加的域名 + 已启用的收信子服务器的域名 */
function mergeDomains(c, setting) {
	const envDomains = parseEnvDomains(c.env.domain);
	const extraDomains = (setting.extraDomains || []).map(normalizeDomain).filter(Boolean);
	const subDomains = (setting.subWorkers || []).flatMap(item => item.domains || []).map(normalizeDomain).filter(Boolean);
	return { envDomains, domains: [...new Set([...envDomains, ...extraDomains, ...subDomains])] };
}

const settingService = {

	async refresh(c) {
		await ensureSettingColumns(c.env.db);
		const settingRow = await orm(c).select().from(setting).get();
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
			return c.get('setting')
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
		const [settingRow, recordList] = await Promise.all([
			this.query(c),
			verifyRecordService.selectListByIP(c)
		]);

		settingRow.secretKey = settingRow.secretKey ? `${settingRow.secretKey.slice(0, 6)}******` : null;

		Object.keys(settingRow.resendTokens).forEach(key => {
			settingRow.resendTokens[key] = `${settingRow.resendTokens[key].slice(0, 12)}******`;
		});

		settingRow.s3AccessKey = settingRow.s3AccessKey ? `${settingRow.s3AccessKey.slice(0, 12)}******` : null;
		settingRow.s3SecretKey = settingRow.s3SecretKey ? `${settingRow.s3SecretKey.slice(0, 12)}******` : null;
		settingRow.tgBotToken = settingRow.tgBotToken ? `${settingRow.tgBotToken.slice(0, 20)}******` : null;
		settingRow.translateProviders = settingRow.translateProviders.map(item => ({ ...item, apiKey: maskKey(item.apiKey) }));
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
		if (Object.hasOwn(params, 'trashRetentionDays')) {
			if (!validTrashRetentionDays(params.trashRetentionDays)) throw new BizError(t('invalidTrashRetentionDays'), 400);
			await ensureSettingColumns(c.env.db);
			if (Object.keys(params).length === 1) {
				await orm(c).update(setting).set({ trashRetentionDays: params.trashRetentionDays }).run();
				return this.refresh(c);
			}
		}
		const settingData = await this.query(c);
		let resendTokens = { ...settingData.resendTokens, ...params.resendTokens };
		Object.keys(resendTokens).forEach(domain => {
			if (!resendTokens[domain]) delete resendTokens[domain];
		});

		if (Array.isArray(params.emailPrefixFilter)) {
			params.emailPrefixFilter = params.emailPrefixFilter + '';
		}

		if (params.webhookUrl !== undefined) {
			params.webhookUrl = domainUtils.toOssDomain(params.webhookUrl) || '';
		}

		params.resendTokens = JSON.stringify(resendTokens);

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

		await orm(c).update(setting).set({ ...params }).run();
		await this.refresh(c);

		// 缩短缓存天数后立即清掉已超期的缓存
		if (params.translateCacheDays !== undefined) {
			await translateCacheService.cleanup(c, params.translateCacheDays).catch(e => console.warn(`translate cache cleanup skip:${e.message}`));
		}
	},

	async deleteBackground(c) {

		const { background } = await this.query(c);
		if (!background) return

		if (background.startsWith('http')) {
			await orm(c).update(setting).set({ background: '' }).run();
			await this.refresh(c)
			return;
		}

		if (background) {
			await r2Service.delete(c,background)
			await orm(c).update(setting).set({ background: '' }).run();
			await this.refresh(c)
		}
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
		const restricted = settingRow.loginDomain === 1 || settingRow.loginDomains != null;
		const sessionUser = restricted && await getSessionUser(c.env, c.req.header(constant.TOKEN_HEADER));

		return {
			register: settingRow.register,
			title: settingRow.title || 'K-Mail',
			manyEmail: settingRow.manyEmail,
			addEmail: settingRow.addEmail,
			autoRefresh: settingRow.autoRefresh,
			trashRetentionDays: settingRow.trashRetentionDays,
			addEmailVerify: settingRow.addEmailVerify,
			registerVerify: settingRow.registerVerify,
			loginVerify: settingRow.loginVerify,
			send: settingRow.send,
			r2Domain: settingRow.r2Domain,
			siteKey: settingRow.siteKey,
			background: settingRow.background,
			loginOpacity: settingRow.loginOpacity,
			domainList: sessionUser ? settingRow.domainList : loginDomains,
			loginDomains,
			regKey: settingRow.regKey,
			regVerifyOpen: settingRow.regVerifyOpen,
			addVerifyOpen: settingRow.addVerifyOpen,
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
			linuxdoClientId: settingRow.linuxdoClientId,
			linuxdoSwitch: settingRow.linuxdoSwitch,
			githubClientId: settingRow.githubClientId,
			githubSwitch: settingRow.githubSwitch,
			googleClientId: settingRow.googleClientId,
			googleSwitch: settingRow.googleSwitch,
			minEmailPrefix: settingRow.minEmailPrefix,
			projectLink: settingRow.projectLink,
			translate: translateAvailable(c.env, settingRow)
		};
	},

};

export default settingService;
