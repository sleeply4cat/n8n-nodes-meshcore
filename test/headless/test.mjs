import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { startLab } from './bridge.mjs';
import { ConnectionManager } from '../../dist/nodes/shared/ConnectionManager.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { startSubscriptions } from '../../dist/nodes/MeshCoreTrigger/events.js';

const lab = await startLab(0, { allow: true });
let conn,
	off = [];
try {
	conn = await ConnectionManager.acquire({ host: '127.0.0.1', port: lab.port });
	const values = [];
	const params = {
		contactPublicKey: lab.key,
		pushTag: 0xf0000001,
		minimumDeltas: '0174000a',
		durationSeconds: 7200,
		extraTimeoutMs: 100,
	};
	const action = (name) => operations[name](conn, { getNodeParameter: (k) => params[k] }, 0);
	off = startSubscriptions(
		conn,
		['telemetryPush'],
		(event, payload) => {
			values.push(payload.telemetry[0].value);
		},
		params.pushTag,
	);
	const subscribe = () => action('repeater:subscribeTelemetry');
	const sample = async (voltage) => {
		const start = lab.trace.length;
		await lab.run('sample ' + voltage);
		await wait(60);
		return lab.trace.slice(start).filter((p) => p.from === 'repeater' && p.type === 1).length;
	};
	assert.equal((await action('device:getDeviceTime')).epochSecs, 1798000004);
	assert.deepEqual(await subscribe(), {
		subscribed: true,
		pushTag: params.pushTag,
		durationSeconds: 3600,
		scopeName: 'lab',
	});
	assert.deepEqual(await sample(400), 1);
	assert.deepEqual(await sample(405), 0);
	assert.deepEqual(await sample(420), 1);
	assert.deepEqual(values, [4, 4.2]);
	console.log('PASS 7200 → 3600 s, 4.00 → 4.05 → 4.20 V:', values);
	assert.deepEqual(await action('repeater:unsubscribeTelemetry'), { subscribed: false });
	assert.deepEqual(await sample(380), 0);
	assert.equal(values.length, 2);
	params.durationSeconds = 90;
	await subscribe();
	await sample(390);
	await sample(360);
	assert.deepEqual(values, [4, 4.2, 3.9]);
	console.log('PASS unsubscribe and expiry');
	await lab.run('drop');
	await assert.rejects(subscribe(), /no reply arrived/);
	assert.equal((await subscribe()).subscribed, true);
	console.log('PASS lost packet, timeout and successful next request');
} finally {
	for (const stop of off) stop();
	if (conn) ConnectionManager.release(conn);
	lab.close();
}
