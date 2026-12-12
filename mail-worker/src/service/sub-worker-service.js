import PostalMime from 'postal-mime';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { forEachLimit } from '../utils/concurrency';
import { settingConst } from '../const/entity-const';
import cryptoUtils from '../utils/crypto-utils';
import subWorkerStore from '../utils/sub-worker-store';
import settingService from './setting-service';
import { deliverEmail } from '../email/email';
import { normalizeDomain } from './mail-domain-service';

/*
 * 收信子服务器：部署在其他 Worker（可以是另一个 Cloudflare 账号）上的 mail-sub-worker，只负责收信并暂存。
 * 主站按进度增量拉取，拉回来的邮件和本 Worker 直接收到的邮件走同一套收信规则（deliverEmail），
 * 导入后通知子服务器删掉已拉取的部分。
 *
 * 触发拉取的时机：子服务器收到新邮件后通知主站（实时）、有人打开收件箱、每小时的定时任务、后台手动同步。
 */

const PAGE_SIZE = 20;
// 单次同步最长占用锁的时间；超时后锁自动失效，下一次可以接着拉
const LOCK_TTL = 3 * 60_000;
// 打开收件箱触发的同步，距上次不到这么久就跳过
const LIST_SYNC_INTERVAL = 20_000;
const MIN_TOKEN_LENGTH = 32;
const SYNC_ISSUES = {
	upgrade_required: 'subWorkerUpgrade',
	instance_changed: 'subWorkerChanged',
	cursor_rollback: 'subWorkerRollback'
};
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function pause(issue) {
	const error = new BizError(t(SYNC_ISSUES[issue]), 409);
	error.syncIssue = issue;
	return error;
}

function savedIssue(row) {
	const issue = row.lastError?.startsWith('sync:') && row.lastError.slice(5);
	return Object.hasOwn(SYNC_ISSUES, issue) ? issue : null;
}

function validateQueue(info) {
	if (typeof info.instanceId !== 'string' || !UUID.test(info.instanceId) || ![info.highWater, info.firstId, info.servedThrough]
		.every(value => Number.isSafeInteger(value) && value >= 0)) throw pause('upgrade_required');
}

function queueIssue(row, info) {
	validateQueue(info);
	if (row.instanceId && row.instanceId !== info.instanceId) return 'instance_changed';
	// 首次升级没有旧库身份，待取邮件与旧进度重叠时不能猜测已导入。
	// 已绑定的库还需区分确认丢失与备份回退。清空队列不会重置自增序列。
	const overlap = info.firstId > 0 && info.firstId <= row.cursor;
	if (savedIssue(row) === 'cursor_rollback' || row.cursor > info.highWater ||
		(overlap && (!row.instanceId || info.servedThrough < row.cursor))) return 'cursor_rollback';
	return null;
}

async function editRow(c, row, patch) {
	if (!await subWorkerStore.update(c, row.id, patch, { expected: row })) throw new BizError(t('subWorkerBusy'), 409);
}

async function syncPatch(c, row, owner, patch) {
	if (!await subWorkerStore.update(c, row.id, patch, { owner })) throw new Error('Sync lease lost');
	Object.assign(row, patch);
}

function executionCtx(c) {
	try {
		return c.executionCtx;
	} catch {
		return undefined;
	}
}

function runInBackground(c, task) {
	const ctx = executionCtx(c);
	const guarded = task.catch(e => console.error('sub worker sync failed:', e));
	if (ctx?.waitUntil) ctx.waitUntil(guarded);
}

/** 统一成 https://host[:port][/path]，去掉结尾的 / */
function normalizeUrl(input) {
	let text = String(input || '').trim();
	if (!text) throw new BizError(t('subWorkerUrlInvalid'));
	if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
	let url;
	try {
		url = new URL(text);
	} catch {
		throw new BizError(t('subWorkerUrlInvalid'));
	}
	if (!['http:', 'https:'].includes(url.protocol)) throw new BizError(t('subWorkerUrlInvalid'));
	return (url.origin + url.pathname).replace(/\/+$/, '');
}

function normalizeDomains(list) {
	return [...new Set((Array.isArray(list) ? list : []).map(normalizeDomain).filter(Boolean))].sort();
}

function requiredDomains(info) {
	const domains = normalizeDomains(info.domains);
	if (!domains.length) throw new BizError(t('subWorkerNoDomain'));
	return domains;
}

