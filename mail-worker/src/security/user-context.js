import JwtUtils from '../utils/jwt-utils';
import constant from '../const/constant';
import KvConst from '../const/kv-const';

// 可选登录态的入口同样检查会话是否仍在 KV 中，避免已退出或失效的 JWT 获得登录后配置。
export async function getSessionUser(env, token) {
	if (!token) {
		return null;
	}

	const result = await JwtUtils.verifyToken({ env }, token);
	if (!result || result.gen !== constant.AUTH_GEN) {
		return null;
	}

	const { userId, token: sessionToken } = result;
	if (!userId || !sessionToken) {
		return null;
	}

	const authInfo = await env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });
	if (!authInfo?.tokens?.includes(sessionToken)) {
		return null;
	}

	return authInfo.user;
}

const userContext = {
	getUserId(c) {
		return c.get('user').userId;
	},

	getUser(c) {
		return c.get('user');
	},

	async getToken(c) {
		const jwt = c.req.header(constant.TOKEN_HEADER);
		const result = await JwtUtils.verifyToken(c,jwt);
		return result?.token;
	},
};
export default userContext;
