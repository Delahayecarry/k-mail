import permService from '../service/perm-service';
import { isLocalHostname } from '../security/response-headers';

export { getVerifiedSession as getWsSession, getSessionUser as getWsUser } from '../security/user-context';

// 全部邮件通道：管理员或具备 all-email:query 的用户才能订阅。
export async function canWatchAllEmail(env, user) {
	if (!user?.userId) {
		return false;
	}
	if (user.email && env.admin && user.email === env.admin) {
		return true;
	}
	const keys = await permService.userPermKeys({ env }, user.userId);
	return keys.includes('all-email:query');
}

// 校验 Origin，防止其它站点拿 token 连上。
// 生产要求 host 一致；本地允许 localhost / 127.0.0.1 跨端口（Vite + wrangler）。
export function hasValidWsOrigin(request) {
	const origin = request.headers.get('Origin');
	if (!origin) {
		return true;
	}

	try {
		const originHost = new URL(origin).hostname;
		const reqHost = new URL(request.url).hostname;
		if (originHost === reqHost) {
			return true;
		}
		return isLocalHostname(originHost) && isLocalHostname(reqHost);
	} catch {
		return false;
	}
}

