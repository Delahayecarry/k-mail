import passkeys from './user-passkey-service';
import { invalidPasskey } from '../utils/passkey-utils';

// 只保留旧表结构和历史数据，旧站验证原凭证后可迁移。新请求统一走个人凭证和一次性挑战。
export const passkeySchema = [
	`CREATE TABLE IF NOT EXISTS api_key_passkey (
		passkey_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
		origin TEXT NOT NULL, user_handle TEXT NOT NULL, credential_id TEXT NOT NULL UNIQUE,
		public_key TEXT NOT NULL, counter INTEGER NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER
	)`,
	`CREATE INDEX IF NOT EXISTS idx_api_key_passkey_owner ON api_key_passkey(user_id)`,
	`CREATE TABLE IF NOT EXISTS api_key_challenge (
		challenge TEXT PRIMARY KEY, user_id INTEGER NOT NULL, binding TEXT NOT NULL,
		expires_at INTEGER NOT NULL, user_handle TEXT, approved_by TEXT
	)`,
	`CREATE INDEX IF NOT EXISTS idx_api_key_challenge_expiry ON api_key_challenge(expires_at)`,
	`CREATE TRIGGER IF NOT EXISTS api_key_clear_challenges AFTER UPDATE OF password, status, is_del, email ON user BEGIN
		DELETE FROM api_key_challenge WHERE user_id = OLD.user_id;
	END`,
	`CREATE TRIGGER IF NOT EXISTS api_key_delete_passkeys AFTER DELETE ON user BEGIN
		DELETE FROM api_key_challenge WHERE user_id = OLD.user_id;
		DELETE FROM api_key_passkey WHERE user_id = OLD.user_id;
	END`,
];

async function list(c, userId) {
	return (await passkeys.list(c, userId)).list;
}

async function options(c, userId, input) {
	if (!['create', 'rotate'].includes(input?.action)) throw invalidPasskey();
	return passkeys.options(c, userId, input);
}

export default { list, options };
