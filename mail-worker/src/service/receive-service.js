import { sql } from 'drizzle-orm';
import orm from '../entity/orm';
import email from '../entity/email';
import { att } from '../entity/att';
import { emailConst, isDel } from '../const/entity-const';
import attService from './att-service';

// 对象先上传，邮件、附件引用与子站进度再由同一 D1 batch 提交。
export async function saveReceived(env, params, attachments, source) {
	const db = orm({ env });
	if (attachments.length) {
		const failed = await attService.uploadReceived({ env }, attachments);
		if (failed.size) {
			// 子站仍有原件，可以重拉。直收邮件保留正文，明确告知附件不完整。
			if (source) throw new Error('Attachment storage failed');
			params = { ...params, message: 'attachment_upload_failed' };
			attachments = attachments.filter(item => !failed.has(item.key));
		}
	}
	if (!source && !attachments.length) return db.insert(email).values(params).returning().get();

	const prepare = query => {
		const { sql, params } = query.toSQL();
		return env.db.prepare(sql).bind(...params);
	};
	const values = { ...params };
	if (source) {
		// 旧同步任务失去锁或同一封已提交时，子查询返回 NULL，触发 user_id 非空约束，整批回滚。
		values.userId = sql`(SELECT ${params.userId} FROM sub_worker WHERE id = ${source.id}
			AND instance_id = ${source.instanceId} AND last_sync_at = ${source.owner}
			AND lock_until > ${Date.now()} AND cursor < ${source.cursor} AND status = 1)`;
	}
	const statements = [prepare(db.insert(email).values(values).returning({ emailId: email.emailId, createTime: email.createTime }))];
	// D1 batch 内写入串行且不可交错，刚插入的自增 ID 即 MAX(email_id)。
	for (let i = 0; i < attachments.length; i += 5) {
		statements.push(prepare(db.insert(att).values(attachments.slice(i, i + 5).map(item => ({
			...item,
			userId: params.userId,
			accountId: params.accountId,
			emailId: sql`(SELECT MAX(email_id) FROM email)`
		})))));
	}
	if (source) {
		statements.push(env.db.prepare('UPDATE sub_worker SET cursor = ?, synced_total = synced_total + 1 WHERE id = ?')
			.bind(source.cursor, source.id));
	}
	const [inserted] = await env.db.batch(statements);
	const row = inserted.results[0];
	return { ...params, emailId: row.email_id, createTime: row.create_time, unread: emailConst.unread.UNREAD };
}

// 兼容旧版两阶段写入留下的中断记录。只恢复超时的 SAVING，不触碰用户删除的正常邮件。
export async function recoverReceived(c) {
	await c.env.db.prepare(`UPDATE email SET is_del = ${isDel.NORMAL},
		status = CASE WHEN EXISTS (SELECT 1 FROM account WHERE account.account_id = email.account_id)
			THEN ${emailConst.status.RECEIVE} ELSE ${emailConst.status.NOONE} END
		WHERE status = ${emailConst.status.SAVING} AND type = ${emailConst.type.RECEIVE}
		AND create_time < datetime('now', '-10 minutes')`).run();
}
