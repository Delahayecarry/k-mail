import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import worker from '../../mail-sub-worker/src/index';

// 真正执行子站的 SQL。同一 SQLite 库可以有不同的绑定对象，模拟 Worker 冷启动。
function d1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		first: async () => db.prepare(sql).get(...args) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		execute: () => ({
			results: db.prepare(sql).all(...args),
			meta: { changes: db.prepare('SELECT changes() AS n').get().n }
		})
	});
	return {
		prepare,
		async batch(statements) {
			db.exec('BEGIN');
			try {
				const result = statements.map(stmt => stmt.execute());
				db.exec('COMMIT');
				return result;
			} catch (error) {
				db.exec('ROLLBACK');
				throw error;
			}
		}
	};
}

let db, env;
beforeEach(() => {
	db = new DatabaseSync(':memory:');
	env = { db: d1(db), api_token: 't'.repeat(32), domain: 'example.test' };
});
afterEach(() => db.close());

async function request(path, data = {}, status = 200, binding = env) {
	const read = path === 'info' || path === 'pull';
	const url = new URL('https://child.test/api/' + path);
	if (read) url.search = new URLSearchParams(data);
	const response = await worker.fetch(new Request(url, {
		method: read ? 'GET' : 'POST',
		headers: { authorization: 'Bearer ' + binding.api_token },
		body: read ? undefined : JSON.stringify(data)
	}), binding);
	const result = await response.json();
	expect(response.status, JSON.stringify(result)).toBe(status);
	expect(result.ok).toBe(status === 200);
	return result;
}

async function receive(count) {
	for (let i = 1; i <= count; i++) {
		await worker.email({ raw: `Subject: #${i}\r\n\r\nMail ${i}`, to: 'box@example.test' }, env, {});
	}
}

it('空库生成持久实例，冷启动共用身份，换库及同一绑定恢复时重新读取', async () => {
	const [first, cold] = await Promise.all([request('info'), request('info', {}, 200, { ...env, db: d1(db) })]);
	expect(first).toMatchObject({
		version: '1.2.0', instanceId: expect.stringMatching(/^[a-f0-9-]{36}$/),
		highWater: 0, servedThrough: 0, firstId: 0, pending: 0
	});
	expect(cold.instanceId).toBe(first.instanceId);
	const empty = await request('pull', { instanceId: first.instanceId });
	expect(empty).toMatchObject({ items: [], instanceId: first.instanceId, highWater: 0, servedThrough: 0, firstId: 0 });
	const other = new DatabaseSync(':memory:');
	try {
		const replacement = await request('info', {}, 200, { ...env, db: d1(other) });
		expect(replacement.instanceId).not.toBe(first.instanceId);
		db.prepare('UPDATE sub_meta SET instance_id = ?').run(replacement.instanceId);
		expect((await request('info')).instanceId).toBe(replacement.instanceId);
		expect((await request('pull', { instanceId: first.instanceId }, 409)).code).toBe('instance_changed');
	} finally {
		other.close();
	}
});

it('仅允许确认或隔离已返回的邮件，未收到 ACK 可续拉，删空后仍保留自增进度', async () => {
	await receive(3);
	const { instanceId } = await request('info');
	const page = await request('pull', { instanceId, after: 0, limit: 1 });
	expect(page).toMatchObject({ instanceId, highWater: 3, firstId: 1, servedThrough: 1, more: true });
	expect((await request('v2/ack', { instanceId, upTo: 2 }, 409)).code).toBe('cursor_rollback');
	expect((await request('v2/isolate', { instanceId, id: 2 }, 409)).code).toBe('cursor_rollback');
	const next = await request('pull', { instanceId, after: 1 });
	expect(next.items.map(item => item.id)).toEqual([2, 3]);
	expect((await request('pull', { instanceId, limit: 1 })).servedThrough).toBe(3);
	expect((await request('v2/ack', { instanceId, upTo: 3 })).deleted).toBe(3);
	expect(await request('pull', { instanceId, after: 3 })).toMatchObject({
		highWater: 3, servedThrough: 3, firstId: 0, items: []
	});
	expect((await request('ack', { instanceId, upTo: 3 })).deleted).toBe(0);
});

