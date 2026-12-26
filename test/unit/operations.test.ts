import { test } from 'node:test';
import assert from 'node:assert/strict';

import { hexToBytes, normalizeBytesDeep } from '../../dist/nodes/shared/params.js';
import { PushCodes } from '../../dist/nodes/shared/codes.js';
import {
	computeGroupTextPacketHash,
	PAYLOAD_TYPE_GRP_TXT,
} from '../../dist/nodes/shared/channelHash.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { startMessageStream } from '../../dist/nodes/MeshCoreTrigger/messageStream.js';
import { startSubscriptions } from '../../dist/nodes/MeshCoreTrigger/events.js';

function tick(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Minimal stand-in for SharedConnection: run() invokes the fn against a mock mesh. */
class FakeConn {
	private readonly subs = new Map<number, Set<(p: unknown) => void>>();
	private readonly mesh: Record<string, unknown>;

	constructor(mesh: Record<string, unknown>) {
		this.mesh = mesh;
	}

	async run<T>(fn: (c: unknown) => Promise<T>): Promise<T> {
		return fn(this.mesh);
	}

	subscribe(code: number, handler: (p: unknown) => void): () => void {
		let set = this.subs.get(code);
		if (!set) {
			set = new Set();
			this.subs.set(code, set);
		}
		set.add(handler);
		return () => set!.delete(handler);
	}

	fire(code: number, payload: unknown): void {
		for (const handler of [...(this.subs.get(code) ?? [])]) {
			handler(payload);
		}
	}

	subscriberCount(code: number): number {
		return this.subs.get(code)?.size ?? 0;
	}

	private readonly messageConsumers = new Set<(m: unknown) => void>();

	async flushMessages(): Promise<void> {}

	subscribeMessages(handler: (m: unknown) => void): () => void {
		this.messageConsumers.add(handler);
		return () => this.messageConsumers.delete(handler);
	}

	deliverMessage(message: unknown): void {
		for (const handler of [...this.messageConsumers]) {
			handler(message);
		}
	}

	messageConsumerCount(): number {
		return this.messageConsumers.size;
	}

	expectPush<T = unknown>(code: number): {
		match: (predicate: (p: T) => boolean, timeoutMs: number) => Promise<T | null>;
		cancel: () => void;
	} {
		const buffer: T[] = [];
		let predicate: ((p: T) => boolean) | null = null;
		let onMatch: ((p: T) => void) | null = null;
		const unsub = this.subscribe(code, (p) => {
			const v = p as T;
			if (predicate && onMatch) {
				if (predicate(v)) onMatch(v);
			} else {
				buffer.push(v);
			}
		});
		return {
			match: (pred, ms) =>
				new Promise<T | null>((resolve) => {
					let done = false;
					let t: ReturnType<typeof setTimeout>;
					const finish = (v: T | null) => {
						if (done) return;
						done = true;
						clearTimeout(t);
						unsub();
						resolve(v);
					};
					t = setTimeout(() => finish(null), ms);
					const b = buffer.find(pred);
					if (b !== undefined) return finish(b);
					predicate = pred;
					onMatch = (v) => finish(v);
				}),
			cancel: unsub,
		};
	}
}

/**
 * Mesh stub with EventEmitter semantics on numeric codes. Reliable-send tests need this
 * because operations.ts now drives the low-level `sendCommandSendTxtMsg` directly and
 * listens for ResponseCodes.Sent / .Err via `mesh.once(code, handler)` — same pattern
 * meshcore.js itself uses internally.
 */
function makeEmitterMesh(): any {
	const listeners = new Map<number, Set<(p: any) => void>>();
	const m: any = {
		on(code: number, h: any) {
			let s = listeners.get(code);
			if (!s) {
				s = new Set();
				listeners.set(code, s);
			}
			s.add(h);
		},
		once(code: number, h: any) {
			const wrap = (p: any) => {
				listeners.get(code)?.delete(wrap);
				h(p);
			};
			let s = listeners.get(code);
			if (!s) {
				s = new Set();
				listeners.set(code, s);
			}
			s.add(wrap);
		},
		off(code: number, h: any) {
			listeners.get(code)?.delete(h);
		},
		emit(code: number, p: any) {
			for (const h of [...(listeners.get(code) ?? [])]) h(p);
		},
	};
	return m;
}

function fakeCtx(params: Record<string, unknown>): any {
	return {
		getNodeParameter: (name: string, _i?: number, def?: unknown) => params[name] ?? def,
		// NodeOperationError needs a node-like object; the minimum n8n requires for the constructor.
		getNode: () => ({
			id: 'test-node',
			name: 'TestNode',
			type: 'meshCore',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
	};
}

test('hexToBytes parses valid hex and rejects invalid', () => {
	assert.deepEqual([...hexToBytes('a1b2c3')], [0xa1, 0xb2, 0xc3]);
	assert.deepEqual([...hexToBytes('0xA1B2')], [0xa1, 0xb2]);
	assert.throws(() => hexToBytes('xyz'), /Invalid hex/);
	assert.throws(() => hexToBytes('abc'), /Invalid hex/); // odd length
});

test('normalizeBytesDeep converts byte fields to hex, leaves the rest', () => {
	const out = normalizeBytesDeep({
		publicKey: Uint8Array.from([0xa1, 0xb2]),
		nested: { secret: Uint8Array.from([0x00, 0xff]) },
		list: [{ k: Uint8Array.from([0x01]) }],
		serialized: { type: 'Buffer', data: [0xde, 0xad] },
		count: 5,
		text: 'hi',
	}) as any;
	assert.equal(out.publicKey, 'a1b2');
	assert.equal(out.nested.secret, '00ff');
	assert.equal(out.list[0].k, '01');
	assert.equal(out.serialized, 'dead');
	assert.equal(out.count, 5);
	assert.equal(out.text, 'hi');
});

test('action output normalizes byte fields to hex (getContacts publicKey)', async () => {
	const mesh = {
		getContacts: async () => [{ advName: 'a', publicKey: Uint8Array.from([0xaa, 0xbb, 0xcc]) }],
	};
	const conn = new FakeConn(mesh) as any;
	const result = (await operations['contact:getAll'](conn, fakeCtx({}), 0)) as any[];
	assert.equal(result[0].publicKey, 'aabbcc');
	assert.equal(result[0].advName, 'a');
});

test('contact output decodes packed outPathLen and trims outPath to real byte length', async () => {
	// outPathLen is PACKED: low 6 bits = hops, high 2 bits = (hash size - 1). For
	// outPathLen=0x43 = 0b01000011 that's 3 hops, 2-byte hashes → 6 real bytes.
	// Earlier we used the raw byte (67) as length and the user saw 64 bytes of mostly
	// zeros tailing the real 6 bytes of route (uninitialized device memory).
	const outPath = new Uint8Array(64);
	for (let i = 0; i < 6; i++) outPath[i] = 0xa0 + i;
	// the trailing 58 bytes intentionally non-zero so a wrong slice would show them
	for (let i = 6; i < 64; i++) outPath[i] = 0xee;
	const mesh = {
		getContactByKey: async () => ({
			advName: 'r',
			outPathLen: 0x43,
			outPath,
			publicKey: Uint8Array.from([0x01]),
		}),
	};
	const conn = new FakeConn(mesh) as any;
	const r = (await operations['contact:getByKey'](conn, fakeCtx({ publicKey: 'aa' }), 0)) as any;
	assert.equal(r.outPath, 'a0a1a2a3a4a5', 'outPath sized as hops*hashSize, no trailing garbage');
	assert.equal(r.outPathHops, 3);
	assert.equal(r.outPathHashSize, 2);
	assert.equal('outPathLen' in r, false, 'the packed byte is not surfaced');
});

test('contact output: OUT_PATH_UNKNOWN (-1) produces empty outPath and null hops', async () => {
	// meshcore.js reads outPathLen as Int8, so the 0xFF firmware sentinel arrives as -1.
	const outPath = new Uint8Array(64);
	outPath[0] = 0x55; // would-be garbage if the truncation were wrong
	const mesh = {
		getContactByKey: async () => ({
			advName: 'orphan',
			outPathLen: -1,
			outPath,
			publicKey: Uint8Array.from([0x02]),
		}),
	};
	const conn = new FakeConn(mesh) as any;
	const r = (await operations['contact:getByKey'](conn, fakeCtx({ publicKey: 'bb' }), 0)) as any;
	assert.equal(r.outPath, '', 'no path stored → empty hex');
	assert.equal(r.outPathHops, null);
	assert.equal(r.outPathHashSize, null);
	assert.equal('outPathLen' in r, false, 'the -1 sentinel is not surfaced');
});

test('channel:getAll drops unconfigured (empty-name) channels', async () => {
	const mesh = {
		getChannels: async () => [
			{ channelIdx: 0, name: 'Public', secret: Uint8Array.from([1]) },
			{ channelIdx: 1, name: '', secret: new Uint8Array(16) },
			{ channelIdx: 2, name: '', secret: new Uint8Array(16) },
		],
	};
	const conn = new FakeConn(mesh) as any;
	const r = (await operations['channel:getAll'](conn, fakeCtx({}), 0)) as any[];
	assert.equal(r.length, 1, 'only configured channels returned');
	assert.equal(r[0].name, 'Public');
});

test('device:getSelfInfo calls getSelfInfo and returns its object', async () => {
	const mesh = {
		getSelfInfo: async (timeout: number) => ({ name: 'node1', timeout }),
	};
	const conn = new FakeConn(mesh) as unknown as Parameters<(typeof operations)['device:getSelfInfo']>[0];
	const result = await operations['device:getSelfInfo'](conn, fakeCtx({}), 0);
	assert.deepEqual(result, { name: 'node1', timeout: 10000 });
});

test('message:sendDirect parses pubkey hex and surfaces ackCode from expectedAckCrc', async () => {
	let captured: { pk: Uint8Array; text: string; type: number } | null = null;
	const mesh = {
		sendTextMessage: async (pk: Uint8Array, text: string, type: number) => {
			captured = { pk, text, type };
			return { expectedAckCrc: 42 };
		},
	};
	const conn = new FakeConn(mesh) as unknown as Parameters<(typeof operations)['message:sendDirect']>[0];
	const ctx = fakeCtx({ contactPublicKey: 'a1b2c3d4e5f6', message: 'hello' });

	const result = await operations['message:sendDirect'](conn, ctx, 0);

	assert.ok(captured, 'sendTextMessage was called');
	assert.equal(Buffer.from(captured!.pk).toString('hex'), 'a1b2c3d4e5f6');
	assert.equal(captured!.text, 'hello');
	assert.equal(captured!.type, 0); // TxtTypes.Plain
	assert.deepEqual(result, { expectedAckCrc: 42, ackCode: 42 });
});

test('startMessageStream routes only the selected message types (direct only)', () => {
	const conn = new FakeConn({});
	const events: Array<{ event: string; payload: unknown }> = [];

	const unsubscribe = startMessageStream(conn as any, ['directMessage'], (event, payload) =>
		events.push({ event, payload }),
	);

	conn.deliverMessage({ contactMessage: { text: 'dm' } });
	conn.deliverMessage({ channelMessage: { text: 'ch' } });
	assert.deepEqual(events, [{ event: 'directMessage', payload: { text: 'dm' } }], 'only direct emitted');

	assert.equal(conn.messageConsumerCount(), 1);
	unsubscribe();
	assert.equal(conn.messageConsumerCount(), 0, 'unsubscribe detaches the message consumer');
});

test('startMessageStream emits both direct and channel when both selected', () => {
	const conn = new FakeConn({});
	const events: Array<{ event: string; payload: unknown }> = [];

	startMessageStream(conn as any, ['directMessage', 'channelMessage'], (event, payload) =>
		events.push({ event, payload }),
	);
	conn.deliverMessage({ contactMessage: { text: 'dm' } });
	conn.deliverMessage({ channelMessage: { text: 'ch' } });

	assert.deepEqual(events, [
		{ event: 'directMessage', payload: { text: 'dm' } },
		// channel text has no "<nick>: " prefix here, so author is empty and text == rawText
		{ event: 'channelMessage', payload: { text: 'ch', author: '', rawText: 'ch' } },
	]);
});

test('startMessageStream decodes pathLen into via/hops (no hashSize — firmware does not include path bytes here)', () => {
	const conn = new FakeConn({});
	const events: Array<{ event: string; payload: any }> = [];
	startMessageStream(conn as any, ['directMessage', 'channelMessage'], (event, payload) =>
		events.push({ event, payload }),
	);

	conn.deliverMessage({ contactMessage: { text: 'd1', pathLen: 0xff } });
	conn.deliverMessage({ contactMessage: { text: 'd2', pathLen: 3 } });
	conn.deliverMessage({ channelMessage: { text: 'Bob: ch', pathLen: 0x43 } });

	assert.equal(events[0].payload.via, 'direct');
	assert.equal(events[0].payload.hops, 0);
	assert.equal(events[1].payload.via, 'flood');
	assert.equal(events[1].payload.hops, 3);
	assert.equal(events[2].payload.via, 'flood');
	assert.equal(events[2].payload.hops, 3, 'low 6 bits of 0x43');
	// hashSize would be meaningless without the path bytes — firmware does not include them
	for (const e of events) {
		assert.equal(e.payload.pathHashSize, undefined);
		assert.equal(e.payload.hashSize, undefined);
	}
});

test('channelMessage splits "<nick>: <text>" into author, text, rawText', () => {
	const conn = new FakeConn({});
	const events: Array<{ event: string; payload: any }> = [];

	startMessageStream(conn as any, ['channelMessage'], (event, payload) =>
		events.push({ event, payload }),
	);
	conn.deliverMessage({
		channelMessage: { channelIdx: 0, text: 'Alice: hello: world' },
	});

	assert.equal(events.length, 1);
	const { payload } = events[0];
	assert.equal(payload.author, 'Alice', 'nick taken before the first ": "');
	assert.equal(payload.text, 'hello: world', 'remaining text after the first ": "');
	assert.equal(payload.rawText, 'Alice: hello: world', 'full original kept as rawText');
	assert.equal(payload.channelIdx, 0, 'other fields preserved');
});

test('contact:getAll returns an array of contacts', async () => {
	const mesh = { getContacts: async () => [{ advName: 'a' }, { advName: 'b' }] };
	const conn = new FakeConn(mesh) as any;
	const result = await operations['contact:getAll'](conn, fakeCtx({}), 0);
	assert.ok(Array.isArray(result));
	assert.equal((result as unknown[]).length, 2);
});

test('channel:set parses secret hex and forwards name + index', async () => {
	let captured: { idx: number; name: string; secret: Uint8Array } | null = null;
	const mesh = {
		setChannel: async (idx: number, name: string, secret: Uint8Array) => {
			captured = { idx, name, secret };
		},
	};
	const conn = new FakeConn(mesh) as any;
	const ctx = fakeCtx({ channelIdx: 2, name: 'chan', secret: '00112233445566778899aabbccddeeff' });

	const result = await operations['channel:set'](conn, ctx, 0);

	assert.equal(captured!.idx, 2);
	assert.equal(captured!.name, 'chan');
	assert.equal(Buffer.from(captured!.secret).toString('hex'), '00112233445566778899aabbccddeeff');
	assert.deepEqual(result, { success: true });
});

test('channel:sendData flood routing uses OUT_PATH_UNKNOWN (0xFF), not path_len 0', async () => {
	let args: unknown[] = [];
	const mesh = { sendChannelData: async (...a: unknown[]) => { args = a; } };
	const conn = new FakeConn(mesh) as any;
	const ctx = fakeCtx({ routing: 'flood', channelIdx: 1, dataType: 0xffff, payload: 'dead' });

	const result = await operations['channel:sendData'](conn, ctx, 0);

	assert.equal(args[0], 1); // channelIdx
	assert.equal(args[1], 0xff); // pathLen = OUT_PATH_UNKNOWN → flood, NOT 0 (zero-hop direct)
	assert.equal(Buffer.from(args[2] as Uint8Array).length, 0); // no path bytes
	assert.equal(args[3], 0xffff); // dataType passed through
	assert.equal(Buffer.from(args[4] as Uint8Array).toString('hex'), 'dead');
	assert.deepEqual(result, { success: true });
});

test('channel:sendData direct routing packs path_len from the hop bytes', async () => {
	let args: unknown[] = [];
	const mesh = { sendChannelData: async (...a: unknown[]) => { args = a; } };
	const conn = new FakeConn(mesh) as any;
	const ctx = fakeCtx({ routing: 'direct', channelIdx: 0, path: '0102', dataType: 7, payload: 'ff' });

	await operations['channel:sendData'](conn, ctx, 0);

	assert.equal(args[1], 2); // 2 one-byte hops → packed path_len 2
	assert.equal(Buffer.from(args[2] as Uint8Array).toString('hex'), '0102');
	assert.equal(args[3], 7);
});

test('contact:findByName returns found:false when not found', async () => {
	const mesh = { findContactByName: async () => undefined };
	const conn = new FakeConn(mesh) as any;
	const result = await operations['contact:findByName'](conn, fakeCtx({ name: 'nope' }), 0);
	assert.deepEqual(result, { found: false });
});

test('call() throws a clear error when meshcore.js lacks the method', async () => {
	const conn = new FakeConn({}) as any; // mesh has no getStatus
	await assert.rejects(
		operations['repeater:getStatus'](conn, fakeCtx({ contactPublicKey: 'aabb' }), 0),
		/does not implement "getStatus"/,
	);
});

test('contact:addOrUpdate forwards mapped fields with derived outPathLen', async () => {
	let args: unknown[] = [];
	const mesh = { addOrUpdateContact: async (...a: unknown[]) => { args = a; } };
	const conn = new FakeConn(mesh) as any;
	const ctx = fakeCtx({ publicKey: 'aabb', type: 2, flags: 1, outPath: '0102', name: 'Rep', lastAdvert: 123, latitude: 10, longitude: 20 });

	const result = await operations['contact:addOrUpdate'](conn, ctx, 0);

	assert.equal(Buffer.from(args[0] as Uint8Array).toString('hex'), 'aabb');
	assert.equal(args[1], 2); // type
	assert.equal(args[2], 1); // flags
	assert.equal(args[3], 2); // outPathLen derived from '0102' (2 bytes)
	assert.equal(Buffer.from(args[4] as Uint8Array).toString('hex'), '0102');
	assert.equal(args[5], 'Rep');
	assert.equal(args[6], 123);
	assert.equal(args[7], 10);
	assert.equal(args[8], 20);
	assert.deepEqual(result, { success: true });
});

test('device:sign returns a hex signature', async () => {
	const mesh = { sign: async () => new Uint8Array([0xde, 0xad, 0xbe, 0xef]) };
	const conn = new FakeConn(mesh) as any;
	const result = await operations['device:sign'](conn, fakeCtx({ data: '00' }), 0);
	assert.deepEqual(result, { signature: 'deadbeef' });
});

test('contact:setPath returns found:false when the contact is missing', async () => {
	const mesh = { findContactByPublicKeyPrefix: async () => undefined };
	const conn = new FakeConn(mesh) as any;
	const result = await operations['contact:setPath'](conn, fakeCtx({ publicKey: 'aabb', path: '0102' }), 0);
	assert.deepEqual(result, { found: false });
});

test('repeater:getNeighbours forwards pagination args', async () => {
	let args: unknown[] = [];
	const mesh = {
		getNeighbours: async (...a: unknown[]) => {
			args = a;
			return { total: 0, neighbours: [] };
		},
	};
	const conn = new FakeConn(mesh) as any;
	const ctx = fakeCtx({ contactPublicKey: 'aabb', count: 5, offset: 2, orderBy: 1, publicKeyPrefixLength: 4, extraTimeoutMs: 1234 });

	await operations['repeater:getNeighbours'](conn, ctx, 0);

	assert.equal(Buffer.from(args[0] as Uint8Array).toString('hex'), 'aabb');
	assert.deepEqual(args.slice(1), [5, 2, 1, 4, 1234]);
});

test('call() turns a bare (undefined) device-ERR rejection into a clear message', async () => {
	// meshcore.js rejects with no argument on a device ERR response
	const mesh = { getBatteryVoltage: () => Promise.reject(undefined) };
	const conn = new FakeConn(mesh) as any;
	await assert.rejects(
		operations['device:getBatteryVoltage'](conn, fakeCtx({}), 0),
		/returned an error or did not respond/,
	);
});

test('message:sendDirect (reliable) uses a stable timestamp and a monotonic attempt across retries', async () => {
	// This is the protocol-level contract that lets the receiver de-dup retries:
	// identical (senderTimestamp, attempt & 3, text) on every attempt → receiver's
	// expected_ack hash is the same → no spurious duplicates in the contact's UI.
	const sends: Array<{ attempt: number; ts: number }> = [];
	let conn: FakeConn;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async (_t: number, attempt: number, ts: number) => {
		sends.push({ attempt, ts });
		const ackCode = 200 + sends.length;
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: ackCode, estTimeout: 0 }));
	};
	mesh.resetPath = async () => {};
	conn = new FakeConn(mesh);
	await assert.rejects(
		operations['message:sendDirect'](
			conn as any,
			fakeCtx({
				contactPublicKey: 'aa',
				message: 'hi',
				reliableDelivery: true,
				ackTimeoutMs: 5,
				pathRetries: 2,
				floodRetries: 2,
			}),
			0,
		),
		/delivery not confirmed/,
	);
	assert.equal(sends.length, 4, 'two path + two flood attempts');
	for (const s of sends) assert.equal(s.ts, sends[0].ts, 'all attempts share one senderTimestamp');
	assert.deepEqual(
		sends.map((s) => s.attempt),
		[0, 1, 2, 3],
		'attempt byte monotonically increases',
	);
});

