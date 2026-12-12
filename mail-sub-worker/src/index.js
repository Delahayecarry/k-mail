/*
 * K-Mail 收信子服务器：只负责收信并暂存，没有用户系统和页面。
 * 主站凭 api_token 和队列实例 ID 增量拉取（/api/pull），导入后确认（/api/v2/ack）。
 * 配了 main_url 时，收到新邮件会通知主站马上来拉。
 */

const VERSION = '1.2.0';
const SERVICE = 'k-mail-sub';
const MIN_TOKEN_LENGTH = 32;
// D1 单行最大约 2MB：原始邮件转成 base64 后按这个长度切块存，多大的邮件都能完整保留（含附件）
const PART_CHARS = 1_500_000;
// 一次拉取返回的邮件总大小上限（base64 字符数）；单封超过上限时也会单独返回
const MAX_PULL_CHARS = 8_000_000;
const DEFAULT_RETENTION_DAYS = 7;

const schemaReady = new WeakMap();

function ensureSchema(env) {
	const db = env.db;
	if (!schemaReady.has(db)) {
		const pending = db.batch([
			db.prepare(`CREATE TABLE IF NOT EXISTS sub_mail (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				recipient TEXT NOT NULL,
				sender TEXT NOT NULL DEFAULT '',
				size INTEGER NOT NULL DEFAULT 0,
				parts INTEGER NOT NULL DEFAULT 0,
				created_at INTEGER NOT NULL
			)`),
			db.prepare('CREATE INDEX IF NOT EXISTS idx_sub_mail_created ON sub_mail(created_at)'),
			db.prepare(`CREATE TABLE IF NOT EXISTS sub_mail_part (
				mail_id INTEGER NOT NULL,
				seq INTEGER NOT NULL,
				data TEXT NOT NULL,
				PRIMARY KEY (mail_id, seq)
			)`),
			db.prepare(`CREATE TABLE IF NOT EXISTS sub_meta (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				instance_id TEXT NOT NULL,
				served_through INTEGER NOT NULL DEFAULT 0 CHECK (served_through >= 0)
			)`),
			db.prepare('INSERT OR IGNORE INTO sub_meta (id, instance_id) VALUES (1, ?)').bind(crypto.randomUUID())
		]).catch(error => {
			schemaReady.delete(db);
			throw error;
		});
		schemaReady.set(db, pending);
	}
	return schemaReady.get(db);
}

// 确认删除、隔离和定时清理都可能清空正数队列，自增序号仍是有效的进度上界。
const HIGH_WATER = `COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'sub_mail'), 0)`;
// 逻辑备份可能保留 sub_meta 却没有恢复 sqlite_sequence。新信与重试都不能复用已交给主站的序号。
// 正常时交给 AUTOINCREMENT 分配，序列落后时在同一条 INSERT 中抬高起点。
const NEXT_ID = `(SELECT CASE WHEN served_through > ${HIGH_WATER} THEN served_through + 1 END FROM sub_meta WHERE id = 1)`;
const QUEUE_FIELDS = `instance_id AS instanceId, served_through AS servedThrough, ${HIGH_WATER} AS highWater,
	COALESCE((SELECT MIN(id) FROM sub_mail WHERE id > 0), 0) AS firstId`;
const QUEUE_STATE = `SELECT ${QUEUE_FIELDS} FROM sub_meta WHERE id = 1`;
const instanceChanged = () => json({ ok: false, code: 'instance_changed', error: 'Queue instance changed' }, 409);
const cursorRollback = () => json({ ok: false, code: 'cursor_rollback', error: 'Queue cursor is out of range' }, 409);

// 检查和写入之间可能出现恢复备份或更换库。写操作在事务内再次约束实例和进度。
// ?1 是 instanceId，?2 是拉取/重试游标，或已拉取的确认/隔离目标。
const CAN_RESUME = `instance_id = ?1 AND ${HIGH_WATER} >= ?2 AND
	(served_through >= ?2 OR NOT EXISTS (SELECT 1 FROM sub_mail WHERE id BETWEEN 1 AND ?2))`;
const WAS_SERVED = `EXISTS (SELECT 1 FROM sub_meta WHERE instance_id = ?1
	AND served_through >= ?2 AND ${HIGH_WATER} >= ?2)`;

