import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import verifyUtils from '../utils/verify-utils';

// 密钥只保存在独立的 D1 表中，不随站点设置写入 KV。旧站首次使用时自动建表。
const ready = new WeakMap();
const normalizeDomain = domain => String(domain || '').trim().replace(/^@/, '').toLowerCase();

async function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		const pending = db.prepare(`CREATE TABLE IF NOT EXISTS sendflare_token (
			domain TEXT PRIMARY KEY,
			token TEXT NOT NULL
		)`).run().catch(error => {
			ready.delete(db);
			throw error;
		});
		ready.set(db, pending);
	}
	await ready.get(db);
	return db;
}

export async function getSendflareToken(c, domain) {
	const db = await ensure(c);
	const row = await db.prepare('SELECT token FROM sendflare_token WHERE domain = ?').bind(normalizeDomain(domain)).first();
	return row?.token ?? null;
}

export async function listSendflareTokens(c) {
	const db = await ensure(c);
	const { results } = await db.prepare(`SELECT domain,
		CASE WHEN length(token) > 8 THEN substr(token, 1, 4) ELSE '' END || '******' AS masked
		FROM sendflare_token ORDER BY domain`).all();
	return Object.fromEntries(results.map(row => [row.domain, row.masked]));
}

export async function hasSendflareToken(c, domains) {
	const db = await ensure(c);
	return Boolean(await db.prepare('SELECT 1 FROM sendflare_token WHERE domain IN (SELECT value FROM json_each(?)) LIMIT 1')
		.bind(JSON.stringify(domains)).first());
}

export async function setSendflareTokens(c, patch, domains) {
	if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) {
		throw new BizError(t('sendflareTokenInvalid'), 400);
	}
	const db = await ensure(c);
	const seen = new Set();
	const statements = Object.entries(patch).map(([key, value]) => {
		const domain = normalizeDomain(key);
		if (!verifyUtils.isDomain(domain) || seen.has(domain)) throw new BizError(t('domainInvalid'), 400);
		seen.add(domain);
		// 只允许显式空串删除，即使该域名已经从站点移除。
		if (value === '') return db.prepare('DELETE FROM sendflare_token WHERE domain = ?').bind(domain);
		if (!domains.includes(domain)) throw new BizError(t('notExistDomain'), 400);
		const token = typeof value === 'string' ? value.trim() : '';
		if (!/^[!-~]{1,4096}$/.test(token) || token.includes('******')) {
			throw new BizError(t('sendflareTokenInvalid'), 400);
		}
		return db.prepare(`INSERT INTO sendflare_token (domain, token) VALUES (?, ?)
			ON CONFLICT(domain) DO UPDATE SET token = excluded.token`).bind(domain, token);
	});
	await db.batch(statements);
}