test('message:sendDirect (reliable) delivers on the first path attempt', async () => {
	let conn: FakeConn;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		// device emits RESP_CODE_SENT with the expectedAckCrc, then the SendConfirmed
		// push lands strictly afterwards (mirrors firmware response ordering).
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: 111, estTimeout: 0 }));
		setImmediate(() => conn.fire(0x82, { ackCode: 111, roundTrip: 50 }));
	};
	conn = new FakeConn(mesh);
	const r = (await operations['message:sendDirect'](
		conn as any,
		fakeCtx({
			contactPublicKey: 'aa',
			message: 'hi',
			reliableDelivery: true,
			ackTimeoutMs: 1000,
		}),
		0,
	)) as any;
	assert.equal(r.delivered, true);
	assert.equal(r.roundTrip, 50);
	assert.equal(r.ackCode, 111);
	assert.equal(r.phase, 'path');
	assert.equal(r.attempts, 1);
});

test('message:sendDirect (reliable) throws NodeOperationError after all retries exhausted', async () => {
	let sends = 0;
	let resets = 0;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		sends++;
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: 999, estTimeout: 0 }));
	};
	mesh.resetPath = async () => {
		resets++;
	};
	const conn = new FakeConn(mesh);
	await assert.rejects(
		operations['message:sendDirect'](
			conn as any,
			fakeCtx({
				contactPublicKey: 'aa',
				message: 'hi',
				reliableDelivery: true,
				ackTimeoutMs: 5,
				pathRetries: 2,
				floodRetries: 1,
			}),
			0,
		),
		/delivery not confirmed/,
	);
	assert.equal(sends, 3, 'tries pathRetries + floodRetries sends');
	assert.equal(resets, 1, 'resets the path once between phases');
});

