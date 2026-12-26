import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { MeshCore } from '../../dist/nodes/MeshCore/MeshCore.node.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { decodeBinaryResponse } from '../../dist/nodes/MeshCore/binaryResponse.js';
import { parseSensorHistory } from '../../dist/nodes/shared/telemetrySubscription.js';
import { encodePathLen, decodeOutPathLen } from '../../dist/nodes/shared/contactPath.js';
import { composeDirectTextPlaintext } from '../../dist/nodes/shared/packetCodec.js';
const Connection = createRequire(import.meta.url)(
	'../../dist/nodes/shared/vendor/meshcore-tcp.js',
).default;
function fixture() {
	const c = new Connection('127.0.0.1', 0);
	const frames = [];
	c.sendToRadioFrame = async (b) => {
		frames.push(Buffer.from(b));
		c.onFrameReceived(Uint8Array.of(0));
	};
	return { c, frames, conn: { run: (f) => f(c) } };
}
const ctx = (args) => ({ getNodeParameter: (k, i, d) => args[k] ?? d });
test('all push codes selectable and signed plain is not a companion send mode', () => {
	const fields = new MeshCore().description.properties;
	assert.deepEqual(
		fields.find((p) => p.name === 'pushCode').options.map((p) => p.value),
		Array.from({ length: 17 }, (_, i) => 128 + i),
	);
	assert.deepEqual(
		fields.find((p) => p.name === 'txtType').options.map((p) => p.value),
		[0, 1, 3],
	);
});
test('signed contacts separate author bytes from UTF-8 on both serial versions', async () => {
	const { c } = fixture();
	for (const v3 of [false, true]) {
		const reply = new Promise((resolve) => c.once(7, resolve));
		c.onFrameReceived(
			Uint8Array.of(
				...(v3 ? [16, 252, 0, 0] : [7]),
				1,
				2,
				3,
				4,
				5,
				6,
				255,
				2,
				42,
				0,
				0,
				0,
				0,
				255,
				1,
				2,
				...Buffer.from('Привет'),
			),
		);
		const msg = await reply;
		assert.equal(msg.senderPrefix, '00ff0102');
		assert.equal(msg.text, 'Привет');
		assert.equal(msg.snr, v3 ? -1 : null);
	}
	assert.throws(() => composeDirectTextPlaintext('x', 0, 2, 0), /4 bytes/);
});
test('direct channel command packs widths and rejects partial hops before transmission', async () => {
	const { conn, frames } = fixture();
	const send = (size, path) =>
		operations['channel:sendData'](
			conn,
			ctx({
				routing: 'direct',
				routeHashSize: size,
				path,
				dataType: 42,
				payload: 'aa',
				channelIdx: 2,
			}),
			0,
		);
	for (const size of [1, 2, 3]) {
		const path = 'ab'.repeat(2 * size);
		await send(size, path);
		assert.equal(
			frames.at(-1).toString('hex'),
			'3e02' + ['02', '42', '82'][size - 1] + path + '2a00aa',
		);
		assert.deepEqual(decodeOutPathLen(frames.at(-1).readInt8(2)), {
			hops: 2,
			hashSize: size,
			bytes: 2 * size,
		});
	}
	assert.equal(encodePathLen(32, 2), 96);
	await assert.rejects(send(3, '0102'));
	await assert.rejects(send(3, 'aa'.repeat(66)));
	assert.equal(frames.length, 3);
});
test('incremental empty page retains cursor and default getAll stays a row list', async () => {
	const { c, conn, frames } = fixture();
	c.sendToRadioFrame = async (b) => {
		frames.push(Buffer.from(b));
		c.onFrameReceived(Uint8Array.of(4, 0, 0, 0, 0));
	};
	assert.deepEqual(
		await operations['contact:getAll'](conn, ctx({ incremental: true, since: 1234 }), 0),
		{ contacts: [], mostRecentLastmod: 1234 },
	);
	assert.equal(frames[0].toString('hex'), '04d2040000');
	assert.deepEqual(await operations['contact:getAll'](conn, ctx({}), 0), []);
	assert.equal(frames[1].toString('hex'), '04');
});
test('neighbours forward inner timeout, preserve sub-dB SNR and reject truncated entries', async () => {
	const { c } = fixture();
	c.sendBinaryRequest = async (key, data, extra) => {
		assert.equal(extra, 4567);
		assert.equal(data.subarray(0, 7).toString('hex'), '06000301020304');
		return Buffer.from('07000100aabbccdd2a000000f9', 'hex');
	};
	const r = await c.getNeighbours(Buffer.alloc(32), 3, 513, 3, 4, 4567);
	assert.equal(r.neighbours[0].snr, -1.75);
	assert.equal(r.neighbours[0].heardSecondsAgo, 42);
	assert.equal(r.totalNeighboursCount, 7);
	assert.throws(
		() =>
			decodeBinaryResponse(Buffer.from('06000301020304', 'hex'), Buffer.from('01000100', 'hex')),
		/Truncated/,
	);
	assert.equal(decodeBinaryResponse(Buffer.from([255]), Buffer.alloc(0)), null);
});
test('sensor history respects firmware signed and scaled values, padding and unknown data', () => {
	const b = Buffer.from('010000000167fff6001400050268019001f401ae0000', 'hex');
	assert.deepEqual(parseSensorHistory(b), {
		timestamp: 1,
		readings: [
			{ channel: 1, type: 103, min: -1, max: 2, avg: 0.5 },
			{ channel: 2, type: 104, min: 40, max: 50, avg: 43 },
		],
	});
	assert.equal(parseSensorHistory(Buffer.from('01000000017401', 'hex')).unparsedHex, '017401');
	assert.throws(() => parseSensorHistory(Buffer.alloc(3)), /timestamp/);
});
