import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const Connection = createRequire(import.meta.url)(
	'../../dist/nodes/shared/vendor/meshcore-tcp.js',
).default;
const key = Buffer.alloc(32, 1);
const prefix = key.subarray(0, 6);
function radio(...frames: number[][]) {
	const c = new Connection('127.0.0.1', 0);
	c.sendToRadioFrame = async () => {
		frames.forEach((frame, i) =>
			setTimeout(() => c.onFrameReceived(Uint8Array.from(frame)), i * 12),
		);
	};
	return c;
}
const sent = [6, 0, 42, 0, 0, 0, 10, 0, 0, 0];
test('unrelated binary push does not consume the pending request', async () => {
	const c = radio(sent, [140, 0, 99, 0, 0, 0, 3], [140, 0, 42, 0, 0, 0, 7]);
	assert.deepEqual([...(await c.sendBinaryRequest(key, Buffer.from([5]), 120))], [7]);
});
test('login matches failure by prefix and parses legacy and extended success', async () => {
	const other = [134, 0, 2, 2, 2, 2, 2, 2];
	const c = radio(sent, other, [133, 1, ...prefix, 42, 0, 0, 0, 131, 14]);
	const result = await c.login(key, '', 120);
	assert.equal(result.role, 'admin');
	assert.equal(result.serverTimestamp, 42);
	assert.equal(result.firmwareLevel, 14);
	assert.equal(result.reserved, 1);
	assert.equal((await radio(sent, [133, 0, ...prefix]).login(key, '', 120)).role, null);
	await assert.rejects(radio(sent, [134, 0, ...prefix]).login(key, '', 120), /login failed/i);
});

import {
	maintainSubscription,
	subscriptionRequest,
	updateSubscription,
} from '../../dist/nodes/shared/telemetrySubscription.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { startSubscriptions } from '../../dist/nodes/MeshCoreTrigger/events.js';

test('subscribe uses LE tag, LE expiry and complete scalar thresholds', async () => {
	const request = subscriptionRequest(0xf0000001, 3600, '0174000a0167000a');
	assert.equal(request.toString('hex'), '08010000f0100e00080174000a0167000a');
	for (const delta of ['0174', '01740000', '0167ffff', '01ff0000', '0174000a'.repeat(4)]) {
		assert.throws(() => subscriptionRequest(1, 3600, delta));
	}
	assert.throws(() => subscriptionRequest(0, 3600, '0174000a'));
	const conn = (bytes) => ({ run: (fn) => fn({ sendBinaryRequest: async () => bytes }) });
	assert.deepEqual(await updateSubscription(conn([8, 7, 0, 0, 65, 0, 0]), key, request), {
		subscribed: true,
		durationSeconds: 1800,
		pushTag: 0xf0000001,
		scopeName: 'A',
	});
	await assert.rejects(updateSubscription(conn([0, 0, 0, 0]), key, request), /rejected/);
	assert.deepEqual(await updateSubscription(conn(Buffer.alloc(10)), key, Buffer.from([9])), {
		subscribed: false,
	});
});
test('automatic renewal uses granted duration and stops on close during renewal', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	let calls = 0;
	const close = await maintainSubscription(async () => {
		calls++;
		return 100;
	}, assert.fail);
	t.mock.timers.tick(79999);
	assert.equal(calls, 1);
	t.mock.timers.tick(1);
	assert.equal(calls, 2);
	close();
	await Promise.resolve();
	t.mock.timers.tick(200000);
	assert.equal(calls, 2);
});
test('passive telemetry ignores unrelated pushes while raw binary retains both', () => {
	const handlers = new Set();
	const events = [];
	const off = startSubscriptions(
		{
			subscribe(code, handler) {
				assert.equal(code, 140);
				handlers.add(handler);
				return () => handlers.delete(handler);
			},
		},
		['binaryResponse', 'telemetryPush'],
		(name, data) => events.push([name, data]),
		123,
	);
	for (const tag of [456, 123])
		for (const handler of handlers)
			handler({ tag, responseData: Buffer.from([3, 0, 0, 0, 1, 116, 1, 144]) });
	assert.equal(events.filter(([name]) => name === 'binaryResponse').length, 2);
	assert.deepEqual(
		events.filter(([name]) => name === 'telemetryPush'),
		[
			[
				'telemetryPush',
				{
					tag: 123,
					timestamp: 3,
					lppSensorData: '01740190',
					telemetry: [{ channel: 1, type: 116, value: 4 }],
				},
			],
		],
	);
	off.forEach((fn) => fn());
	assert.equal(handlers.size, 0);
});
test('access level only returns own ACL entry and preserves unknown', async () => {
	const ctx = {
		getNodeParameter: (name) => (name === 'contactPublicKey' ? key.toString('hex') : 5000),
	};
	const lookup = (entries) =>
		operations['repeater:getAccessLevel'](
			{
				run: async (fn) =>
					fn({
						getSelfInfo: async () => ({ publicKey: key }),
						sendBinaryRequest: async () => entries,
					}),
			},
			ctx,
			0,
		);
	const own = [...prefix, 131];
	assert.deepEqual(await lookup([...Buffer.alloc(6, 2), 1, ...own]), {
		publicKeyPrefix: prefix.toString('hex'),
		role: 'admin',
		permissions: 131,
	});
	assert.equal((await lookup([])).role, 'unknown');
	assert.equal((await lookup([...own, ...own])).role, 'unknown');
});
test('local CLI and scope overrides send distinct companion commands', async () => {
	const c = radio();
	const frames = [];
	c.sendToRadioFrame = async (frame) => {
		frames.push([...frame]);
		c.onFrameReceived(Uint8Array.from(frame[0] === 66 ? [29, 79, 75] : [0]));
	};
	assert.deepEqual(await c.runCliCommand('ver'), { reply: 'OK' });
	assert.throws(() => c.runCliCommand('я'.repeat(88)));
	await c.forceUnscoped();
	await c.clearFloodScope();
	await c.clearDefaultFloodScope();
	assert.deepEqual(frames, [[66, 118, 101, 114], [54, 1], [54, 0], [63]]);
});
test('status decodes known event bits and retains unknown bits in the raw number', async () => {
	const stats = Buffer.alloc(56);
	stats.writeUInt16LE(0x8005, 40);
	const result = await radio(sent, [135, 0, ...prefix, ...stats]).getStatus(key, 120);
	assert.equal(result.errorEvents, 0x8005);
	assert.deepEqual(result.errorFlags, ['FULL', 'STARTRX_TIMEOUT']);
});