function base64ToBytes(base64) {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** 调用子服务器接口；把常见失败翻译成能看懂的提示 */
async function callSub(url, apiToken, path, { method = 'GET', body, timeout = 15_000 } = {}) {
	let res;
	try {
		res = await fetch(url + path, {
			method,
			headers: {
				authorization: `Bearer ${apiToken}`,
				accept: 'application/json',
				...(body ? { 'content-type': 'application/json' } : {})
			},
			body: body ? JSON.stringify(body) : undefined,
			redirect: 'manual',
			signal: AbortSignal.timeout(timeout)
		});
	} catch (e) {
		throw new BizError(t('subWorkerUnreachable', { msg: e.message }));
	}
	const text = await res.text();
	// 同一账号下 Worker 之间用 workers.dev 地址互相请求会被 Cloudflare 拦下
	if (/error code: 1042/.test(text)) throw new BizError(t('subWorker1042'));
	let data = null;
	try {
		data = JSON.parse(text);
	} catch {
		data = null;
	}
	if (res.status === 401) throw new BizError(t('subWorkerTokenInvalid'));
	if (!data || data.service !== 'k-mail-sub') throw new BizError(t('subWorkerBadResponse', { status: res.status }));
	if (res.status === 409 && Object.hasOwn(SYNC_ISSUES, data.code)) throw pause(data.code);
	if (!res.ok || data.ok === false) throw new BizError(data.error || t('subWorkerBadResponse', { status: res.status }));
	return data;
}

// 旧子站的写接口会忽略 instanceId。独立路径确保切到旧版时只能失败。
function writeQueue(row, action, body) {
	return callSub(row.url, row.apiToken, '/api/v2/' + action, {
		method: 'POST', body: { ...body, instanceId: row.instanceId }
	});
}

/** 列表里返回给后台的样子：不带密钥 */
function publicRow(row) {
	const { apiToken, ...rest } = row;
	const syncIssue = savedIssue(row);
	return { ...rest, syncIssue, lastError: syncIssue ? t(SYNC_ISSUES[syncIssue]) : row.lastError,
		apiTokenTail: apiToken ? apiToken.slice(-4) : '' };
}

const subWorkerService = {

	async list(c) {
		return (await subWorkerStore.list(c)).map(publicRow);
	},

	/** 测试连接：没填密钥时用已保存的（编辑时不改密钥） */
	async test(c, { id, url, apiToken }) {
		let token = String(apiToken || '').trim();
		if (!token && id) token = (await subWorkerStore.get(c, Number(id)))?.apiToken || '';
		if (!token) throw new BizError(t('subWorkerTokenRequired'));
		const info = await callSub(normalizeUrl(url), token, '/api/info');
		validateQueue(info);
		return { name: info.name || '', version: info.version || '', domains: normalizeDomains(info.domains), pending: Number(info.pending) || 0 };
	},

	async add(c, { name, url, apiToken }) {
		const token = String(apiToken || '').trim();
		if (token.length < MIN_TOKEN_LENGTH) throw new BizError(t('subWorkerTokenShort', { n: MIN_TOKEN_LENGTH }));
		const normalized = normalizeUrl(url);
		const rows = await subWorkerStore.list(c);
		if (rows.some(row => row.url === normalized)) throw new BizError(t('subWorkerExists'));

		const info = await callSub(normalized, token, '/api/info');
		validateQueue(info);
		if (rows.some(row => row.instanceId === info.instanceId)) throw new BizError(t('subWorkerExists'));
		const domains = requiredDomains(info);

		const row = await subWorkerStore.add(c, {
			name: String(name || '').trim().slice(0, 40) || info.name || new URL(normalized).hostname,
			url: normalized,
			instanceId: info.instanceId,
			apiToken: token,
			domains
		});
		await settingService.refresh(c);
		// 子服务器里可能已经攒了一些邮件，加上后马上拉一次
		runInBackground(c, this.syncWorker(c, row.id, { ctx: executionCtx(c) }));
		return publicRow(row);
	},

	async update(c, { id, name, url, apiToken, status }) {
		const row = await subWorkerStore.get(c, Number(id));
		if (!row) throw new BizError(t('subWorkerNotFound'));

		const patch = {};
		if (name !== undefined) patch.name = String(name || '').trim().slice(0, 40) || row.name;
		if (url !== undefined) patch.url = normalizeUrl(url);
		if (apiToken) {
			const token = String(apiToken).trim();
			if (token.length < MIN_TOKEN_LENGTH) throw new BizError(t('subWorkerTokenShort', { n: MIN_TOKEN_LENGTH }));
			patch.apiToken = token;
		}
		if (status !== undefined) {
			patch.status = Number(status) === 1 ? 1 : 0;
			if (patch.status === 0) await this.assertKeepsDomain(c, row);
		}

		// 保存地址不代表同意换库。确认前保留原绑定、域名和进度。
		if (patch.url || patch.apiToken) {
			const info = await callSub(patch.url || row.url, patch.apiToken || row.apiToken, '/api/info');
			const issue = queueIssue(row, info);
			if ((await subWorkerStore.list(c)).some(other => other.id !== row.id &&
				(other.url === (patch.url || row.url) || other.instanceId === info.instanceId))) throw new BizError(t('subWorkerExists'));
			if (issue) {
				patch.lastError = 'sync:' + issue;
			} else {
				patch.instanceId = info.instanceId;
				patch.domains = requiredDomains(info);
				if (savedIssue(row)) patch.lastError = '';
			}
		}

		await editRow(c, row, patch);
		await settingService.refresh(c);
		return publicRow({ ...row, ...patch });
	},

	async remove(c, id) {
		const row = await subWorkerStore.get(c, Number(id));
		if (!row) return;
		if (row.status === 1) await this.assertKeepsDomain(c, row);
		await subWorkerStore.remove(c, row.id);
		await settingService.refresh(c);
	},

	/** 停用 / 删除子服务器后至少还要剩一个邮箱域名 */
	async assertKeepsDomain(c, row) {
		const own = new Set(row.domains);
		const setting = await settingService.query(c);
		const others = new Set([
			...(setting.envDomains || []),
			...(setting.extraDomains || []),
			...(setting.subWorkers || []).filter(item => item.id !== row.id).flatMap(item => item.domains || [])
		]);
		const domains = await settingService.domains(c);
		if (!domains.some(domain => !own.has(domain) || others.has(domain))) {
			throw new BizError(t('domainLastOne'));
		}
	},

	/** 重新读取子服务器的域名 */
	async refreshDomains(c, id) {
		const row = await subWorkerStore.get(c, Number(id));
		if (!row) throw new BizError(t('subWorkerNotFound'));
		const info = await callSub(row.url, row.apiToken, '/api/info');
		const issue = queueIssue(row, info);
		if (issue) {
			await editRow(c, row, { lastError: 'sync:' + issue });
			throw pause(issue);
		}
		const domains = requiredDomains(info);
		await editRow(c, row, { domains, pending: Number(info.pending) || 0 });
		await settingService.refresh(c);
		return publicRow({ ...row, domains });
	},

	async previewRebind(c, id) {
		const row = await subWorkerStore.get(c, Number(id));
		if (!row) throw new BizError(t('subWorkerNotFound'));
		const info = await callSub(row.url, row.apiToken, '/api/info');
		if (!queueIssue(row, info)) throw new BizError(t('subWorkerStale'), 409);
		const domains = requiredDomains(info);
		return { url: row.url, cursor: row.cursor, previousInstanceId: row.instanceId,
			instanceId: info.instanceId, highWater: info.highWater, pending: info.pending, domains };
	},

	async rebind(c, params) {
		const row = await subWorkerStore.get(c, Number(params.id));
		if (!row) throw new BizError(t('subWorkerNotFound'));
		if (row.instanceId !== params.previousInstanceId || row.cursor !== params.cursor || row.url !== params.url) {
			throw new BizError(t('subWorkerStale'), 409);
		}
		const info = await callSub(row.url, row.apiToken, '/api/info');
		if (!queueIssue(row, info) || info.instanceId !== params.instanceId) throw new BizError(t('subWorkerStale'), 409);
		if ((await subWorkerStore.list(c)).some(other => other.id !== row.id && other.instanceId === info.instanceId)) {
			throw new BizError(t('subWorkerExists'));
		}
		const domains = requiredDomains(info);
		if (JSON.stringify(domains) !== JSON.stringify(params.domains) ||
			!Number.isSafeInteger(params.highWater) || params.highWater > info.highWater) {
			throw new BizError(t('subWorkerStale'), 409);
		}
		const patch = { instanceId: info.instanceId, cursor: 0, domains,
			lastError: '', pending: Number(info.pending) || 0, lastOkAt: 0, lastSyncAt: 0 };
		await editRow(c, row, patch);
		await settingService.refresh(c);
		return publicRow({ ...row, ...patch });
	},

	/**
	 * 同步一个子服务器。拿不到锁（正在同步或刚同步过）时直接返回 { skipped: true }。
	 * maxPages：本次最多拉几页，剩下的留给下一次
	 */
	async syncWorker(c, id, { ctx, maxPages = 5, minInterval = 0, retry = false } = {}) {
		const setting = await settingService.query(c);
		if (setting.receive === settingConst.receive.CLOSE) {
			return { skipped: true, reason: 'receiveClosed' };
		}

		const owner = await subWorkerStore.tryLock(c, id, LOCK_TTL, minInterval);
		if (!owner) {
			return { skipped: true };
		}

		const stats = { imported: 0, rejected: 0, skipped: 0, pending: 0, isolated: 0 };
		let row;
		try {
			row = await subWorkerStore.get(c, id);
			if (!row || row.lastSyncAt !== owner || row.status !== 1) throw new Error('Sync lease lost');
			// 首次升级在使用旧游标前核对新协议。若已检测到回退，不能等新邮件把序号追平后自行恢复。
			if (!row.instanceId || retry || savedIssue(row)) {
				const info = await callSub(row.url, row.apiToken, '/api/info');
				const issue = queueIssue(row, info);
				if (issue) throw pause(issue);
				if (!row.instanceId) await syncPatch(c, row, owner, { instanceId: info.instanceId });
			}
			let cursor = row.cursor;
			let domains = row.domains;
			let reason = row.lastError?.startsWith('Isolated:') ? row.lastError.split(' · ')[1] : '';
			if (retry) await writeQueue(row, 'retry', { cursor });
			await subWorkerStore.takeDirty(c, id);

			for (let page = 0; page < maxPages; page++) {
				const path = `/api/pull?after=${cursor}&limit=${PAGE_SIZE}&isolate=1&instanceId=${row.instanceId}`;
				const data = await callSub(row.url, row.apiToken, path, { timeout: 25_000 });
				const issue = queueIssue({ ...row, cursor }, data);
				if (issue) throw pause(issue);
				stats.isolated = Number(data.isolated || 0);

				// 子服务器改了 domain 变量：顺手更新主站的域名列表
				const latestDomains = requiredDomains(data);
				if (latestDomains.join(',') !== domains.join(',')) {
					domains = latestDomains;
					await syncPatch(c, row, owner, { domains });
					await settingService.refresh(c);
				}

				const items = data.items;
				if (!Array.isArray(items)) throw new Error('Invalid mail queue');
				for (const item of items) {
					if (!Number.isSafeInteger(item.id) || item.id <= cursor || item.id > data.highWater) throw new Error('Invalid mail cursor');
					const outcome = await this.importOrIsolate(c, row, item, owner, data.isolated !== undefined,
						() => this.importItem(c, row, domains, item, setting, ctx, owner),
						error => { stats.isolated++; reason = error.message; });
					stats[outcome]++;
					cursor = Number(item.id);
					if (outcome !== 'imported') await subWorkerStore.advance(c, id, cursor, owner, row.instanceId);
				}

				if (items.length || (data.firstId > 0 && data.firstId <= cursor)) {
					// 上次确认失败时也可重试。子站必须用同一实例和已拉取范围校验累计确认。
					await writeQueue(row, 'ack', { upTo: cursor });
				}

				stats.pending = Math.max(0, Number(data.pending || 0) - items.length);
				if (data.more) continue;
				// 拉取期间子服务器又通知了新邮件，再拉一轮
				if (await subWorkerStore.takeDirty(c, id)) continue;
				break;
			}

			const lastError = stats.isolated ? `Isolated: ${stats.isolated} · ${reason || 'Retry required'}`.slice(0, 300) : '';
			await syncPatch(c, row, owner, { lastOkAt: Date.now(), lastError, pending: stats.pending });
		} catch (e) {
			// 网络波动不能解除已经记录的暂停状态。
			const issue = e.syncIssue || (row && savedIssue(row));
			const lastError = issue ? 'sync:' + issue : String(e.message || e).slice(0, 300);
			await subWorkerStore.update(c, id, { lastError }, { owner }).catch(() => {});
			throw e;
		} finally {
			await subWorkerStore.unlock(c, id, owner).catch(() => {});
		}
		return stats;
	},

	async importOrIsolate(c, row, item, owner, supported, attempt, onIsolated) {
		for (let tries = 0; ; tries++) {
			try {
				return await attempt();
			} catch (error) {
				// 请求失败不代表事务失败；检查进度和锁，避免重投已提交的邮件。
				const current = await subWorkerStore.get(c, row.id);
				if (!current || current.lastSyncAt !== owner || current.instanceId !== row.instanceId || !current.status || Date.now() >= owner + LOCK_TTL) {
					throw new Error('Sync lease lost');
				}
				if (current.cursor >= Number(item.id)) return 'imported';
				if (!supported) throw error;
				if (!tries && !item.incomplete && !error.domainMismatch) {
					await new Promise(resolve => setTimeout(resolve, 400));
					continue;
				}
				await writeQueue(row, 'isolate', { id: item.id });
				onIsolated(error);
				return 'skipped';
			}
		}
	},

	/**
	 * 导入一封：返回 imported 或 rejected。无法投递的原件必须先隔离，不能直接确认删除。
	 */
	async importItem(c, row, domains, item, setting, ctx, owner) {
		const to = String(item.to || '').trim().toLowerCase();
		const domain = to.split('@').pop();
		// 只接收子服务器自己域名下的邮件，避免子服务器往主站的其他域名里塞信
		if (!to.includes('@') || !domains.includes(domain)) {
			const error = new Error(`Mail #${item.id}: recipient domain is no longer served`);
			error.domainMismatch = true;
			throw error;
		}

		try {
			if (item.incomplete || (!item.raw && !item.parsed)) throw new Error('Incomplete message');
			const email = item.raw ? await PostalMime.parse(base64ToBytes(item.raw)) : { attachments: [], ...(item.parsed || {}) };
			const outcome = await deliverEmail(c.env, ctx, {
				email,
				to,
				envelopeFrom: item.from || '',
				setting,
				source: { id: row.id, instanceId: row.instanceId, cursor: item.id, owner }
			});
			return outcome.rejected ? 'rejected' : 'imported';
		} catch (e) {
			// 未保存原件时不能前移游标，否则下次累计 ACK 会删除这封邮件。
			throw new Error(`Mail #${item.id}: ${e.message}`, { cause: e });
		}
	},

	/** 同步全部启用的子服务器；一个失败不影响其他 */
	async syncAll(c, options = {}) {
		const setting = await settingService.query(c);
		const rows = setting.subWorkers || [];
		await forEachLimit(rows, 3, row => this.syncWorker(c, row.id, options)
			.catch(error => console.warn('Sync failed', row.id, error.message)));
	},

	/** 打开收件箱时顺手拉一次，不阻塞接口返回 */
	async syncInBackground(c) {
		const setting = await settingService.query(c).catch(() => null);
		if (!setting?.subWorkers?.length) return;
		runInBackground(c, this.syncAll(c, { ctx: executionCtx(c), maxPages: 2, minInterval: LIST_SYNC_INTERVAL }));
	},

	/** 后台「立即同步」：等同步完成，返回结果 */
	async syncNow(c, id, retry = false) {
		const row = await subWorkerStore.get(c, Number(id));
		if (!row) throw new BizError(t('subWorkerNotFound'));
		if (row.status !== 1) throw new BizError(t('subWorkerDisabled'));
		const result = await this.syncWorker(c, row.id, { ctx: executionCtx(c), maxPages: 10, retry });
		if (result.reason === 'receiveClosed') throw new BizError(t('subWorkerReceiveClosed'));
		if (result.skipped === true) throw new BizError(t('subWorkerBusy'));
		return result;
	},

	/** 子服务器收到新邮件后的通知：凭子服务器的密钥认出是哪一台，马上拉取 */
	async notify(c) {
		const header = c.req.header('authorization') || '';
		const token = header.replace(/^Bearer\s+/i, '').trim();
		if (!token) throw new BizError(t('subWorkerTokenInvalid'), 401);

		const rows = (await subWorkerStore.list(c)).filter(row => row.status === 1);
		const row = rows.find(item => cryptoUtils.safeEqual(item.apiToken, token));
		if (!row) throw new BizError(t('subWorkerTokenInvalid'), 401);

		await subWorkerStore.markDirty(c, row.id);
		runInBackground(c, this.syncWorker(c, row.id, { ctx: executionCtx(c) }));
	}
};

export default subWorkerService;
