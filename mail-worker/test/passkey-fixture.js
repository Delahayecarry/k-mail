import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';

// 仅用于内存数据库测试：本次测试独立生成 P-256 凭证，服务端走真实的 WebAuthn 解析与验签。
export const origin = 'https://mail.example.com';
const hash = bytes => createHash('sha256').update(bytes).digest();
const b64 = bytes => Buffer.from(bytes).toString('base64url');
const data = (type, challenge, site) => Buffer.from(JSON.stringify({ type, challenge, origin: site, crossOrigin: false }));

function authData(rpID, flags, counter) {
	const count = Buffer.alloc(4);
	count.writeUInt32BE(counter);
	return Buffer.concat([hash(rpID), Buffer.from([flags]), count]);
}

export function authenticator() {
	const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const { x, y } = publicKey.export({ format: 'jwk' });
	const publicBytes = isoCBOR.encode(new Map([
		[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')],
	]));
	const id = randomBytes(32);
	const credential = { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {} };
	let userHandle;
	return {
		register(options, flags = 0x45) {
			userHandle = options.user.id;
			const bytes = Buffer.concat([
				authData(options.rp.id, flags, 0), Buffer.alloc(16), Buffer.from([0, id.length]), id, publicBytes,
			]);
			const attestationObject = isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', bytes]]));
			return {
				challenge: options.challenge,
				response: { ...credential, response: {
					clientDataJSON: b64(data('webauthn.create', options.challenge, origin)),
					attestationObject: b64(attestationObject),
				} },
			};
		},
		assert(options, { site = origin, rpID = options.rpId, flags = 5, counter = 0 } = {}) {
			const client = data('webauthn.get', options.challenge, site);
			const bytes = authData(rpID, flags, counter);
			const signature = sign('sha256', Buffer.concat([bytes, hash(client)]), privateKey);
			return {
				challenge: options.challenge,
				response: { ...credential, response: {
					clientDataJSON: b64(client), authenticatorData: b64(bytes), signature: b64(signature), userHandle,
				} },
			};
		},
	};
}

export function localD1(db) {
	const prepare = (sql, args = []) => ({
		bind: (...values) => prepare(sql, values),
		first: async () => db.prepare(sql).get(...args) ?? null,
		all: async () => ({ results: db.prepare(sql).all(...args) }),
		run: async () => ({ meta: db.prepare(sql).run(...args) }),
		raw: async () => {
			const stmt = db.prepare(sql);
			stmt.setReturnArrays(true);
			return stmt.all(...args);
		},
	});
	return { prepare, batch: statements => Promise.all(statements.map(s => s.all())) };
}
