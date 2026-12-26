import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { startLab, versions } from './bridge.mjs';
import { ConnectionManager } from '../../dist/nodes/shared/ConnectionManager.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { startSubscriptions } from '../../dist/nodes/MeshCoreTrigger/events.js';

async function exercise(companion, repeater) {
	const result = { companion, repeater, passed: [], failed: [] };
	const lab = await startLab(0, { companion, repeater });
	let conn,
		off = [];
	const action = (name, args = {}) =>
		operations[name](
			conn,
			{
				getNodeParameter: (k) =>
					({
						contactPublicKey: lab.key,
						publicKey: lab.key,
						extraTimeoutMs: 300,
						...args,
					})[k],
			},
			0,
		);
	async function check(name, fn) {
		try {
			await fn();
			result.passed.push(name);
		} catch (e) {
			result.failed.push({ name, message: e.message });
		}
	}
	try {
		conn = await ConnectionManager.acquire({ host: '127.0.0.1', port: lab.port });
		const modern = versions.indexOf(companion) >= 2;
		await check('device-info', async () => {
			const info = await action('device:getDeviceInfo');
			assert.equal(info.firmwareVersion, 'v' + companion);
			assert.equal(info.firmwareVer, modern ? 14 : 13);
		});
		await check('self', async () =>
			assert.equal((await action('device:getSelfInfo')).publicKey, lab.self),
		);
		await check('clock', async () =>
			assert.ok((await action('device:getDeviceTime')).epochSecs >= 1798000000),
		);
		await check('battery', async () =>
			assert.equal((await action('device:getBatteryVoltage')).batteryMilliVolts, 4000),
		);
		await check('local-telemetry', async () =>
			assert.equal((await action('device:getSelfTelemetry')).telemetry[0].value, 4),
		);
		await check('discovery', async () => {
			const [rep] = await action('contact:getAll');
			assert.equal(rep.publicKey, lab.key);
			assert.equal(rep.type, 2);
		});
		await check('contact-by-key', async () =>
			assert.equal((await action('contact:getByKey')).publicKey, lab.key),
		);
		await check('rename', async () => {
			await action('device:setAdvertName', { name: 'lab-client' });
			assert.equal((await action('device:getSelfInfo')).name, 'lab-client');
		});
		await check(modern ? 'local-cli' : 'old-cli-rejected', async () => {
			const call = action('device:runCliCommand', { localCommand: 'ver' });
			if (modern) assert.ok((await call).reply.includes('v' + companion));
			else await assert.rejects(call, /unsupported|error code 1|ERR_CODE_UNSUPPORTED_CMD/i);
		});
		const pushes = [];
		off = startSubscriptions(
			conn,
			['loginSuccess', 'statusResponse', 'binaryResponse', 'telemetryPush'],
			(name, data) => pushes.push({ name, data }),
			0xf0000001,
		);
		await check('login-flood', async () => {
			const reply = await action('repeater:login', { password: 'lab-only' });
			assert.equal(reply.role, 'admin');
			assert.equal(reply.publicKeyPrefix, lab.key.slice(0, 12));
			assert.ok(
				lab.trace.some((p) => p.from === 'companion' && p.mode === 'flood' && p.type === 7),
			);
			assert.ok(pushes.some((p) => p.name === 'loginSuccess'));
		});
		await check('acl-direct', async () => {
			const reply = await action('repeater:getAccessLevel');
			assert.equal(reply.role, 'admin');
			assert.equal(reply.publicKeyPrefix, lab.self.slice(0, 12));
			assert.ok(
				lab.trace.some((p) => p.from === 'companion' && p.mode === 'direct' && p.type === 0),
			);
			assert.ok(pushes.some((p) => p.name === 'binaryResponse'));
		});
		await check('remote-cli', async () => {
			const r = await action('repeater:sendCliCommand', { command: 'ver', replyTimeoutMs: 3000 });
			assert.equal(r.replied, true);
			assert.equal(r.response.publicKeyPrefix, lab.key.slice(0, 12));
			assert.ok(r.response.text.includes('v' + repeater));
		});
		await check('no-keepalive', async () =>
			assert.equal((await action('repeater:hasConnection')).connected, false),
		);
		await check('remote-version', async () =>
			assert.equal((await action('repeater:getOwnerInfo')).firmwareVersion, 'v' + repeater),
		);
		await check('status', async () => {
			const r = await action('repeater:getStatus');
			assert.equal(r.batteryMilliVolts, 4000);
			assert.ok(pushes.some((p) => p.name === 'statusResponse'));
		});
		await check('remote-telemetry', async () =>
			assert.equal((await action('diagnostics:getTelemetry')).telemetry[0].value, 4),
		);
		await check('advert-update', async () => {
			await lab.run('advert');
			const list = await action('contact:getAll');
			assert.equal(list.length, 1);
			assert.equal(list[0].publicKey, lab.key);
		});
		await check('reset-flood', async () => {
			await action('contact:resetPath');
			const start = lab.trace.length;
			const r = await action('repeater:getStatus');
			assert.equal(r.publicKeyPrefix, lab.key.slice(0, 12));
			assert.equal(lab.trace[start].mode, 'flood');
		});
		if (repeater === '1.19.0') {
			await check(modern ? 'push-delivery' : 'legacy-push-filter', async () => {
				const r = await action('repeater:subscribeTelemetry', {
					durationSeconds: 3600,
					minimumDeltas: '0174000a',
					pushTag: 0xf0000001,
				});
				assert.equal(r.subscribed, true);
				const start = lab.trace.length;
				await lab.run('sample 410');
				await wait(80);
				assert.ok(lab.trace.slice(start).some((p) => p.from === 'repeater' && p.type === 1));
				assert.deepEqual(
					pushes.filter((p) => p.name === 'telemetryPush').map((p) => p.data.telemetry[0].value),
					modern ? [4.1] : [],
				);
				assert.equal((await action('repeater:unsubscribeTelemetry')).subscribed, false);
			});
		}
	} finally {
		off.forEach((fn) => fn());
		if (conn) ConnectionManager.release(conn);
		lab.close();
	}
	console.log(companion, repeater, result.passed.length, 'passed', result.failed.length, 'failed');
	return result;
}
const pairs = versions
	.flatMap((c) => versions.map((r) => [c, r]))
	.filter(
		([c, r]) =>
			(!process.argv[2] || process.argv[2] === c) && (!process.argv[3] || process.argv[3] === r),
	);
assert.ok(pairs.length, 'Unknown version pair');
const results = [];
while (pairs.length)
	results.push(...(await Promise.all(pairs.splice(0, 4).map((p) => exercise(...p)))));
await writeFile(
	new URL('./build/results.json', import.meta.url),
	JSON.stringify(results, null, 2) + '\n',
);
console.log(
	'Checks:',
	results.reduce((n, r) => n + r.passed.length, 0),
	'passed,',
	results.reduce((n, r) => n + r.failed.length, 0),
	'failed',
);
if (results.some((r) => r.failed.length)) process.exitCode = 1;
