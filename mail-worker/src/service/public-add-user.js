import dayjs from 'dayjs';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import cryptoUtils from '../utils/crypto-utils';
import emailUtils from '../utils/email-utils';
import reqUtils from '../utils/req-utils';
import verifyUtils from '../utils/verify-utils';
import roleService from './role-service';
import settingService from './setting-service';

export default async function addUser(c, params) {
	const list = params?.list;
	if (!Array.isArray(list)) throw new BizError(t('invalidRequest'), 400);
	if (!list.length) return;

	if ((await settingService.loginPolicy(c)).passwordLogin !== 0) {
		throw new BizError(t('passwordLoginDisabled'), 403);
	}
	const role = await roleService.selectDefaultRole(c);
	if (!role) throw new BizError(t('roleNotExist'));

	for (const row of list) {
		if (typeof row?.email !== 'string' || !verifyUtils.isEmail(row.email)) {
			throw new BizError(t('notEmail'));
		}
		// 与站长 API Key 一样，建号权限不含分配角色或创建站长账号。
		if (row.email.toLowerCase() === c.env.admin?.toLowerCase() ||
			row.type !== undefined || row.roleId !== undefined ||
			(row.roleName != null && row.roleName !== '' && row.roleName !== role.name)) {
			throw new BizError(t('unauthorized'), 403);
		}
		if (row.password != null && typeof row.password !== 'string') {
			throw new BizError(t('invalidRequest'), 400);
		}
		if (row.password && row.password.length < 6) throw new BizError(t('pwdMinLength'));
		if (!await settingService.hasDomain(c, row.email)) throw new BizError(t('notEmailDomain'));
	}

	const ip = reqUtils.getIp(c);
	const { os, browser, device } = reqUtils.getUserAgent(c);
	const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

	// 哈希期间设置可能改变。两条写入在同一批事务中复核策略，只关联刚插入的邮箱。
	const insertUser = c.env.db.prepare(`INSERT INTO user
		(email, password, salt, type, os, browser, active_ip, create_ip, device, active_time, create_time)
		SELECT ?, ?, ?, role_id, ?, ?, ?, ?, ?, ?, ? FROM setting, role
		WHERE password_login = 0 AND is_default = 1 AND role_id = ? LIMIT 1 RETURNING user_id`);
	const insertAccount = c.env.db.prepare(`INSERT INTO account (email, name, user_id)
		SELECT ?, ?, (SELECT user_id FROM user WHERE email COLLATE NOCASE = ?) FROM setting, role
		WHERE password_login = 0 AND is_default = 1 AND role_id = ? LIMIT 1`);
	const statements = [];
	for (const { email, password } of list) {
		const { salt, hash } = await cryptoUtils.hashPassword(password || cryptoUtils.genRandomPwd());
		statements.push(
			insertUser.bind(email, hash, salt, os, browser, ip, ip, device, now, now, role.roleId),
			insertAccount.bind(email, emailUtils.getName(email), email, role.roleId)
		);
	}

	try {
		const [first] = await c.env.db.batch(statements);
		if (!first.results.length) throw new BizError(t('unauthorized'), 403);
	} catch (error) {
		if (error.message?.includes('UNIQUE constraint failed')) throw new BizError(t('emailExistDatabase'));
		throw error;
	}
}
