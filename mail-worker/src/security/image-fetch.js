import ipaddr from 'ipaddr.js';

const redirects = new Set([301, 302, 303, 307, 308]);
// 不将访客 IP 传给图片站点；跨 Cloudflare 区域的请求由平台另行设置固定地址。
const anonymousHeaders = { 'X-Real-IP': '192.0.2.1', 'CF-Connecting-IP': '192.0.2.1' };
const formats = {
	'image/png': bytes => [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b),
	'image/jpeg': bytes => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
	'image/gif': (_, text) => /^GIF8[79]a/.test(text),
	'image/webp': (_, text) => text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP',
	'image/avif': (_, text) => /^ftypavi[fs]$/.test(text.slice(4, 12))
};
const aliases = new Map([
	['image/jpg', 'image/jpeg'], ['image/pjpeg', 'image/jpeg'],
	['image/x-png', 'image/png'], ['image/apng', 'image/png']
]);

const publicHost = host => host.length <= 253 && host.includes('.') &&
	host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
	!/(^|\.)(localhost|local|internal|lan|home|arpa|onion|invalid|test|example)$/i.test(host) &&
	!ipaddr.isValid(host);

export function imageTarget(raw, base) {
	if (!raw || raw.length > 8192) return null;
	try {
		const target = new URL(raw, base);
		if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password ||
			target.port || !publicHost(target.hostname) || target.href === base?.href) return null;
		target.hash = '';
		return target;
	} catch {
		return null;
	}
}

function publicAddress(value) {
	const ip = ipaddr.parse(value);
	if (ip.range() !== 'unicast') return false;
	// 只接受全球单播 IPv6，排除映射地址、转换地址和保留网段。
	return ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3);
}

// 在 Workers 的公网 fetch 边界外再检查 DNS；解析失败、混合公网/非公网结果均拒绝。
async function publicDns(host, signal) {
	const answers = await Promise.all(['A', 'AAAA'].map(async type => {
		// 当前 Workers 兼容日期不支持 redirect: 'error'。手动模式不跟随跳转，下面拒绝非 2xx。
		const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
			signal, redirect: 'manual', headers: { ...anonymousHeaders, Accept: 'application/dns-json' }
		});
		if (!res.ok) {
			await res.body?.cancel();
			throw new Error('DNS unavailable');
		}
		const data = await res.json();
		if (data.Status !== 0 || data.TC) throw new Error('DNS resolution failed');
		return data.Answer || [];
	}));
	let found = false;
	for (const record of answers.flat()) {
		if (record.type === 5 && !publicHost(record.data.replace(/\.$/, ''))) return false;
		if (record.type !== 1 && record.type !== 28) continue;
		if (!publicAddress(record.data)) return false;
		found = true;
	}
	return found;
}

export function imageError(status) {
	return new Response(null, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function reject(res, status) {
	await res.body?.cancel();
	return imageError(status);
}

async function imageResponse(res, limit, signal) {
	if (res.status !== 200 || !res.body) return reject(res, 502);
	const declared = res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
	const type = aliases.get(declared) || declared;
	// 部分 CDN 对没有扩展名的图片只返回通用二进制类型。仅对这些响应按文件头识别。
	const generic = !type || type === 'application/octet-stream' || type === 'binary/octet-stream';
	if (!generic && !Object.hasOwn(formats, type)) return reject(res, 415);
	if (Number(res.headers.get('Content-Length')) > limit) return reject(res, 413);

	// 先读够文件头，随后按解码后的实际字节计数；不信任上游的长度，不缓存整张图片。
	const reader = res.body.getReader();
	const prefix = new Uint8Array(12);
	const chunks = [];
	let size = 0;
	while (size < prefix.length) {
		const { done, value } = await reader.read();
		if (done) break;
		if (!value.length) continue;
		if (size + value.length > limit) {
			await reader.cancel();
			return imageError(413);
		}
		prefix.set(value.subarray(0, prefix.length - size), size);
		size += value.length;
		chunks.push(value);
	}
	const header = String.fromCharCode(...prefix);
	const detected = Object.keys(formats).find(format => formats[format](prefix, header));
	if (size < prefix.length || !detected || (!generic && detected !== type)) {
		await reader.cancel();
		return imageError(415);
	}
	const stream = new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
		},
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done) return controller.close();
			size += value.length;
			if (signal.aborted || size > limit) {
				controller.error(new Error('Image transfer stopped'));
				await reader.cancel();
				return;
			}
			controller.enqueue(value);
		},
		cancel: () => reader.cancel()
	});
	return new Response(stream, { headers: {
		'Content-Type': detected,
		'X-Content-Type-Options': 'nosniff',
		'Cache-Control': 'private, no-store',
		'Content-Security-Policy': "sandbox; default-src 'none'",
		'Referrer-Policy': 'no-referrer'
	} });
}

export async function fetchImage(target, limit, ownHost) {
	const signal = AbortSignal.timeout(8000);
	try {
		for (let hop = 0; hop <= 3; hop++) {
			if (!target || target.hostname === ownHost || !await publicDns(target.hostname, signal)) return imageError(403);
			const res = await fetch(target.href, {
				signal, redirect: 'manual', credentials: 'omit', cache: 'no-store',
				headers: {
					...anonymousHeaders,
					Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif',
					'Accept-Encoding': 'identity', 'User-Agent': 'K-Mail Image Proxy'
				}
			});
			if (!redirects.has(res.status)) return await imageResponse(res, limit, signal);
			await res.body?.cancel();
			target = imageTarget(res.headers.get('Location'), target);
		}
	} catch {
		if (signal.aborted) return imageError(504);
	}
	return imageError(502);
}
