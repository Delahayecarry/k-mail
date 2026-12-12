import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dbInit } from '../src/init/init';
import cryptoUtils from '../src/utils/crypto-utils';
import keys from '../src/service/user-passkey-service';
import { authenticator, localD1, origin, seedLegacyPasskey } from './passkey-fixture';

const password = crypto.randomUUID();
const member = 2;
const emails = ['', 'owner@example.com', 'member@example.com'];
let db, env, c, guest;

function context(userId, session = crypto.randomUUID(), site = origin) {
	const headers = new Headers({ Origin: site, 'CF-Connecting-IP': '192.0.2.1' });
	if (userId) headers.set('Authorization', session);
	return {
		env,
		req: { url: origin + '/api/', header: header => headers.get(header) },
		get: name => name === 'user' && userId ? { userId, email: emails[userId] } : undefined,
	};
}

beforeEach(async () => {
	db = new DatabaseSync(':memory:');
	env = { db: localD1(db), admin: emails[1] };
	c = context(member);
	guest = context(null);
	await dbInit.intDB(c);
	await dbInit.v2_4DB(c);
	db.exec(`ALTER TABLE setting ADD COLUMN github_switch INTEGER DEFAULT 0;
		ALTER TABLE setting ADD COLUMN google_switch INTEGER DEFAULT 1;
		ALTER TABLE setting ADD COLUMN linuxdo_switch INTEGER DEFAULT 0;`);
	const salt = cryptoUtils.generateSalt();
	const hash = await cryptoUtils.genHashPassword(password, salt);
	for (const email of emails.slice(1)) {
		db.prepare('INSERT INTO user (email,password,salt) VALUES (?,?,?)').run(email, hash, salt);
	}
});

afterEach(() => db.close());

async function add(name = 'Phone', ctx = c, auth = { password }, device = authenticator()) {
	const userId = ctx.get('user').userId;
	const options = await keys.registerOptions(ctx, userId, { name, ...auth });
	const proof = device.register(options);
	const result = await keys.register(ctx, userId, { name, proof });
	const { passkeyId } = result.list.find(key => key.name === name);
	return { passkeyId, device, result, options };
}

async function signIn(device, args, ctx = guest) {
	const options = await keys.loginOptions(ctx);
	return (await keys.login(ctx, { proof: device.assert(options, args) })).userId;
}

it('首次绑定需要重新验证身份，返回个人设备摘要和本人启用的第三方渠道', async () => {
	db.exec(`INSERT INTO oauth (user_id,oauth_user_id,platform) VALUES
		(1,'a','linuxdo'),(2,'b','github'),(2,'c','google'),(2,'','linuxdo')`);
	await expect(keys.registerOptions(c, member, { name: 'First', password: 'incorrect' })).rejects.toMatchObject({ code: 403 });
	await expect(keys.registerOptions(c, member, { name: ' ', password })).rejects.toMatchObject({ code: 400 });
	const { device, options, result, passkeyId } = await add();
	expect(options.user.name).toBe(emails[member]);
	expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
	expect(result.providers).toEqual(['github']);
	expect(result.list).toEqual([{ passkeyId, name: 'Phone', origin, createdAt: expect.any(Number), lastUsedAt: null }]);
	expect((await keys.list(context(1), 1)).list).toEqual([]);
	await expect(keys.list(c, 1)).rejects.toMatchObject({ code: 403 });
	const login = await keys.loginOptions(guest);
	expect(login.allowCredentials).toBeUndefined();
	expect(login.userVerification).toBe('required');
	expect(JSON.stringify(login)).not.toContain(emails[member]);
	expect(await keys.login(guest, { userId: 1, proof: device.assert(login) })).toEqual({ userId: member, email: emails[member] });
	expect((await keys.list(c, member)).list[0].lastUsedAt).toBeGreaterThan(0);
});

const preferred = { userVerification: 'preferred' };

