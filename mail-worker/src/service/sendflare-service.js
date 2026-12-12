import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const unconfirmed = () => new BizError(t('sendflareUnconfirmed'), 502);

// 单封回执有 emailId 和 emilId 两种拼写。群发可能只返回整批请求的回执。
function receipt(result, batch) {
	const { data, requestId } = result;
	const records = data?.emailIds ?? data?.emilIds ?? data?.ids ?? data;
	const ids = new Set();
	for (const item of Array.isArray(records) ? records : [records]) {
		const id = typeof item === 'string' ? item : item?.emailId ?? item?.emilId ?? item?.id;
		if (typeof id === 'string' && /^[^\s,\x00-\x1f\x7f]{1,256}$/.test(id)) ids.add(id);
	}
	if (ids.size) return 'sendflare:' + [...ids].join(',');
	if (!batch) throw unconfirmed();

	// 服务商明确受理了整批邮件时，缺少逐封 ID 不应导致用户重复发送。
	if (typeof requestId === 'string' && /^[\w-]{1,128}$/.test(requestId)) return 'sendflare:request:' + requestId;
	return 'sendflare:accepted:' + crypto.randomUUID();
}

// https://docs.sendflare.com/docs/api/integration/
// 单封和群发的 to 类型及回执格式不同。只传服务商支持的附件字段。
export async function sendViaSendflare(token, params) {
	const { accountEmail, receiveEmail, subject, text, html, ccEmail = [], bccEmail = [], attachments = [] } = params;
	const batch = receiveEmail.length > 1;
	const payload = {
		from: accountEmail,
		to: batch ? receiveEmail : receiveEmail[0],
		subject,
		body: html || text || ' ',
		// Sendflare 不接受自定义线程头。回复关联仍由 K-Mail 在本地保存。
		replyTo: [accountEmail]
	};
	if (text) payload.text = text;
	if (ccEmail.length) payload.cc = ccEmail;
	if (bccEmail.length) payload.bcc = bccEmail;
	if (attachments.length) {
		payload.attachments = attachments.map(({ filename, content, mimeType, contentType, contentId }) => ({
			filename, content,
			contentType: mimeType || (typeof contentType === 'string' ? contentType : 'application/octet-stream'),
			disposition: contentId ? 'inline' : 'attachment',
			...(contentId ? { contentId: contentId.replace(/^<|>$/g, '') } : {})
		}));
	}

	let response;
	try {
		response = await fetch('https://api.sendflare.com/v1/' + (batch ? 'batchSend' : 'send'), {
			method: 'POST',
			headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8' },
			body: JSON.stringify(payload),
			// 当前 Workers 兼容日期不支持 error，手动拒绝重定向，避免携带密钥跟随跳转。
			redirect: 'manual',
			signal: AbortSignal.timeout(30000)
		});
	} catch {
		throw unconfirmed();
	}
	if (response.status >= 300 && response.status < 400) {
		await response.body?.cancel().catch(() => {});
		throw new BizError(t('sendflareRedirect', { status: response.status }), 502);
	}

	// 不透传上游响应正文或异常，其中可能包含请求里的地址、密钥等信息。
	const result = await response.json().catch(() => null);
	const code = result?.code;
	const hasErrorCode = Number.isSafeInteger(code) && code !== 0;
	if (result?.success === false || hasErrorCode || (response.status >= 400 && response.status < 500)) {
		const fallback = t(response.status === 401 ? 'sendflareTokenInvalid' : 'sendflareRejected');
		const reason = hasErrorCode ? t('sendflareReason.' + code, { defaultValue: fallback }) : fallback;
		const detail = 'HTTP ' + response.status + (hasErrorCode ? ', ' + code : '');
		throw new BizError(reason + ' (' + detail + ')', 502);
	}
	if (!response.ok || result?.success !== true || (code !== undefined && code !== 0)) throw unconfirmed();
	return receipt(result, batch);
}
