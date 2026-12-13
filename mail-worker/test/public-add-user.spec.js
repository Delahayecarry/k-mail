import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dbInit } from '../src/init/init';
import addUser from '../src/service/public-add-user';
import cryptoUtils from '../src/utils/crypto-utils';
import reqUtils from '../src/utils/req-utils';
import { localD1 } from './passkey-fixture';

let db, c;

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	c = {
		env: { db: localD1(db), admin: 'owner@example.com' },
		get: key => key === 'setting' ? { domainList: ['@example.com'] } : undefined,
		req: { header: () => undefined }
	};
	await dbInit.intDB(c);
	db.exec(`UPDATE role SET name = 'member' WHERE is_default = 1;
		INSERT INTO role (name) VALUES ('staff');
		INSERT INTO account (email, user_id) VALUES ('pending@example.com', 0)`);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

it('邮箱、名称、设备信息和 IP 作为原值绑定；每个账号只关联本次新用户', async () => {
	const metadata = { os: "O'S", browser: "Browser's Edition", device: "Ari's Tablet" };
	const ip = "Office's proxy";
	vi.spyOn(reqUtils, 'getUserAgent').mockReturnValue(metadata);
	vi.spyOn(reqUtils, 'getIp').mockReturnValue(ip);
	const prepare = vi.spyOn(c.env.db, 'prepare');
	const email = "O'Connor@example.com";
	const password = crypto.randomUUID();
	await addUser(c, { list: [{ email, password, roleName: 'member' }, { email: 'next@example.com' }] });

	const queries = prepare.mock.calls.map(([sql]) => sql).join('\n');
	for (const value of [email, password, ip, ...Object.values(metadata)]) expect(queries).not.toContain(value);
	const users = db.prepare('SELECT * FROM user ORDER BY user_id').all();
	expect(users).toHaveLength(2);
	expect(users[0]).toMatchObject({ email, ...metadata, type: 1, active_ip: ip, create_ip: ip });
	expect(await cryptoUtils.verifyPassword(password, users[0].salt, users[0].password)).toBe(true);
	expect(users[1].password).toMatch(/^pbkdf2\$/);
	expect(db.prepare('SELECT email, name, user_id FROM account ORDER BY account_id').all()).toEqual([
		{ email: 'pending@example.com', name: '', user_id: 0 },
		{ email, name: "O'Connor", user_id: users[0].user_id },
		{ email: 'next@example.com', name: 'next', user_id: users[1].user_id }
	]);
});

it('账号冲突时整批回滚并返回业务错误', async () => {
	const list = [{ email: 'first@example.com' }, { email: 'PENDING@example.com' }];
	await expect(addUser(c, { list })).rejects.toMatchObject({ name: 'BizError', code: 501 });
	expect(db.prepare('SELECT * FROM user').all()).toHaveLength(0);
	expect(db.prepare('SELECT email FROM account').all()).toEqual([{ email: 'pending@example.com' }]);
});

it('拒绝无效参数、站长地址和非默认角色，验证整批输入后才开始哈希和写入', async () => {
	const hash = vi.spyOn(cryptoUtils, 'hashPassword');
	const email = 'new@example.com';
	for (const params of [null, {}, { list: {} }, { list: [null] }, { list: [{ email: [email] }] },
		{ list: [{ email: 'new@outside.test' }] }, { list: [{ email, password: {} }] },
		{ list: [{ email, password: 'short' }] }]) {
		await expect(addUser(c, params)).rejects.toMatchObject({ name: 'BizError' });
	}
	for (const row of [{ email: 'OWNER@example.com' }, { email, type: 2 }, { email, roleId: 2 },
		{ email, roleName: 'staff' }, { email, roleName: 'unknown' }]) {
		await expect(addUser(c, { list: [{ email: 'first@example.com' }, row] })).rejects.toMatchObject({ code: 403 });
	}
	expect(hash).not.toHaveBeenCalled();
	expect(db.prepare('SELECT * FROM user').all()).toHaveLength(0);
});

it.each(['UPDATE setting SET password_login = 1', 'UPDATE role SET is_default = 0'])(
	'提交前策略变化时不插入或绑定任何账号 (%s)', async change => {
		db.exec("INSERT INTO user(email, password, salt) VALUES ('existing@example.com', 'hash', 'salt')");
		const batch = c.env.db.batch;
		vi.spyOn(c.env.db, 'batch').mockImplementationOnce(statements => {
			db.exec(change);
			return batch(statements);
		});
		const list = [{ email: 'new@example.com' }, { email: 'existing@example.com' }];
		await expect(addUser(c, { list })).rejects.toMatchObject({ code: 403 });
		expect(db.prepare('SELECT email FROM user').all()).toEqual([{ email: 'existing@example.com' }]);
		expect(db.prepare('SELECT email FROM account').all()).toEqual([{ email: 'pending@example.com' }]);
	}
);
