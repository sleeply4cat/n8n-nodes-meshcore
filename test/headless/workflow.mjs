import assert from 'node:assert/strict';
import { versions } from './bridge.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const [, , base, container] = process.argv;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(container, /^meshcore-dev-[\d.]+-\d+$/);
let cookie = '';
async function request(path, body) {
	const response = await fetch(base + path, {
		method: body ? 'POST' : 'GET',
		headers: { cookie, 'content-type': 'application/json', origin: base },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(20000),
	});
	if (path === '/rest/login')
		cookie = response.headers
			.getSetCookie()
			.map((s) => s.split(';')[0])
			.join('; ');
	const text = await response.text();
	assert.ok(response.ok, path + ' ' + text.slice(0, 300));
	const result = JSON.parse(text);
	return result.data ?? result;
}
await request('/rest/login', {
	emailOrLdapLoginId: 'test@meshcore.local',
	password: 'Meshcore123',
});
execFileSync('docker', [
	'exec',
	container,
	'mkdir',
	'-p',
	...versions.map((v) => '/tmp/lab/build/' + v),
]);
for (const file of [
	'serve.mjs',
	'bridge.mjs',
	'features.mjs',
	'contracts.mjs',
	'output-contract.json',
	'build/1.19.0/sensor',
	...versions.flatMap((v) => ['build/' + v + '/companion', 'build/' + v + '/repeater']),
]) {
	execFileSync('docker', [
		'cp',
		fileURLToPath(new URL(file, import.meta.url)),
		container + ':/tmp/lab/' + file,
	]);
}
// Run the installed npm payload with this host's Node and n8n-workflow before the real workflow.
const installed = '/home/node/.n8n/nodes/node_modules/n8n-nodes-meshcore';
const results = await Promise.all(
	versions.map(
		(version) =>
			new Promise((resolve, reject) => {
				const child = spawn(
					'docker',
					['exec', container, 'node', '/tmp/lab/features.mjs', installed, version, version],
					{ stdio: 'inherit' },
				);
				child.on('error', reject);
				child.on('exit', (code) => resolve({ version, code }));
			}),
	),
);
for (const { version, code } of results)
	assert.equal(code, 0, version + ' installed package acceptance');
execFileSync('docker', ['exec', container, 'node', '/tmp/lab/contracts.mjs'], { stdio: 'inherit' });
const proc = spawn(
	'docker',
	['exec', '-i', container, 'node', '/tmp/lab/serve.mjs', '0', '--allow'],
	{
		stdio: ['pipe', 'pipe', 'inherit'],
	},
);
const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
async function read() {
	const { value, done } = await lines.next();
	assert.ok(!done, 'lab exited');
	return JSON.parse(value);
}
const watchdog = setTimeout(() => proc.kill(), 65000);
try {
	const { host, port, key } = await read();
	const type = 'meshCoreTcpApi';
	const credential = await request('/rest/credentials', {
		name: 'Lab',
		type,
		data: { host, port },
	});
	const credentials = { [type]: { id: credential.id, name: credential.name } };
	const workflow = await request('/rest/workflows', {
		name: 'Native MeshCore lab',
		nodes: [
			{
				id: crypto.randomUUID(),
				name: 'Sensor',
				type: 'n8n-nodes-meshcore.meshCoreTrigger',
				typeVersion: 1,
				position: [0, 0],
				credentials,
				parameters: {
					events: ['telemetryPush'],
					pushTag: 4026531841,
					manageSubscription: true,
					repeaterPublicKey: key,
					durationSeconds: 3600,
					minimumDeltas: '0174000a',
				},
			},
			{
				id: crypto.randomUUID(),
				name: 'Clock',
				type: 'n8n-nodes-meshcore.meshCore',
				typeVersion: 1,
				position: [300, 0],
				credentials,
				parameters: { resource: 'device', operation: 'getDeviceTime' },
			},
		],
		connections: { Sensor: { main: [[{ node: 'Clock', type: 'main', index: 0 }]] } },
		settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all' },
	});
	await request('/rest/workflows/' + workflow.id + '/activate', { versionId: workflow.versionId });
	// Activation may return before the trigger has finished subscribing.
	for (let i = 0; i < 80; ++i) {
		proc.stdin.write('stats\n');
		const counts = await read();
		if (counts[1] > 0) {
			assert.deepEqual(counts, [2, 1]);
			break;
		}
		if (i === 79) throw Error('No radio subscription after activation');
		await wait(250);
	}
	for (const [voltage, tx] of [
		[400, 2],
		[405, 3],
		[420, 4],
	]) {
		proc.stdin.write('sample ' + voltage + '\n');
		assert.deepEqual(await read(), [2, tx]);
		await wait(500);
	}
	let verified = false;
	for (let i = 0; i < 25; i++) {
		const list = await request('/rest/executions?limit=10');
		const runs = list.results.filter(
			(r) => r.workflowId === workflow.id && ['success', 'error', 'crashed'].includes(r.status),
		);
		if (runs.length < 2) {
			await wait(800);
			continue;
		}
		assert.equal(runs.length, 2);
		const values = [];
		for (const run of runs) {
			assert.equal(run.status, 'success');
			const records = JSON.parse((await request('/rest/executions/' + run.id)).data);
			assert.ok(records.some((x) => x?.tag === 4026531841));
			assert.ok(records.some((x) => x?.epochSecs >= 1798000000));
			values.push(records.find((x) => x?.channel === 1 && x.type === 116)?.value);
		}
		assert.deepEqual(values.sort(), [4, 4.2]);
		verified = true;
		console.log('PASS native subscription → Telemetry Push → Get Device Time', values);
		break;
	}
	assert.ok(verified, 'No completed pair of executions');
	const history = await request('/rest/executions?limit=10');
	assert.equal(
		history.results.filter((r) => r.workflowId === workflow.id && r.status === 'success').length,
		2,
	);
} finally {
	clearTimeout(watchdog);
	proc.stdin.end('quit\n');
}