test('message:sendDirect (reliable) delivers on the flood phase after path attempts fail', async () => {
	let sends = 0;
	let conn: FakeConn;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		sends++;
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: 7, estTimeout: 0 }));
		// path attempt: don't ack (will time out). flood attempt (#2): fire ack so the
		// SendConfirmed subscriber inside reliableSend matches before its timeout fires.
		if (sends === 2) {
			setImmediate(() => conn.fire(0x82, { ackCode: 7, roundTrip: 12 }));
		}
	};
	mesh.resetPath = async () => {};
	conn = new FakeConn(mesh);
	const r = (await operations['message:sendDirect'](
		conn as any,
		fakeCtx({
			contactPublicKey: 'aa',
			message: 'hi',
			reliableDelivery: true,
			ackTimeoutMs: 50,
			pathRetries: 1,
			floodRetries: 2,
		}),
		0,
	)) as any;
	assert.equal(r.delivered, true);
	assert.equal(r.phase, 'flood', 'fell back to flood after path failed');
	assert.equal(r.attempts, 2, 'one path attempt + one flood attempt');
	assert.equal(sends, 2, 'sent twice (path miss + flood hit)');
});

test('message:sendDirect (reliable) accepts a late ack from a previous attempt and stops retrying', async () => {
	// Bug context: each attempt produces a (mostly) distinct expected_ack on real
	// firmware. An ack from attempt #1 that arrives during attempt #2's wait must be
	// recognized as "delivered" — not dropped because it doesn't match #2's ackCode.
	let sendsAfterDelivered = 0;
	let sends = 0;
	let delivered = false;
	let conn: FakeConn;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		sends++;
		if (delivered) sendsAfterDelivered++;
		const ackCode = 100 + sends; // unique per attempt
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: ackCode, estTimeout: 0 }));
		if (sends === 1) {
			// fire attempt #1's ack ~20ms AFTER attempt #1's timeout fires (10ms),
			// i.e. mid-way through attempt #2's wait (also 10ms).
			setTimeout(() => {
				delivered = true;
				conn.fire(0x82, { ackCode: 101, roundTrip: 42 });
			}, 20);
		}
	};
	mesh.resetPath = async () => {};
	conn = new FakeConn(mesh);
	const r = (await operations['message:sendDirect'](
		conn as any,
		fakeCtx({
			contactPublicKey: 'aa',
			message: 'hi',
			reliableDelivery: true,
			ackTimeoutMs: 10,
			pathRetries: 4,
			floodRetries: 0,
		}),
		0,
	)) as any;
	assert.equal(r.delivered, true, 'late ack from a prior attempt counts as delivered');
	assert.equal(r.ackCode, 101, 'matched ack belongs to attempt #1');
	assert.equal(r.roundTrip, 42);
	// give the loop one tick to confirm we did not push another send after the ack
	await new Promise((res) => setTimeout(res, 30));
	assert.equal(sendsAfterDelivered, 0, 'no spurious send after the ack was recognized');
});