test('signing two chunks leaves no listener to finish again on a later OK', async () => {
	const c = radio();
	const sent: number[][] = [];
	c.sendToRadioFrame = async (frame: Uint8Array) => {
		sent.push([...frame]);
		const response =
			frame[0] === 33
				? [19, 0, 0, 32, 0, 0]
				: frame[0] === 35
					? [20, ...Buffer.alloc(64, 42)]
					: [0];
		c.onFrameReceived(Uint8Array.from(response));
	};
	assert.deepEqual(Buffer.from(await c.sign(Buffer.alloc(129, 7))), Buffer.alloc(64, 42));
	await c.clearFloodScope();
	assert.deepEqual(
		sent.map((f) => [f[0], f.length]),
		[
			[33, 1],
			[34, 129],
			[34, 2],
			[35, 1],
			[54, 2],
		],
	);
	await assert.rejects(c.sign(Buffer.alloc(8193)), /limit/);
	await c.clearFloodScope();
	assert.equal(sent.at(-1)?.[0], 54);
});

test('contact path updates await OK and preserve fixed offsets and input contact', async () => {
	const c = radio();
	const contact = {
		publicKey: key,
		type: 2,
		flags: 1,
		advName: 'peer',
		lastAdvert: 99,
		advLat: 51,
		advLon: -2,
	};
	const frames: Buffer[] = [];
	c.sendToRadioFrame = async (data: Uint8Array) => {
		frames.push(Buffer.from(data));
		c.onFrameReceived(Uint8Array.of(0));
	};
	for (const path of [Buffer.from([171]), Buffer.alloc(0)]) {
		await c.setContactPath(contact, path);
		const frame = frames.at(-1)!;
		assert.equal(frame.length, 144);
		assert.equal(frame[35], path.length);
		assert.deepEqual(
			frame.subarray(36, 100),
			Buffer.concat([path, Buffer.alloc(64 - path.length)]),
		);
		assert.equal(frame.toString('utf8', 100, 104), 'peer');
		assert.equal(frame.readUInt32LE(132), 99);
		assert.equal(frame.readInt32LE(140), -2);
	}
	assert.ok(!('outPath' in contact));
	assert.throws(() => c.setContactPath(contact, Buffer.alloc(64)), /63 hops/);
});

test('sensor window includes both reserved bytes and binary waits include extra timeout', async () => {
	const params = {
		contactPublicKey: key.toString('hex'),
		startSecsAgo: 3600,
		endSecsAgo: 0,
		extraTimeoutMs: 30000,
		requestData: '07000000',
	};
	const ctx = { getNodeParameter: (k: keyof typeof params) => params[k] };
	const conn = {
		run: async (fn, ms) => {
			assert.ok(ms > 30000);
			return fn({ sendBinaryRequest: async (_key, data) => data });
		},
	};
	for (const [op, expected] of [
		['repeater:getAvgMinMax', '04100e0000000000000000'],
		['diagnostics:sendBinaryRequest', '07000000'],
	]) {
		assert.deepEqual(await operations[op](conn, ctx, 0), { responseData: expected });
	}
});

test('battery storage is optional and older short replies stay unchanged', async () => {
	const battery = [12, 160, 15];
	const full = [...battery, 7, 0, 0, 0, 0, 4, 0, 0];
	for (const [frame, enabled, expected] of [
		[battery, true, {}],
		[full, false, {}],
		[full, true, { storageUsedKb: 7, storageTotalKb: 1024 }],
	]) {
		const result = await operations['device:getBatteryVoltage'](
			{ run: (fn) => fn(radio(frame)) },
			{ getNodeParameter: () => enabled },
			0,
		);
		assert.deepEqual(result, { batteryMilliVolts: 4000, ...expected });
	}
});