function checkQueue(state, instanceId, cursor, requireServed = false) {
	if (!instanceId || state?.instanceId !== instanceId) return instanceChanged();
	if (!Number.isSafeInteger(cursor) || cursor < (requireServed ? 1 : 0)) {
		return json({ ok: false, error: 'Invalid queue position' }, 400);
	}
	// ACK 失败时旧信可能尚在队列，但主站进度不应超过子站曾交出的最后一封。
	const wouldSkip = state.firstId > 0 && state.firstId <= cursor;
	if (cursor > state.highWater || (cursor > state.servedThrough && (requireServed || wouldSkip))) {
		return cursorRollback();
	}
}

/** domain 变量：JSON 数组（["a.com"]）或逗号分隔（a.com,b.com）都可以 */
function parseDomains(raw) {
	let list = raw;
	if (typeof raw === 'string') {
		try {
			list = JSON.parse(raw);
		} catch {
			list = raw.split(',');
		}
	}
	if (typeof list === 'string') list = [list];
	if (!Array.isArray(list)) return [];
	return [...new Set(list.map(item => String(item).trim().replace(/^@/, '').toLowerCase()).filter(Boolean))];
}

function json(data, status = 200) {
	return new Response(JSON.stringify({ service: SERVICE, ...data }), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

function safeEqual(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

function tokenReady(env) {
	return typeof env.api_token === 'string' && env.api_token.length >= MIN_TOKEN_LENGTH;
}

function authorized(request, env) {
	const header = request.headers.get('authorization') || '';
	const token = header.replace(/^Bearer\s+/i, '').trim() || request.headers.get('x-api-token') || '';
	return safeEqual(token, env.api_token);
}

function toBase64(bytes) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

async function handleEmail(message, env, ctx) {
	await ensureSchema(env);
	const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
	const recipient = String(message.to || '').toLowerCase();
	const sender = String(message.from || '');

	// base64 后切块：D1 单行最大约 2MB。batch 在一个事务里执行，主站不会拉到写了一半的邮件
	const base64 = toBase64(raw);
	const parts = [];
	for (let i = 0; i < base64.length; i += PART_CHARS) parts.push(base64.slice(i, i + PART_CHARS));
	await env.db.batch([
		env.db.prepare(`INSERT INTO sub_mail (id, recipient, sender, size, parts, created_at) VALUES (${NEXT_ID}, ?, ?, ?, ?, ?)`)
			.bind(recipient, sender, raw.byteLength, parts.length, Date.now()),
		...parts.map((data, seq) => env.db
			.prepare('INSERT INTO sub_mail_part (mail_id, seq, data) VALUES ((SELECT MAX(id) FROM sub_mail), ?, ?)')
			.bind(seq, data))
	]);

	if (env.main_url && tokenReady(env)) {
		const url = String(env.main_url).trim().replace(/\/+$/, '') + '/api/subWorker/notify';
		ctx.waitUntil(
			fetch(url, {
				method: 'POST',
				headers: { authorization: `Bearer ${env.api_token}` },
				signal: AbortSignal.timeout(10_000)
			})
				.then(res => {
					if (!res.ok) console.warn(`notify main failed: HTTP ${res.status}`);
				})
				.catch(e => console.warn('notify main failed:', e.message))
		);
	}
}

async function info(env) {
	await ensureSchema(env);
	const row = await env.db.prepare(`SELECT ${QUEUE_FIELDS}, pending, oldest FROM sub_meta
		CROSS JOIN (SELECT COUNT(*) AS pending, MIN(created_at) AS oldest FROM sub_mail WHERE id > 0)`).first();
	if (!row) return instanceChanged();
	return json({
		ok: true,
		name: env.name || 'K-Mail Sub',
		version: VERSION,
		domains: parseDomains(env.domain),
		...row,
		oldest: row.oldest || 0
	});
}

async function pull(env, url) {
	const instanceId = url.searchParams.get('instanceId');
	if (!instanceId) return instanceChanged();
	await ensureSchema(env);
	const after = Number(url.searchParams.get('after'));
	let state = await env.db.prepare(QUEUE_STATE).first();
	const conflict = checkQueue(state, instanceId, after);
	if (conflict) return conflict;
	const limit = Math.min(Math.max(Math.trunc(Number(url.searchParams.get('limit'))) || 20, 1), 50);

	const { results = [] } = await env.db.prepare(
		'SELECT id, recipient, sender, size, parts, created_at FROM sub_mail WHERE id > ? ORDER BY id LIMIT ?'
	).bind(after, limit + 1).all();

	const selected = [];
	let chars = 0;
	for (const row of results.slice(0, limit)) {
		// 按大小估算，超过上限就留到下一次；但至少返回一封
		const estimate = Math.ceil(row.size / 3) * 4;
		if (selected.length && chars + estimate > MAX_PULL_CHARS) break;
		chars += estimate;
		selected.push(row);
	}

	const byId = new Map(selected.map(row => [row.id, []]));
	if (selected.length) {
		const placeholders = selected.map(() => '?').join(',');
		const { results: parts } = await env.db.prepare(
			`SELECT mail_id, seq, data FROM sub_mail_part WHERE mail_id IN (${placeholders}) ORDER BY mail_id, seq`
		).bind(...byId.keys()).all();
		for (const part of parts) byId.get(part.mail_id)[part.seq] = part.data;
	}
	const items = selected.map(row => {
		const parts = byId.get(row.id);
		const raw = parts.join('');
		const complete = parts.length === row.parts && raw.length === Math.ceil(row.size / 3) * 4;
		if (!complete && !url.searchParams.has('isolate')) throw new Error(`Incomplete mail #${row.id}`);
		return { id: row.id, to: row.recipient, from: row.sender, size: row.size, createdAt: row.created_at,
			raw: complete ? raw : null, incomplete: !complete };
	});
	const countRow = await env.db.prepare(`SELECT
		(SELECT COUNT(*) FROM sub_mail WHERE id > ?) AS n,
		(SELECT COUNT(*) FROM sub_mail WHERE id < 0) AS isolated`).bind(after).first();
	if (items.length) {
		// 只登记实际交出的最后一封，不能把预读的下一页或被大小上限截掉的邮件算进去。
		state = await env.db.prepare(`UPDATE sub_meta SET served_through = MAX(served_through, ?3)
			WHERE ${CAN_RESUME} AND ${HIGH_WATER} >= ?3 RETURNING ${QUEUE_FIELDS}`)
			.bind(instanceId, after, items.at(-1).id).first();
		if (!state) {
			const current = await env.db.prepare(QUEUE_STATE).first();
			return current?.instanceId === instanceId ? cursorRollback() : instanceChanged();
		}
	}
	return json({
		ok: true,
		version: VERSION,
		...state,
		isolated: countRow.isolated,
		domains: parseDomains(env.domain),
		items,
		more: results.length > items.length,
		pending: Number(countRow?.n) || 0
	});
}

// 正数是正常递增游标，负数是隔离区。只移动主键和分片键，原件不离开子站。
// 重新投递必须获得新的自增 ID，避免主站已提交的游标跳过它。
async function isolate(db, instanceId, id) {
	const [meta, , , saved] = await db.batch([
		db.prepare(QUEUE_STATE),
		db.prepare(`UPDATE sub_mail SET id = -id WHERE id = ?2 AND ${WAS_SERVED}`).bind(instanceId, id),
		db.prepare(`UPDATE sub_mail_part SET mail_id = -mail_id WHERE mail_id = ?2 AND ${WAS_SERVED}`).bind(instanceId, id),
		db.prepare('SELECT id FROM sub_mail WHERE id = ?').bind(-id)
	]);
	const conflict = checkQueue(meta.results[0], instanceId, id, true);
	if (conflict) return conflict;
	return saved.results.length ? json({ ok: true }) : json({ ok: false, error: 'Missing original' }, 404);
}

async function retry(db, instanceId, cursor) {
	const conflict = checkQueue(await db.prepare(QUEUE_STATE).first(), instanceId, cursor);
	if (conflict) return conflict;
	const { results } = await db.prepare('SELECT id FROM sub_mail WHERE id < 0 ORDER BY id DESC LIMIT 10').all();
	if (!results.length) return json({ ok: true, retried: 0 });

	const guard = `EXISTS (SELECT 1 FROM sub_meta WHERE ${CAN_RESUME})`;
	const [meta, ...changes] = await db.batch([
		db.prepare(QUEUE_STATE),
		...results.flatMap(({ id }) => [
			db.prepare(`INSERT INTO sub_mail (id, recipient, sender, size, parts, created_at)
				SELECT ${NEXT_ID}, recipient, sender, size, parts, ?4 FROM sub_mail WHERE id = ?3 AND ${guard}`)
				.bind(instanceId, cursor, id, Date.now()),
			db.prepare(`UPDATE sub_mail_part SET mail_id = (SELECT MAX(id) FROM sub_mail)
				WHERE mail_id = ?3 AND EXISTS (SELECT 1 FROM sub_mail WHERE id = ?3) AND ${guard}`)
				.bind(instanceId, cursor, id),
			db.prepare(`DELETE FROM sub_mail WHERE id = ?3 AND ${guard}`).bind(instanceId, cursor, id)
		])
	]);
	const retried = changes.filter((row, i) => i % 3 === 0 && row.meta.changes).length;
	return checkQueue(meta.results[0], instanceId, cursor) || json({ ok: true, retried });
}

async function ack(db, instanceId, upTo) {
	const [meta, , res] = await db.batch([
		db.prepare(QUEUE_STATE),
		db.prepare(`DELETE FROM sub_mail_part WHERE mail_id BETWEEN 1 AND ?2 AND ${WAS_SERVED}`).bind(instanceId, upTo),
		db.prepare(`DELETE FROM sub_mail WHERE id BETWEEN 1 AND ?2 AND ${WAS_SERVED}`).bind(instanceId, upTo)
	]);
	return checkQueue(meta.results[0], instanceId, upTo, true) || json({ ok: true, deleted: res.meta?.changes || 0 });
}

async function writeQueue(env, request, action) {
	const body = await request.json().catch(() => null);
	if (typeof body?.instanceId !== 'string' || !body.instanceId) return instanceChanged();
	await ensureSchema(env);
	const { db } = env;
	const { instanceId } = body;
	if (action === 'retry') return retry(db, instanceId, body.cursor);
	const target = action === 'ack' ? body.upTo : body.id;
	if (!Number.isSafeInteger(target) || target <= 0) {
		return checkQueue(await db.prepare(QUEUE_STATE).first(), instanceId, target, true);
	}
	return action === 'ack' ? ack(db, instanceId, target) : isolate(db, instanceId, target);
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		if (url.pathname === '/' || url.pathname === '/health') {
			return json({ ok: true, version: VERSION });
		}

		if (!url.pathname.startsWith('/api/')) {
			return json({ ok: false, error: 'Not found' }, 404);
		}

		if (!tokenReady(env)) {
			return json({ ok: false, error: `api_token is not configured (at least ${MIN_TOKEN_LENGTH} characters)` }, 503);
		}

		if (!authorized(request, env)) {
			return json({ ok: false, error: 'Invalid API token' }, 401);
		}

		try {
			if (url.pathname === '/api/info' && request.method === 'GET') return await info(env);
			if (url.pathname === '/api/pull' && request.method === 'GET') return await pull(env, url);
			// 新主站只调用 v2，误连旧子站时不会触发未校验实例身份的旧版写接口。
			const write = /^\/api\/(?:v2\/)?(ack|isolate|retry)$/.exec(url.pathname);
			if (write && request.method === 'POST') return await writeQueue(env, request, write[1]);
			return json({ ok: false, error: 'Not found' }, 404);
		} catch (e) {
			console.error(e);
			return json({ ok: false, error: e.message || 'Internal error' }, 500);
		}
	},

	async email(message, env, ctx) {
		try {
			await handleEmail(message, env, ctx);
		} catch (e) {
			console.error('sub worker receive failed:', e);
			// 抛出后发件方会收到退信，比静默丢信好
			throw e;
		}
	},

	// 主站长时间没来拉取的邮件，超过保留天数后删除，避免占满 D1
	async scheduled(event, env) {
		await ensureSchema(env);
		const days = Number(env.retention_days ?? DEFAULT_RETENTION_DAYS);
		if (!(days > 0)) return;
		const before = Date.now() - days * 86_400_000;
		await env.db.batch([
			env.db.prepare('DELETE FROM sub_mail_part WHERE mail_id IN (SELECT id FROM sub_mail WHERE id > 0 AND created_at < ?)').bind(before),
			env.db.prepare('DELETE FROM sub_mail WHERE id > 0 AND created_at < ?').bind(before)
		]);
	}
};