test('message:sendDirect (reliable, resetPathOnFloodFallback=false) preserves the path between phases', async () => {
	let resets = 0;
	let sends = 0;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		sends++;
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: 1000 + sends, estTimeout: 0 }));
	};
	mesh.resetPath = async () => {
		resets++;
	};
	const conn = new FakeConn(mesh);
	await assert.rejects(
		operations['message:sendDirect'](
			conn as any,
			fakeCtx({
				contactPublicKey: 'aa',
				message: 'hi',
				reliableDelivery: true,
				ackTimeoutMs: 5,
				pathRetries: 1,
				floodRetries: 1,
				resetPathOnFloodFallback: false,
			}),
			0,
		),
		/delivery not confirmed/,
	);
	assert.equal(sends, 2, 'path + flood phase sends still happen');
	assert.equal(resets, 0, 'no resetPath when the toggle is off');
});

test('message:sendDirect (reliable, forceFlood) resets path up front and skips path phase', async () => {
	let resets = 0;
	let conn: FakeConn;
	const mesh = makeEmitterMesh();
	mesh.sendCommandSendTxtMsg = async () => {
		setImmediate(() => mesh.emit(6, { result: 0, expectedAckCrc: 5, estTimeout: 0 }));
		setImmediate(() => conn.fire(0x82, { ackCode: 5, roundTrip: 1 }));
	};
	mesh.resetPath = async () => {
		resets++;
	};
	conn = new FakeConn(mesh);
	const r = (await operations['message:sendDirect'](
		conn as any,
		fakeCtx({
			contactPublicKey: 'aa',
			message: 'hi',
			reliableDelivery: true,
			ackTimeoutMs: 100,
			pathRetries: 2,
			floodRetries: 1,
			forceFlood: true,
		}),
		0,
	)) as any;
	assert.equal(r.delivered, true);
	assert.equal(r.phase, 'flood', 'force flood skips path phase');
	assert.equal(resets, 1, 'one reset up front, none between phases');
});