it('普通登录允许仅确认在场，凭证绑定、管理和强验证挑战不可降级', async () => {
	const first = await keys.registerOptions(c, member, { name: 'First', password });
	const unverified = authenticator().register(first, 0x41);
	await expect(keys.register(c, member, { name: 'First', proof: unverified, ...preferred })).rejects.toMatchObject({ code: 403 });
	const { device } = await add();
	const attempt = async flags => keys.login(guest, {
		...preferred, proof: device.assert(await keys.loginOptions(guest, preferred), { flags, counter: 1 }),
	});
	for (const flags of [0, 4]) await expect(attempt(flags)).rejects.toMatchObject({ code: 403 });
	expect((await attempt(1)).userId).toBe(member);
	const row = db.prepare('SELECT counter, last_used_at, last_login_at FROM user_passkey').get();
	expect(row).toMatchObject({ counter: 1, last_login_at: null });
	expect(row.last_used_at).toBeGreaterThan(0);
	await expect(attempt(1)).rejects.toMatchObject({ code: 403 });

	const strict = await keys.loginOptions(guest, { userVerification: 'required' });
	const proof = device.assert(strict, { flags: 1, counter: 2 });
	await expect(keys.login(guest, { proof, ...preferred })).rejects.toMatchObject({ code: 403 });
	const manage = await keys.options(c, member, { action: 'password', ...preferred });
	expect(manage.userVerification).toBe('required');
	await expect(keys.verify(c, member, 'password', {
		...preferred, proof: device.assert(manage, { flags: 1, counter: 2 }),
	})).rejects.toMatchObject({ code: 403 });
});

it('站长首轮已完成用户验证可直接登录，补充验证只接受原凭证的单次强验证', async () => {
	const { device } = seedLegacyPasskey(db, 'login');
	const other = seedLegacyPasskey(db, 'login').device;
	const begin = async () => {
		const options = await keys.loginOptions(guest, preferred);
		const input = { ...preferred, proof: device.assert(options, { flags: 1 }) };
		const { retryOptions } = await keys.login(guest, input);
		await expect(keys.login(guest, input)).rejects.toMatchObject({ code: 403 });
		return retryOptions;
	};
	const submit = proof => keys.login(guest, { proof, userVerification: 'required' });
	const retry = await begin();
	await expect(submit(other.assert(retry))).rejects.toMatchObject({ code: 403 });
	await expect(submit(device.assert(retry))).rejects.toMatchObject({ code: 403 });
	await expect(submit(device.assert(await begin(), { flags: 1 }))).rejects.toMatchObject({ code: 403 });
	const wrongHandle = device.assert(await begin());
	wrongHandle.response.response.userHandle = 'wrong';
	await expect(submit(wrongHandle)).rejects.toMatchObject({ code: 403 });
	expect(db.prepare('SELECT last_used_at FROM user_passkey').all().every(row => row.last_used_at == null)).toBe(true);
	const first = await keys.loginOptions(guest, preferred);
	expect(await keys.login(guest, { ...preferred, proof: device.assert(first) })).toEqual({ userId: 1, email: emails[1] });
});

it('升级不自动授权已有登录凭证，首次启用必须同时确认站长密码和目标凭证', async () => {
	const ctx = context(1);
	const original = seedLegacyPasskey(db, 'login');
	const target = { passkeyId: original.passkeyId };
	expect(await signIn(original.device)).toBe(1);
	expect((await keys.list(ctx, 1)).list).toMatchObject([{ ...target, scope: 'login' }]);
	const options = () => keys.options(ctx, 1, { action: 'enable', ...target });
	const proof = async () => original.device.assert(await options());
	await expect(keys.enable(ctx, 1, { ...target, password })).rejects.toMatchObject({ code: 403 });
	await expect(keys.enable(ctx, 1, { ...target, password: 'incorrect', proof: await proof() })).rejects.toMatchObject({ code: 403 });
	await expect(add('Fallback', ctx)).rejects.toMatchObject({ code: 403 });
	const pending = await proof();
	await expect(keys.enable(context(1), 1, { ...target, password, proof: pending })).rejects.toMatchObject({ code: 403 });
	await expect(keys.login(guest, { proof: pending })).rejects.toMatchObject({ code: 403 });
	const result = await keys.enable(ctx, 1, { ...target, password, proof: pending });
	expect(result.list).toMatchObject([{ ...target, scope: 'owner' }]);
	expect(db.prepare('SELECT count(*) AS n FROM user_passkey').get().n).toBe(1);
	expect(await signIn(original.device)).toBe(1);
	const approval = original.device.assert(await keys.options(ctx, 1, { action: 'password' }));
	expect(await keys.verify(ctx, 1, 'password', { proof: approval })).toBe(original.passkeyId);
});

