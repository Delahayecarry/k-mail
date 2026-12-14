import JwtUtils from '../utils/jwt-utils';
import constant from '../const/constant';
import { readSession } from './session-revocation';
import { sessionId } from './session-id';

// 可选登录态、HTTP 和实时连接共用，JWT 只证明签发过，D1 决定现在是否有效。
export async function getVerifiedSession(env, token) {
	if (!token) {
		return null;
	}

	const result = await JwtUtils.verifyToken({ env }, token);
	if (!result || result.gen !== constant.AUTH_GEN) {
		return null;
	}

	const { userId, token: sessionToken } = result;
	if (!Number.isSafeInteger(userId) || userId <= 0 || typeof sessionToken !== 'string' || !sessionToken) {
		return null;
	}

	const id = await sessionId(sessionToken);
	const row = await readSession(env, userId, id, result.exp === undefined);
	if (!row) return null;
	const { email, version, legacyHash, activeTime } = row;
	const expiresAt = result.exp ? Math.min(row.expiresAt, result.exp * 1000) : row.expiresAt;
	return { user: { userId, email }, id, version, legacyHash, activeTime, token: sessionToken, iat: result.iat, exp: result.exp, expiresAt };
}

export async function getSessionUser(env, token) {
	return (await getVerifiedSession(env, token))?.user ?? null;
}

const userContext = {
	getUserId(c) {
		return c.get('user').userId;
	},

	getUser(c) {
		return c.get('user');
	}
};
export default userContext;