test('message:sendChannel (reliable) confirms delivery on first heard retransmission', async () => {
	const channelSecret = Buffer.alloc(16);
	for (let i = 0; i < 16; i++) channelSecret[i] = i * 7 + 1;
	const advName = 'SelfNode';
	const text = 'hello channel';
	const channelIdx = 0;

	let conn: FakeConn;
	let capturedTimestamp: number | null = null;

	const repeaterPublicKey = Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x11, 0x22, 0x33, 0x44]);
	const otherContactKey = Uint8Array.from([0x55, 0x66, 0x77]);

	const mesh = makeEmitterMesh();
	mesh.getSelfInfo = async () => ({ name: advName });
	mesh.getChannel = async () => ({ channelIdx, name: 'Public', secret: channelSecret });
	// Used for relay-prefix resolution after a successful echo:
	mesh.getContacts = async () => [
		{ publicKey: otherContactKey, advName: 'Other', type: 1 },
		{ publicKey: repeaterPublicKey, advName: 'HomeRelay', type: 2 },
	];
	mesh.sendCommandSendChannelTxtMsg = async (
		_txtType: number,
		_idx: number,
		ts: number,
		_text: string,
	) => {
		capturedTimestamp = ts;
		// fire the device OK response, then simulate a neighbor retransmitting our packet.
		// path byte = 0xaa = first byte of repeaterPublicKey (1-byte hashSize default).
		setImmediate(() => mesh.emit(0, {})); // RESP_CODE_OK = 0
		setImmediate(() => {
			const { payload } = computeGroupTextPacketHash(channelSecret, advName, text, ts);
			const header = (PAYLOAD_TYPE_GRP_TXT << 2) | 0x01;
			const frame = Buffer.concat([Buffer.from([header, 0x01, 0xaa]), payload]);
			conn.fire(0x88, { lastSnr: -3, lastRssi: -90, raw: frame });
		});
	};
	conn = new FakeConn(mesh);

	const r = (await operations['message:sendChannel'](
		conn as any,
		fakeCtx({
			channelIdx,
			message: text,
			reliableDelivery: true,
			channelRetries: 3,
			channelEchoTimeoutMs: 500,
		}),
		0,
	)) as any;

	assert.ok(capturedTimestamp !== null, 'sendCommandSendChannelTxtMsg was invoked');
	assert.equal(r.delivered, true);
	assert.equal(r.attempts, 1, 'first attempt picked up the echo');
	assert.equal(r.firstHeardSnr, -3);
	assert.equal(r.firstHeardRssi, -90);
	assert.equal(r.firstHeardHops, 1, 'one hop = direct neighbor heard');
	assert.equal(r.firstHeardHashSize, 1, 'hashSize meaningful here — path bytes are exposed');
	assert.equal(r.firstHeardPath, 'aa', 'full path on the wire (one byte = one 1-byte hop)');
	assert.equal(r.firstRelayHashPrefix, 'aa', 'last path byte = neighbor pubKey prefix');
	assert.equal(r.firstRelayCandidates.length, 1, 'one contact matches the 0xaa prefix');
	assert.equal(r.firstRelayCandidates[0].name, 'HomeRelay');
	assert.equal(r.firstRelayCandidates[0].type, 2);
	assert.ok(r.firstRelayCandidates[0].publicKey.startsWith('aa'));
	assert.ok(/^[0-9a-f]{16}$/.test(r.expectedPacketHash), 'returns the 8-byte expected hash as hex');
});