it('已存在签发专用凭证时，须先验证迁移，旧登录凭证仅能由已授权的另一把凭证启用', async () => {
	const ctx = context(1);
	const api = seedLegacyPasskey(db, 'api');
	const old = seedLegacyPasskey(db, 'login');
	const enable = { action: 'enable', passkeyId: old.passkeyId };
	const migrate = { action: 'migrate', passkeyId: api.passkeyId };
	await expect(signIn(api.device)).rejects.toMatchObject({ code: 403 });
	await expect(keys.options(ctx, 1, enable)).rejects.toMatchObject({ code: 428 });
	await expect(keys.enable(ctx, 1, { ...enable, password })).rejects.toMatchObject({ code: 403 });
	const proof = api.device.assert(await keys.options(ctx, 1, migrate));
	await keys.migrate(ctx, 1, { ...migrate, proof });
	const authorize = async device => device.assert(await keys.options(ctx, 1, enable));
	const options = await keys.options(ctx, 1, enable);
	expect(options.allowCredentials.map(row => row.id)).toEqual([api.device.credentialId]);
	await expect(keys.enable(ctx, 1, { ...enable, proof: await authorize(old.device) })).rejects.toMatchObject({ code: 403 });
	const result = await keys.enable(ctx, 1, { ...enable, proof: await authorize(api.device) });
	expect(result.list.map(row => row.scope)).toEqual(['owner', 'owner']);
	expect(await signIn(old.device)).toBe(1);
	expect(await signIn(api.device)).toBe(1);
	const name = 'Backup';
	const authorization = api.device.assert(await keys.options(ctx, 1, { action: 'add', name }));
	const { device, options: added } = await add(name, ctx, { proof: authorization });
	expect(added.excludeCredentials).toHaveLength(2);
	expect(await signIn(device)).toBe(1);
});

it('迁移写入失败保留原凭证，再次验证可重试，两个请求并发只有一个成功', async () => {
	const ctx = context(1);
	const { passkeyId, device } = seedLegacyPasskey(db, 'api');
	const pending = async () => ({
		passkeyId, proof: device.assert(await keys.options(ctx, 1, { action: 'migrate', passkeyId })),
	});
	const input = await pending();
	db.exec(`CREATE TRIGGER fail_migration BEFORE INSERT ON user_passkey
		BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END`);
	await expect(keys.migrate(ctx, 1, input)).rejects.toThrow();
	expect(db.prepare('SELECT passkey_id FROM api_key_passkey').all()).toEqual([{ passkey_id: passkeyId }]);
	expect(db.prepare('SELECT * FROM user_passkey').all()).toEqual([]);
	db.exec('DROP TRIGGER fail_migration');
	const attempts = await Promise.all([pending(), pending()]);
	const results = await Promise.allSettled(attempts.map(request => keys.migrate(ctx, 1, request)));
	expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
	expect(db.prepare('SELECT passkey_id FROM user_passkey').all()).toEqual([{ passkey_id: passkeyId }]);
	expect(db.prepare('SELECT * FROM api_key_passkey').all()).toEqual([]);
});

it('旧凭证尚未迁移时不能重复注册到其他账号，更换站长后也不可沿用旧迁移授权', async () => {
	const ctx = context(1);
	const legacy = seedLegacyPasskey(db, 'api');
	const operation = { action: 'migrate', passkeyId: legacy.passkeyId };
	const proof = legacy.device.assert(await keys.options(ctx, 1, operation));
	await expect(add('Duplicate', c, { password }, legacy.device)).rejects.toMatchObject({ code: 409 });
	env.admin = emails[member];
	await expect(keys.migrate(ctx, 1, { ...operation, proof })).rejects.toMatchObject({ code: 403 });
	expect((await keys.list(c, member)).list).toEqual([]);
	expect((await keys.list(ctx, 1)).list).toEqual([]);
	expect(db.prepare('SELECT passkey_id FROM api_key_passkey').all()).toEqual([{ passkey_id: legacy.passkeyId }]);
});

it('普通用户和站长更换后的旧凭证都不能申请站长操作', async () => {
	const ctx = context(1);
	const { passkeyId, device } = await add('Owner', ctx);
	const other = await add();
	for (const action of ['enable', 'migrate', 'disablePassword', 'deleteAccount']) {
		await expect(keys.options(c, member, { action, passkeyId: other.passkeyId })).rejects.toMatchObject({ code: 403 });
	}
	const pending = device.assert(await keys.options(ctx, 1, { action: 'deleteAccount' }));
	env.admin = emails[member];
	await expect(keys.verify(ctx, 1, 'deleteAccount', { proof: pending })).rejects.toMatchObject({ code: 403 });
	expect((await keys.list(c, member)).list[0].scope).toBe('login');
	expect(await signIn(device)).toBe(1);
	expect((await keys.list(ctx, 1)).list[0].passkeyId).toBe(passkeyId);
});

