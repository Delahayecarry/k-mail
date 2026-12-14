import { DEFAULT_PREVIEW_MINUTES, PREVIEW_MINUTES } from '../../../shared/mail-media.mts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

// 预览和图片各自派生密钥，不接受网页登录 JWT。URL 作为附加认证数据，不能替换图片目标。
export async function mediaKey(env, purpose) {
	if (!env.jwt_secret) throw new Error('Missing signing secret');
	const material = await crypto.subtle.digest('SHA-256', encoder.encode(`k-mail:${purpose}:v1\0${env.jwt_secret}`));
	return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealMedia(key, claims, url = '') {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(url) },
		key, encoder.encode(JSON.stringify(claims)));
	return 'v1.' + encode([...iv, ...new Uint8Array(sealed)]);
}

export async function openMedia(env, purpose, token, url = '') {
	if (typeof token !== 'string' || !/^v1\.[\w-]{40,1024}$/.test(token)) return null;
	try {
		const bytes = Uint8Array.from(atob(token.slice(3).replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
		if (encode(bytes) !== token.slice(3)) return null;
		const plain = await crypto.subtle.decrypt({
			name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(url)
		}, await mediaKey(env, purpose), bytes.subarray(12));
		const data = JSON.parse(decoder.decode(plain));
		if (!Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now() ||
			!Number.isSafeInteger(data.emailId) || data.emailId <= 0 ||
			!Number.isSafeInteger(data.userId) || data.userId < 0 ||
			!Number.isSafeInteger(data.accountId) || data.accountId < 0) return null;
		return data;
	} catch {
		return null;
	}
}

export async function telegramPreviewUrl(c, origin, mail, minutes) {
	if (!origin) return '';
	const ttl = PREVIEW_MINUTES.includes(minutes) ? minutes : DEFAULT_PREVIEW_MINUTES;
	const { emailId, userId, accountId } = mail;
	const token = await sealMedia(await mediaKey(c.env, 'telegram'), {
		emailId, userId, accountId, expiresAt: Date.now() + ttl * 60_000
	});
	return `${origin.replace(/\/+$/, '')}/api/telegram/getEmail/${token}`;
}

// 每次使用都重新检查归属和当前状态。只有站点机器人和全站邮件可以签发无人收件的授权。
export function activeMediaMail(env, { emailId, userId, accountId }, withBody = false) {
	return env.db.prepare(`SELECT e.email_id AS emailId, e.user_id AS userId, e.account_id AS accountId,
			u.email AS ownerEmail ${withBody ? ', e.content, e.text' : ''}
		FROM email e LEFT JOIN user u ON u.user_id = e.user_id
		LEFT JOIN account a ON a.account_id = e.account_id AND a.user_id = e.user_id
		WHERE e.email_id = ? AND e.user_id = ? AND e.account_id = ? AND e.is_del = 0
		AND ((e.user_id = 0 AND e.account_id = 0) OR
			(u.is_del = 0 AND u.status = 0 AND a.is_del = 0 AND (a.expire_time IS NULL OR a.expire_time > datetime('now'))))`)
		.bind(emailId, userId, accountId).first();
}