test('message:sendChannel (reliable) throws when no neighbor retransmits within retries', async () => {
	const channelSecret = Buffer.alloc(16, 0xff);
	let sends = 0;
	const mesh = makeEmitterMesh();
	mesh.getSelfInfo = async () => ({ name: 'A' });
	mesh.getChannel = async () => ({ secret: channelSecret });
	mesh.sendCommandSendChannelTxtMsg = async () => {
		sends++;
		setImmediate(() => mesh.emit(0, {})); // device ack ok, but no neighbor echo
	};
	const conn = new FakeConn(mesh);

	await assert.rejects(
		operations['message:sendChannel'](
			conn as any,
			fakeCtx({
				channelIdx: 0,
				message: 'into the void',
				reliableDelivery: true,
				channelRetries: 3,
				channelEchoTimeoutMs: 20,
			}),
			0,
		),
		/not heard back after 3 attempt/,
	);
	assert.equal(sends, 3);
});

test('message:sendChannel (non-reliable) falls back to the high-level send and returns success', async () => {
	let sent = false;
	const mesh = {
		sendChannelTextMessage: async (idx: number, text: string) => {
			sent = idx === 1 && text === 'plain hi';
		},
	};
	const conn = new FakeConn(mesh) as any;
	const r = (await operations['message:sendChannel'](
		conn,
		fakeCtx({ channelIdx: 1, message: 'plain hi' }),
		0,
	)) as any;
	assert.equal(sent, true);
	assert.deepEqual(r, { success: true });
});