it('关闭个人登录和注册后，已有站长凭证依旧可确认敏感操作和添加备用凭证', async () => {
	const ctx = context(1);
	const { device } = await add('First', ctx);
	db.exec('UPDATE setting SET passkey_register = 1, passkey_login = 1');
	await expect(signIn(device)).rejects.toMatchObject({ code: 403 });
	await expect(add()).rejects.toMatchObject({ code: 403 });
	const name = 'Backup';
	const proof = device.assert(await keys.options(ctx, 1, { action: 'add', name }));
	expect((await add(name, ctx, { proof })).result.list).toHaveLength(2);
});

it('绑定请求不可跨会话、操作、站点使用，移除和重命名按本人隔离', async () => {
	const options = await keys.registerOptions(c, member, { name: 'New', password });
	const input = { name: 'New', proof: authenticator().register(options) };
	await expect(keys.register(context(member), member, input)).rejects.toMatchObject({ code: 403 });
	await expect(keys.register(c, member, { ...input, name: 'Different' })).rejects.toMatchObject({ code: 403 });
	const alt = 'https://other.example.com';
	env.cors_allowed_origins = alt;
	await expect(keys.register(context(member, c.req.header('Authorization'), alt), member, input)).rejects.toMatchObject({ code: 403 });
	const { list: [row] } = await keys.register(c, member, input);
	const data = { passkeyId: row.passkeyId, name: 'Laptop', password };
	await expect(keys.registerOptions(context(member, undefined, alt), member, { name: 'Other', password }))
		.rejects.toMatchObject({ code: 403 });
	const owner = context(1);
	const { device } = await add('Owner', owner);
	const confirm = await keys.options(owner, 1, { action: 'remove', passkeyId: row.passkeyId });
	await expect(keys.rename(owner, 1, data)).rejects.toMatchObject({ code: 409 });
	await expect(keys.remove(owner, 1, { passkeyId: row.passkeyId, proof: device.assert(confirm) }))
		.rejects.toMatchObject({ code: 409 });
	expect((await keys.rename(c, member, data)).list[0].name).toBe('Laptop');
	expect((await keys.remove(c, member, data)).list).toEqual([]);
});

it('无账号登录严格校验用户标识、用户验证、签名、站点、计数器与挑战有效期', async () => {
	const { device } = await add();
	for (const args of [{ flags: 1 }, { flags: 4 }, { site: 'https://example.org' }, { rpID: 'example.org' }]) {
		await expect(signIn(device, args)).rejects.toMatchObject({ code: 403 });
	}
	for (const handle of [undefined, 'wrong']) {
		const proof = device.assert(await keys.loginOptions(guest));
		proof.response.response.userHandle = handle;
		await expect(keys.login(guest, { proof })).rejects.toMatchObject({ code: 403 });
	}
	const invalid = device.assert(await keys.loginOptions(guest));
	invalid.response.response.signature = device.assert(await keys.loginOptions(guest)).response.response.signature;
	await expect(keys.login(guest, { proof: invalid })).rejects.toMatchObject({ code: 403 });
	const proof = device.assert(await keys.loginOptions(guest));
	db.exec('UPDATE user_passkey_challenge SET expires_at = 0');
	await expect(keys.login(guest, { proof })).rejects.toMatchObject({ code: 403 });
	expect(await signIn(device, { counter: 7 })).toBe(member);
	await expect(signIn(device, { counter: 6 })).rejects.toMatchObject({ code: 403 });
	await expect(keys.loginOptions(context(null, undefined, 'http://mail.example.com'))).rejects.toMatchObject({ code: 403 });
});

it('相同的零计数器签名并发提交只可登录一次，后台验证不能冒充登录', async () => {
	const { device } = await add();
	const proof = device.assert(await keys.loginOptions(guest));
	const submissions = await Promise.allSettled([keys.login(guest, { proof }), keys.login(guest, { proof })]);
	expect(submissions.filter(row => row.status === 'fulfilled')).toHaveLength(1);
	const manage = device.assert(await keys.options(c, member, { action: 'password' }));
	await expect(keys.login(guest, { proof: manage })).rejects.toMatchObject({ code: 403 });
	await expect(keys.verify(c, member, 'password', { proof })).rejects.toMatchObject({ code: 403 });
});