it('已有邮件表升级后，首封未处理邮件在旧游标之后时可正常续拉', async () => {
	await receive(2);
	db.exec('DELETE FROM sub_mail_part WHERE mail_id = 1; DELETE FROM sub_mail WHERE id = 1; DROP TABLE sub_meta;');
	env.db = d1(db);
	const info = await request('info');
	expect(info).toMatchObject({ firstId: 2, highWater: 2, servedThrough: 0 });
	const page = await request('pull', { instanceId: info.instanceId, after: 1 });
	expect(page).toMatchObject({ servedThrough: 2, items: [{ id: 2, incomplete: false }] });
});

it('缺失或错误的实例身份不能拉取、确认、隔离或重试，旧路径也必须检查', async () => {
	await receive(2);
	const { instanceId } = await request('info');
	const { items } = await request('pull', { instanceId });
	await request('v2/isolate', { instanceId, id: 1 });
	await receive(1);
	for (const auth of [{}, { instanceId: crypto.randomUUID() }]) {
		expect((await request('pull', auth, 409)).code).toBe('instance_changed');
		for (const prefix of ['', 'v2/']) {
			for (const [path, data] of [['ack', { upTo: 2 }], ['isolate', { id: 2 }], ['retry', { cursor: 2 }]]) {
				expect((await request(prefix + path, { ...auth, ...data }, 409)).code).toBe('instance_changed');
			}
		}
	}
	expect(await request('info')).toMatchObject({ highWater: 3, servedThrough: 2, pending: 2 });
	expect(await request('pull', { instanceId, limit: 1 })).toMatchObject({
		highWater: 3, servedThrough: 2, isolated: 1, items: [items[1]]
	});
	await request('v2/retry', { instanceId }, 400);
	expect((await request('v2/retry', { instanceId, cursor: 2 })).retried).toBe(1);
	expect((await request('retry', { instanceId, cursor: 2 })).retried).toBe(0);
	expect(await request('pull', { instanceId, after: 2 })).toMatchObject({
		isolated: 0, items: [{ id: 3 }, { id: 4, raw: items[0].raw }]
	});
});

it('同一实例恢复旧备份后，进度超过序号或越过未拉取的积压邮件时均暂停', async () => {
	await receive(2);
	const { instanceId } = await request('info');
	await request('pull', { instanceId, limit: 1 });
	await request('isolate', { instanceId, id: 1 });
	const checkRollback = async () => {
		for (const [path, params] of [
			['pull', { after: 3 }], ['v2/retry', { cursor: 3 }],
			['v2/ack', { upTo: 3 }], ['v2/isolate', { id: 3 }]
		]) {
			expect((await request(path, { instanceId, ...params }, 409)).code).toBe('cursor_rollback');
		}
	};
	await checkRollback();
	await receive(2);
	await checkRollback();
	expect(await request('info')).toMatchObject({ firstId: 2, highWater: 4, pending: 3, servedThrough: 1 });
	const recovered = await request('pull', { instanceId, after: 1 });
	expect(recovered.items.map(item => item.id)).toEqual([2, 3, 4]);
	expect(recovered.isolated).toBe(1);
});

it('逻辑备份未保留 sqlite_sequence 时，新信和隔离重试都不复用已交出的序号', async () => {
	await receive(3);
	const { instanceId } = await request('info');
	await request('pull', { instanceId });
	await request('v2/isolate', { instanceId, id: 1 });
	await request('v2/ack', { instanceId, upTo: 3 });
	db.exec("DELETE FROM sqlite_sequence WHERE name='sub_mail'");
	await receive(4);
	const page = await request('pull', { instanceId, after: 3 });
	expect(page.items.map(item => item.id)).toEqual([4, 5, 6, 7]);
	await request('v2/ack', { instanceId, upTo: 7 });
	db.exec("DELETE FROM sqlite_sequence WHERE name='sub_mail'");
	await request('v2/retry', { instanceId, cursor: 0 });
	expect((await request('pull', { instanceId, after: 7 })).items.map(item => item.id)).toEqual([8]);
});