test('message:awaitDelivery matches by ackCode', async () => {
	const conn = new FakeConn({});
	const p = operations['message:awaitDelivery'](conn as any, fakeCtx({ ackCode: 222, ackTimeoutMs: 1000 }), 0);
	conn.fire(0x82, { ackCode: 100, roundTrip: 1 }); // wrong code, ignored
	conn.fire(0x82, { ackCode: 222, roundTrip: 70 });
	const r = (await p) as any;
	assert.equal(r.delivered, true);
	assert.equal(r.roundTrip, 70);
});

test('diagnostics:discoverPath resolves the matching path response (renamed to publicKeyPrefix)', async () => {
	const conn = new FakeConn({ sendPathDiscoveryReq: async () => ({ result: 1 }) });
	const p = operations['diagnostics:discoverPath'](
		conn as any,
		fakeCtx({ contactPublicKey: 'aabbccddeeff00', resultTimeoutMs: 1000 }),
		0,
	);
	// vendor extension emits `pubKeyPrefix` as the meshcore.js short form;
	// the normalizer renames it to publicKeyPrefix on the output boundary.
	conn.fire(0x8d, { pubKeyPrefix: 'aabbccddeeff', outPath: '', inPath: '' });
	const r = (await p) as any;
	assert.equal(r.publicKeyPrefix, 'aabbccddeeff');
});

test('message:sendDirectAwaitReply resolves with the contact reply', async () => {
	const conn = new FakeConn({ sendTextMessage: async () => ({ expectedAckCrc: 1 }) });
	const p = operations['message:sendDirectAwaitReply'](
		conn as any,
		fakeCtx({ contactPublicKey: 'aabbccddeeff00', message: 'q', replyTimeoutMs: 1000 }),
		0,
	);
	await tick();
	conn.deliverMessage({ contactMessage: { pubKeyPrefix: Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]), text: 'a' } });
	const r = (await p) as any;
	assert.equal(r.replied, true);
	assert.equal(r.reply.text, 'a');
});

test('repeater:sendCliCommand sends CLI data and returns the response', async () => {
	let sentType: number | null = null;
	const conn = new FakeConn({
		sendTextMessage: async (_pk: unknown, _t: unknown, type: number) => {
			sentType = type;
			return {};
		},
	});
	const p = operations['repeater:sendCliCommand'](
		conn as any,
		fakeCtx({ contactPublicKey: 'aabbccddeeff00', command: 'reboot', replyTimeoutMs: 1000 }),
		0,
	);
	await tick();
	conn.deliverMessage({ contactMessage: { pubKeyPrefix: Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]), text: 'ok' } });
	const r = (await p) as any;
	assert.equal(sentType, 1, 'CLI data txt type');
	assert.equal(r.replied, true);
	assert.equal(r.response.text, 'ok');
});

test('diagnostics:awaitEvent waits for the chosen push code', async () => {
	const conn = new FakeConn({});
	const p = operations['diagnostics:awaitEvent'](conn as any, fakeCtx({ pushCode: 0x87, resultTimeoutMs: 1000 }), 0);
	conn.fire(0x87, { statusData: 'x' });
	const r = (await p) as any;
	assert.equal(r.statusData, 'x');
});

test('startSubscriptions transforms newAdvert payload (decodes outPath + hops/hashSize)', async () => {
	const conn = new FakeConn({ getWaitingMessages: async () => [] });
	const caught: Array<{ event: string; payload: any }> = [];
	const unsubs = startSubscriptions(conn as any, ['newAdvert'], (event, payload) =>
		caught.push({ event, payload }),
	);
	const outPath = new Uint8Array(64);
	for (let i = 0; i < 6; i++) outPath[i] = 0xa0 + i;
	for (let i = 6; i < 64; i++) outPath[i] = 0xee; // would-be garbage
	conn.fire(PushCodes.NewAdvert, {
		publicKey: Uint8Array.from([1, 2, 3]),
		type: 1,
		flags: 0,
		outPathLen: 0x43, // packed: 3 hops, 2-byte hashes → 6 real bytes
		outPath,
		advName: 'N',
		lastAdvert: 0,
		advLat: 0,
		advLon: 0,
		lastMod: 0,
	});
	assert.equal(caught.length, 1);
	const p = caught[0].payload;
	assert.equal(p.outPathHops, 3, 'decoded hops');
	assert.equal(p.outPathHashSize, 2, 'decoded hash size');
	assert.equal('outPathLen' in p, false, 'the packed byte is not surfaced');
	// outPath is still a Buffer at the transform stage; trigger.emit normalizes it later.
	assert.ok(p.outPath instanceof Uint8Array || Buffer.isBuffer(p.outPath));
	assert.equal(p.outPath.length, 6, 'outPath truncated to hops*hashSize');
	for (const unsubscribe of unsubs) unsubscribe();
});

test('startSubscriptions wires direct push events and unsubscribes', async () => {
	const mesh = { getWaitingMessages: async () => [] };
	const conn = new FakeConn(mesh);
	const messages: unknown[] = [];
	const caught: Array<{ event: string; payload: unknown }> = [];

	const unsubs = startSubscriptions(conn as any, ['directMessage', 'advert', 'sendConfirmed'], (event, payload) =>
		caught.push({ event, payload }),
	);
	await tick();
	void messages;

	conn.fire(PushCodes.Advert, { name: 'n1' });
	conn.fire(PushCodes.SendConfirmed, { ack: 7 });
	conn.deliverMessage({ contactMessage: { text: 'dm' } });
	assert.deepEqual(caught, [
		{ event: 'advert', payload: { name: 'n1' } },
		{ event: 'sendConfirmed', payload: { ack: 7 } },
		{ event: 'directMessage', payload: { text: 'dm' } },
	]);

	// an event we did not subscribe to is ignored
	conn.fire(PushCodes.TraceData, { x: 1 });
	assert.equal(caught.length, 3);

	for (const unsubscribe of unsubs) {
		unsubscribe();
	}
	assert.equal(conn.subscriberCount(PushCodes.Advert), 0, 'unsubscribed');
	assert.equal(conn.subscriberCount(PushCodes.SendConfirmed), 0, 'unsubscribed');
	assert.equal(conn.messageConsumerCount(), 0, 'message stream unsubscribed');
});

