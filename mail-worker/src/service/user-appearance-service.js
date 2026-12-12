import { isAppearance } from '../../../shared/appearance.mts';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import userContext from '../security/user-context';

// 老站无需手动迁移。与会话分开存储，退出登录、清理浏览器数据不会丢失外观。
const ready = new WeakMap();
function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		ready.set(db, db.batch([
			db.prepare(`CREATE TABLE IF NOT EXISTS user_appearance (
				user_id INTEGER PRIMARY KEY, appearance TEXT NOT NULL
			)`),
			db.prepare(`CREATE TRIGGER IF NOT EXISTS user_appearance_delete AFTER DELETE ON user BEGIN
				DELETE FROM user_appearance WHERE user_id = OLD.user_id;
			END`),
		]).catch(error => {
			ready.delete(db);
			throw error;
		}));
	}
	return ready.get(db);
}

const denied = () => new BizError(t('unauthorized'), 403);
const active = 'user_id = ? AND email COLLATE BINARY = ? AND status = 0 AND is_del = 0';

function identity(c) {
	const user = userContext.getUser(c);
	if (c.get('apiKeyScopes') || !user?.userId || !user.email) throw denied();
	return [user.userId, user.email];
}

async function get(c) {
	const owner = identity(c);
	await ensure(c);
	const row = await c.env.db.prepare(`SELECT appearance FROM user
		LEFT JOIN user_appearance USING (user_id) WHERE ${active}`).bind(...owner).first();
	if (!row) throw denied();
	if (row.appearance === null) return null;
	const value = JSON.parse(row.appearance);
	if (!isAppearance(value)) throw new BizError(t('invalidAppearance'), 400);
	return value;
}

async function save(c, value, initial = false) {
	const owner = identity(c);
	if (!isAppearance(value)) throw new BizError(t('invalidAppearance'), 400);
	await ensure(c);
	// 旧设备首次迁移只允许新增，避免覆盖另一台设备刚保存的设置。
	const saved = await c.env.db.prepare(`INSERT INTO user_appearance (user_id, appearance)
		SELECT user_id, ? FROM user WHERE ${active}
		ON CONFLICT(user_id) DO UPDATE SET appearance = excluded.appearance WHERE ? = 0
		RETURNING user_id`).bind(JSON.stringify(value), ...owner, Number(initial)).first();
	if (saved) return value;
	if (initial) return get(c);
	throw denied();
}

export default { ensure, get, save };
