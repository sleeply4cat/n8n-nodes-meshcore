import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startLab } from './bridge.mjs';
async function sample(root) {
	const require = createRequire(new URL(root + '/dist/nodes/index.js', import.meta.url));
	const { MeshCore } = require('./MeshCore/MeshCore.node');
	const { MeshCoreTrigger } = require('./MeshCoreTrigger/MeshCoreTrigger.node');
	const { MeshCoreTcpApi } = require('../credentials/MeshCoreTcpApi.credentials');
	const cm = require('./shared/ConnectionManager').ConnectionManager;
	const node = new MeshCore(),
		trigger = new MeshCoreTrigger(),
		cred = new MeshCoreTcpApi();
	const props = node.description.properties;
	const names = [
		node.description.name,
		trigger.description.name,
		cred.name,
		...cred.properties.map((p) => p.name),
		...props
			.filter((p) => p.name === 'operation')
			.flatMap((p) => p.options.map((o) => p.displayOptions.show.resource[0] + '.' + o.value)),
		...props.map((p) => 'param.' + p.name),
		...trigger.description.properties
			.find((p) => p.name === 'events')
			.options.map((e) => 'trigger.' + e.value),
	];
	const lab = await startLab();
	const credentials = { host: '127.0.0.1', port: lab.port };
	const c = await cm.acquire(credentials);
	const run = async (resource, operation, args = {}) => {
		const params = { resource, operation, ...args };
		const [items] = await node.execute.call({
			getCredentials: async () => credentials,
			getInputData: () => [{ json: {} }],
			getNode: () => ({ name: 'meshCore' }),
			getNodeParameter: (k, i, d) => params[k] ?? d,
			continueOnFail: () => false,
		});
		return items.map((x) => x.json);
	};
	try {
		const rows = {};
		for (const [r, o, args] of [
			['device', 'getDeviceTime'],
			['device', 'getSelfInfo'],
			['device', 'getBatteryVoltage'],
			['contact', 'getAll'],
			['contact', 'getByKey', { publicKey: lab.key }],
			['utilities', 'encodeRawCustom', { encodePayload: '11223344' }],
		]) {
			const result = await run(r, o, args);
			assert.equal(result.length, 1);
			rows[r + '.' + o] = Object.keys(result[0]).sort();
		}
		const Radio = require('./shared/vendor/meshcore-tcp.js').default;
		const radio = new Radio('127.0.0.1', 0);
		const received = new Promise((resolve) => radio.once(7, resolve));
		radio.onFrameReceived(
			Uint8Array.of(7, 1, 2, 3, 4, 5, 6, 255, 2, 1, 0, 0, 0, 65, 66, 67, 68, 104, 105),
		);
		const signed = await Promise.race([
			received,
			new Promise((_, reject) => setTimeout(() => reject(Error('Missing signed message')), 1000)),
		]);
		console.log(
			root,
			'default workflows OK, signed text',
			signed.text,
			'prefix',
			signed.senderPrefix ?? 'absent',
		);
		return { names, rows, signed };
	} finally {
		cm.release(c);
		lab.close();
	}
}
const current = await sample('../..');
assert.equal(current.signed.text, 'hi');
assert.equal(current.signed.senderPrefix, '41424344');
for (const path of process.argv.slice(2)) {
	const old = await sample(path);
	assert.deepEqual(
		old.names.filter((n) => !current.names.includes(n)),
		[],
	);
	for (const [key, fields] of Object.entries(old.rows)) {
		assert.deepEqual(
			fields.filter((f) => !current.rows[key].includes(f)),
			[],
			key,
		);
	}
}
