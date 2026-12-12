import apiKeyService from './api-key-service';
import { ensureSettingColumns } from './setting-service';

const ready = new WeakMap();
const schema = [
	`CREATE TABLE IF NOT EXISTS user_passkey (
		passkey_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
		origin TEXT NOT NULL, user_handle TEXT NOT NULL, credential_id TEXT NOT NULL UNIQUE,
		public_key TEXT NOT NULL, counter INTEGER NOT NULL, created_at INTEGER NOT NULL,
		last_used_at INTEGER, last_login_at INTEGER, owner_email TEXT
	)`,
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_owner ON user_passkey(user_id, created_at)',
	`CREATE TABLE IF NOT EXISTS user_passkey_challenge (
		challenge TEXT PRIMARY KEY, user_id INTEGER, binding TEXT NOT NULL, expires_at INTEGER NOT NULL,
		user_handle TEXT, approved_by TEXT
	)`,
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_expiry ON user_passkey_challenge(expires_at)',
	'CREATE INDEX IF NOT EXISTS idx_user_passkey_session ON user_passkey_challenge(user_id) WHERE user_id IS NOT NULL',
	`CREATE TRIGGER IF NOT EXISTS user_passkey_reset AFTER UPDATE OF password, email, is_del, status ON user BEGIN
		DELETE FROM user_passkey_challenge WHERE user_id = OLD.user_id;
	END`,
	`CREATE TRIGGER IF NOT EXISTS user_passkey_delete AFTER DELETE ON user BEGIN
		DELETE FROM user_passkey_challenge WHERE user_id = OLD.user_id;
		DELETE FROM user_passkey WHERE user_id = OLD.user_id;
	END`,
	// 关闭后即使很快重新开启，也不再接受之前发出的登录或绑定请求。
	`CREATE TRIGGER IF NOT EXISTS user_passkey_policy AFTER UPDATE OF passkey_login, passkey_register ON setting
		WHEN NEW.passkey_login <> OLD.passkey_login OR NEW.passkey_register <> OLD.passkey_register BEGIN
		DELETE FROM user_passkey_challenge WHERE (NEW.passkey_login = 1 AND user_id IS NULL)
			OR (NEW.passkey_register = 1 AND user_handle IS NOT NULL);
	END`,
	`CREATE TRIGGER IF NOT EXISTS api_key_passkey_distinct BEFORE INSERT ON api_key_passkey
		WHEN EXISTS (SELECT 1 FROM user_passkey WHERE credential_id = NEW.credential_id)
		BEGIN SELECT RAISE(IGNORE); END`,
];

// 保留旧表和待迁移凭证。只有验证后按原记录原样插入的操作可以移动凭证，
// INSERT 冲突或事务失败时，旧记录仍然有效，API Token 表不参与迁移。
const transition = [
	'DROP TRIGGER IF EXISTS user_passkey_distinct',
	`CREATE TRIGGER IF NOT EXISTS user_passkey_guard BEFORE INSERT ON user_passkey
		WHEN EXISTS (SELECT 1 FROM api_key_passkey a WHERE a.credential_id = NEW.credential_id
			AND (NEW.owner_email IS NULL OR a.user_id <> NEW.user_id OR a.passkey_id <> NEW.passkey_id
				OR a.public_key <> NEW.public_key OR a.origin <> NEW.origin OR a.user_handle <> NEW.user_handle))
		BEGIN SELECT RAISE(IGNORE); END`,
	`CREATE TRIGGER IF NOT EXISTS user_passkey_migrated AFTER INSERT ON user_passkey
		WHEN NEW.owner_email IS NOT NULL BEGIN
		DELETE FROM api_key_passkey WHERE passkey_id = NEW.passkey_id AND user_id = NEW.user_id
			AND credential_id = NEW.credential_id;
	END`,
];

async function install(c) {
	const db = c.env.db;
	await ensureSettingColumns(db);
	await apiKeyService.ensure(c);
	await db.batch(schema.map(sql => db.prepare(sql)));
	const installed = async () => (await db.prepare('PRAGMA table_info(user_passkey)').all())
		.results.some(column => column.name === 'owner_email');
	if (!await installed()) {
		try {
			// 历史个人凭证默认仅可登录，不因账号是站长就获得敏感操作权限。
			await db.prepare('ALTER TABLE user_passkey ADD COLUMN owner_email TEXT').run();
		} catch (error) {
			if (!await installed()) throw error;
		}
	}
	await db.batch(transition.map(sql => db.prepare(sql)));
}

export async function ensure(c) {
	const db = c.env.db;
	if (!ready.has(db)) {
		ready.set(db, install(c).catch(error => {
			ready.delete(db);
			throw error;
		}));
	}
	await ready.get(db);
}
