// 这个标识只用于选择会话和定位实时连接。JWT 内的随机凭据不返回给其他设备。
export async function sessionId(token) {
	const bytes = new TextEncoder().encode('k-mail:session:' + token);
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