test('channel commands reject wrapping or fractional indices before accessing the radio', async () => {
	const conn = new FakeConn({});
	for (const id of ['channel:get', 'channel:set', 'channel:delete', 'channel:sendData',
		'message:sendChannel', 'message:sendChannelWithNickname']) {
		for (const channelIdx of [-1, 256, 258, 2.5, NaN, Infinity, '', null]) {
			await assert.rejects(operations[id](conn as any, fakeCtx({
				channelIdx, name: 'HOME', secret: 'ab'.repeat(16), payload: '01', message: 'test',
			}), 0), /Channel index/, id);
		}
	}
});

test('channel names use UTF-8 byte length and channel keys are exactly 16 bytes', async () => {
	let writes = 0;
	const conn = new FakeConn({ setChannel: async () => writes++ });
	const set = (name: string, bytes = 16) => operations['channel:set'](conn as any,
		fakeCtx({ channelIdx: 2, name, secret: 'ab'.repeat(bytes) }), 0);
	for (const name of ['', 'a\0b', 'я'.repeat(16)]) await assert.rejects(set(name), /Channel name/);
	for (const bytes of [15, 17, 18, 32]) await assert.rejects(set('HOME', bytes), /16 bytes/);
	await set('я'.repeat(15) + 'a');
	assert.equal(writes, 1);
});

test('SENT and ACK in a single read, direct-only and flood-only routing', async () => {
	for (const [pathRetries, floodRetries, resetPathOnFloodFallback, expected] of [
		[0, 1, true, 1], [1, 0, true, 0], [0, 1, false, 0],
	] as const) {
		const mesh = makeEmitterMesh();
		const conn = new FakeConn(mesh);
		let resets = 0;
		mesh.resetPath = async () => { resets++; };
		mesh.sendCommandSendTxtMsg = async () => {
			mesh.emit(6, { result: 0, expectedAckCrc: 77, estTimeout: 0 });
			conn.fire(0x82, { ackCode: 99, roundTrip: 15 });
			conn.fire(0x82, { ackCode: 77, roundTrip: 16 });
		};
		const output = await operations['message:sendDirect'](conn as any, fakeCtx({
			contactPublicKey: 'ab'.repeat(32), message: 'hi', reliableDelivery: true,
			pathRetries, floodRetries, resetPathOnFloodFallback, ackTimeoutMs: 15,
		}), 0) as any;
		assert.equal(output.roundTrip, 16);
		assert.equal(output.attempts, 1);
		assert.equal(resets, expected);
		assert.equal(conn.subscriberCount(0x82), 0);
	}
});

test('reply waiters isolate backlog, reject ambiguous waits and clean up failed CLI sends', async () => {
	const pk = 'ab'.repeat(32);
	const ctx = fakeCtx({contactPublicKey: pk, message: 'q', command: 'ver', replyTimeoutMs: 150});
	const conn = new FakeConn({ sendTextMessage: async () => ({}) });
	const deliver = (text: string) => conn.deliverMessage({
		contactMessage: { pubKeyPrefix: Buffer.from(pk.slice(0, 12), 'hex'), text },
	});
	conn.flushMessages = async () => deliver('old');
	const p = operations['message:sendDirectAwaitReply'](conn as any, ctx, 0);
	await tick();
	await assert.rejects(operations['repeater:sendCliCommand'](conn as any, ctx, 0), /Already awaiting/);
	deliver('new');
	assert.equal(((await p) as any).reply.text, 'new');
	assert.equal(conn.messageConsumerCount(), 0);
	const broken = new FakeConn({ sendTextMessage: async () => { throw Error('send failed'); } });
	for (let i = 0; i < 2; i++) {
		await assert.rejects(operations['repeater:sendCliCommand'](broken as any, ctx, 0), /send failed/);
		assert.equal(broken.messageConsumerCount(), 0);
	}
});

test('channel datagram types never wrap to another application', async () => {
	const conn = new FakeConn({});
	for (const dataType of [0, -1, 0.5, 65536, 65578, NaN]) {
		await assert.rejects(operations['channel:sendData'](conn as any,
			fakeCtx({ channelIdx: 2, dataType, payload: 'abcd' }), 0), /Data type/);
	}
});

test('a failed backlog read releases the peer and prevents an uncorrelated send', async () => {
	let sends = 0;
	const conn = new FakeConn({ sendTextMessage: async () => { sends++; return {}; } });
	const ctx = fakeCtx({ contactPublicKey: 'ab'.repeat(32), message: 'q', replyTimeoutMs: 10 });
	conn.flushMessages = async () => { throw new Error('read failed'); };
	await assert.rejects(operations['message:sendDirectAwaitReply'](conn as any, ctx, 0), /read failed/);
	assert.equal(sends, 0);
	conn.flushMessages = async () => {};
	const result = await operations['message:sendDirectAwaitReply'](conn as any, ctx, 0) as any;
	assert.equal(result.replied, false);
	assert.equal(sends, 1);
	assert.equal(conn.messageConsumerCount(), 0);
});
