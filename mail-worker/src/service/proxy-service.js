import { parseHTML } from 'linkedom';
import { imagePath, mapMailImages, originalImage } from '../../../shared/mail-media.mts';
import { activeMediaMail, mediaKey, openMedia, sealMedia } from '../security/mail-media';
import { fetchImage, imageError, imageTarget } from '../security/image-fetch';
import { readSession } from '../security/session-revocation';
import settingService from './setting-service';
import securityRateLimit from './security-rate-limit-service';
import permService from './perm-service';

// 只处理已经通过详情/分享/预览权限检查的邮件。正文中的普通文本和超链接不会签发图片授权。
async function grants(c, mail, access, document) {
	const urls = new Set();
	mapMailImages(document, url => {
		if (urls.size < 150 && imageTarget(url)) urls.add(url);
		return url;
	});
	if (!urls.size) return;
	const { imageProxy } = await settingService.query(c);
	if (imageProxy !== 0) return;
	const session = c.get?.('session');
	const expiresAt = Math.min(Date.now() + 3600_000, access?.expiresAt ?? session?.expiresAt ?? Infinity);
	const claims = {
		emailId: mail.emailId, userId: mail.userId, accountId: mail.accountId, expiresAt,
		shareId: access?.shareId, viewerId: session?.user.userId, sessionId: session?.id
	};
	const key = await mediaKey(c.env, 'image');
	const tokens = Object.fromEntries(await Promise.all([...urls].map(async url => [url, await sealMedia(key, claims, url)])));
	return { tokens, expiresAt };
}

async function canLoad(c, grant) {
	const mail = await activeMediaMail(c.env, grant);
	if (!mail) return false;
	if (grant.shareId) {
		const link = await c.env.db.prepare(`SELECT 1 FROM mail_share WHERE share_id = ? AND user_id = ?
			AND account_id = ? AND cutoff_email_id < ? AND revoked_at IS NULL AND expires_at > ?`)
			.bind(grant.shareId, mail.userId, mail.accountId, mail.emailId, Date.now()).first();
		return Boolean(link) && (mail.ownerEmail === c.env.admin ||
			(await permService.userPermKeys(c, mail.userId)).includes('account:share'));
	}
	if (grant.sessionId) {
		const viewer = await readSession(c.env, grant.viewerId, grant.sessionId);
		if (!viewer) return false;
		if (grant.viewerId !== mail.userId && viewer.email !== c.env.admin) {
			return (await permService.userPermKeys(c, grant.viewerId)).includes('all-email:query');
		}
	}
	return true;
}

const proxyService = {
	// 工作台和分享页保留原文，由浏览器依据用户的远程图片偏好决定是否使用授权。
	async attachImages(c, mail, access) {
		if (!mail?.content || (!access && !c.get?.('session')) || !/(?:src|poster|background)\s*=|srcset\s*=|url\s*\(/i.test(mail.content)) return;
		const { document } = parseHTML(mail.content);
		const images = await grants(c, mail, access, document);
		if (images) mail.remoteImages = images;
	},

	async rewriteHtml(c, mail, expiresAt) {
		const { document } = parseHTML(mail.content);
		const images = await grants(c, mail, { expiresAt }, document);
		mapMailImages(document, url => images?.tokens[url] ? imagePath(url, images.tokens[url]) : '');
		return document.toString();
	},

	async fetchImage(env, request) {
		if (request.method !== 'GET') return imageError(405);
		const url = new URL(request.url);
		const target = imageTarget(url.searchParams.get('url'));
		if (!target) return imageError(400);
		const grant = await openMedia(env, 'image', url.searchParams.get('grant'), target.href);
		if (!grant) return imageError(403);
		const c = { env, req: { header: name => request.headers.get(name) } };
		try {
			const { imageProxy, imageMaxMb } = await settingService.query(c);
			if (imageProxy !== 0) return imageError(403);
			await securityRateLimit.consume(c, 'image-ip', c.req.header('CF-Connecting-IP') || 'unknown', 300, 60);
			await securityRateLimit.consume(c, 'image-user', String(grant.viewerId ?? grant.userId), 180, 60);
			if (!await canLoad(c, grant)) return imageError(403);
			return await fetchImage(target, imageMaxMb * 1024 * 1024, url.hostname);
		} catch (error) {
			return imageError(error.code === 429 ? 429 : 502);
		}
	},

	fromProxyPath: originalImage,

	// 编辑器引用旧邮件或代理图片时，不把临时凭证发送给收件人。
	restoreHtml(html) {
		if (!html?.includes('proxy?')) return html;
		const { document } = parseHTML(html);
		const css = text => text.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote, url) => {
			const original = originalImage(url);
			return original ? `url(${quote}${original}${quote})` : match;
		});
		for (const attr of ['src', 'poster', 'background', 'data-src', 'data-original', 'data-lazy-src']) {
			document.querySelectorAll(`[${attr}]`).forEach(el => {
				const original = originalImage(el.getAttribute(attr));
				if (original) el.setAttribute(attr, original);
			});
		}
		document.querySelectorAll('[srcset]').forEach(el => {
			const value = el.getAttribute('srcset').split(',').map(part => {
				const [src, ...rest] = part.trim().split(/\s+/);
				return [originalImage(src) || src, ...rest].join(' ');
			}).join(', ');
			el.setAttribute('srcset', value);
		});
		document.querySelectorAll('[style]').forEach(el => el.setAttribute('style', css(el.getAttribute('style'))));
		document.querySelectorAll('style').forEach(el => { el.textContent = css(el.textContent); });
		return document.toString();
	}
};

export default proxyService;