it('登录、绑定和数量上限独立控制，关闭或调整时拒绝在途请求', async () => {
	const first = await add();
	const second = await keys.registerOptions(c, member, { name: 'Second', password });
	const pending = first.device.assert(await keys.loginOptions(guest));
	db.exec('UPDATE setting SET passkey_login = 1, passkey_register = 1');
	await expect(keys.login(guest, { proof: pending })).rejects.toMatchObject({ code: 403 });
	await expect(keys.loginOptions(guest)).rejects.toMatchObject({ code: 403 });
	await expect(keys.registerOptions(c, member, { name: 'Another', password })).rejects.toMatchObject({ code: 403 });
	await expect(keys.register(c, member, { name: 'Second', proof: authenticator().register(second) }))
		.rejects.toMatchObject({ code: 403 });
	db.exec('UPDATE setting SET passkey_register = 0, passkey_login = 0');
	await expect(keys.login(guest, { proof: pending })).rejects.toMatchObject({ code: 403 });
	const third = await keys.registerOptions(c, member, { name: 'Third', password });
	db.exec('UPDATE setting SET passkey_max = 1');
	await expect(keys.register(c, member, { name: 'Third', proof: authenticator().register(third) }))
		.rejects.toMatchObject({ code: 409 });
	await expect(add('Backup')).rejects.toMatchObject({ code: 409 });
	expect((await keys.list(c, member)).list).toHaveLength(1);
});

it('同一用户仅采用一个随机标识，首绑竞争和同时移除最后一把时由 D1 原子阻止', async () => {
	const stale = await keys.registerOptions(c, member, { name: 'Old', password });
	const first = await add();
	await expect(keys.register(c, member, { name: 'Old', proof: authenticator().register(stale) }))
		.rejects.toMatchObject({ code: 409 });
	const name = 'Second';
	const proof = first.device.assert(await keys.options(c, member, { action: 'add', name }));
	const second = await add(name, c, { proof });
	expect(second.options.user.id).toBe(first.options.user.id);
	expect(second.options.excludeCredentials).toHaveLength(1);
	db.exec('UPDATE setting SET password_login = 1');
	const results = await Promise.allSettled([first, second].map(({ passkeyId }) =>
		keys.remove(c, member, { password, passkeyId })));
	expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
	expect((await keys.list(c, member)).list).toHaveLength(1);
});

it('个人验证凭证不能授权自己被移除，站长关闭密码登录后保留已实际登录过的通行密钥', async () => {
	const ctx = context(1);
	const first = await add('First', ctx);
	const backup = first.device.assert(await keys.options(ctx, 1, { action: 'add', name: 'Second' }));
	const second = await add('Second', ctx, { proof: backup });
	const remove = { action: 'remove', passkeyId: first.passkeyId };
	await expect(keys.remove(ctx, 1, { ...remove, password })).rejects.toMatchObject({ code: 403 });
	const challenge = await keys.options(ctx, 1, remove);
	expect(challenge.allowCredentials.map(item => item.id)).toEqual([second.device.assert(challenge).response.id]);
	await expect(keys.remove(ctx, 1, { ...remove, proof: first.device.assert(challenge) })).rejects.toMatchObject({ code: 403 });
	expect(await signIn(first.device)).toBe(1);
	db.exec('UPDATE setting SET password_login = 1');
	const approved = async () => second.device.assert(await keys.options(ctx, 1, remove));
	await expect(keys.remove(ctx, 1, { ...remove, proof: await approved() })).rejects.toMatchObject({ code: 409 });
	expect(await signIn(second.device)).toBe(1);
	expect((await keys.remove(ctx, 1, { ...remove, proof: await approved() })).list).toMatchObject([{ name: 'Second' }]);
});

it('禁用、软删和彻底删除的用户不能登录或管理，密码变更清除待验证请求', async () => {
	const { device } = await add();
	const checkpoint = device.assert(await keys.options(c, member, { action: 'password' }));
	db.exec("UPDATE user SET password = 'changed' WHERE user_id = 2");
	await expect(keys.verify(c, member, 'password', { proof: checkpoint })).rejects.toMatchObject({ code: 403 });
	for (const change of ['status=1', 'status=0,is_del=1']) {
		db.exec('UPDATE user SET ' + change + ' WHERE user_id = 2');
		await expect(signIn(device)).rejects.toMatchObject({ code: 403 });
		await expect(keys.list(c, member)).rejects.toMatchObject({ code: 403 });
	}
	db.exec('DELETE FROM user WHERE user_id = 2');
	expect(db.prepare('SELECT * FROM user_passkey').all()).toEqual([]);
});

it('匿名挑战按 IP 限速，来自未允许的前端不会获准登录', async () => {
	await expect(keys.loginOptions(context(null, undefined, 'https://other.example.org'))).rejects.toMatchObject({ code: 403 });
	for (let i = 0; i < 60; i++) await keys.loginOptions(guest);
	await expect(keys.loginOptions(guest)).rejects.toMatchObject({ code: 429 });
});
