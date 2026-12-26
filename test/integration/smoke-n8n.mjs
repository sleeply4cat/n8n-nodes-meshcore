// Run only against a disposable dev-n8n.sh container.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

if (process.env.NODE_TEST_CONTEXT) process.exit(0);
const [, , base, container] = process.argv;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(container, /^meshcore-dev-[\d.]+-\d+$/);
let cookie = '';
async function request(path, body) {
	const response = await fetch(base + path, {
		method: body ? 'POST' : 'GET',
		headers: { cookie, 'content-type': 'application/json', origin: base },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(30000),
	});
	if (path === '/rest/login')
		cookie = response.headers
			.getSetCookie()
			.map((s) => s.split(';')[0])
			.join('; ');
	const text = await response.text();
	assert.ok(response.ok, path + ' ' + response.status + ' ' + text.slice(0, 400));
	const json = JSON.parse(text);
	return json.data ?? json;
}
await request('/rest/login', {
	emailOrLdapLoginId: 'test@meshcore.local',
	password: 'Meshcore123',
});
// n8n can expose a partially written node catalog just after readiness.
async function loadCatalog() {
	for (let attempt = 1; ; attempt++) {
		try {
			return await request('/types/nodes.json');
		} catch (error) {
			if (!(error instanceof SyntaxError) || attempt >= 5) throw error;
			console.warn('Incomplete n8n catalog, retrying', attempt);
			await wait(1000);
		}
	}
}
const nodes = await loadCatalog();
for (const name of ['n8n-nodes-meshcore.meshCore', 'n8n-nodes-meshcore.meshCoreTrigger']) {
	assert.ok(
		nodes.some((n) => n.name === name),
		name,
	);
}
const docker = (...args) => execFileSync('docker', ['exec', ...args], { encoding: 'utf8' });
const mux = process.env.MESHCORE_TEST_MUX === '1';
async function waitForMarker(name) {
	for (let i = 0; i < 80; i++) {
		try {
			docker(container, 'test', '-f', '/tmp/' + name);
			return;
		} catch {
			await wait(200);
		}
	}
	throw new Error('Missing companion marker: ' + name);
}
docker('-d', container, 'node', '/tmp/companion.cjs', mux ? '1' : '0');
if (mux) {
	await waitForMarker('mock-listening');
	execFileSync(
		'docker',
		[
			'run',
			'--rm',
			'-d',
			'--name',
			container + '-mux',
			'--network',
			'container:' + container,
			'-v',
			process.cwd() + '/../bridges/muxproxy/meshcore_muxproxy.py:/mux.py:ro',
			'python:3.13-alpine',
			'python',
			'-B',
			'/mux.py',
			'-d',
			'127.0.0.1:5001',
			'-s',
			'127.0.0.1:5000',
		],
		{ timeout: 180000 },
	);
}
await waitForMarker('radio-ready');
const type = 'meshCoreTcpApi';
const data = { host: '127.0.0.1', port: 5000 };
const credential = await request('/rest/credentials', { name: 'Mock radio', type, data });
const result = await request('/rest/credentials/test', {
	credentials: { id: credential.id, name: credential.name, type, data },
});
assert.equal(result.status, 'OK', JSON.stringify(result));
const credentials = { [type]: { id: credential.id, name: credential.name } };
const workflow = await request('/rest/workflows', {
	name: 'MeshCore smoke',
	nodes: [
		{
			id: crypto.randomUUID(),
			name: 'Advert',
			type: 'n8n-nodes-meshcore.meshCoreTrigger',
			typeVersion: 1,
			position: [0, 0],
			parameters: {
				events: ['advert', 'telemetryPush'],
				pushTag: 99,
				manageSubscription: true,
				repeaterPublicKey: '01'.repeat(32),
				durationSeconds: 3600,
				minimumDeltas: '0174000a',
			},
			credentials,
		},
		{
			id: crypto.randomUUID(),
			name: 'Time',
			type: 'n8n-nodes-meshcore.meshCore',
			typeVersion: 1,
			position: [300, 0],
			parameters: { resource: 'device', operation: 'getDeviceTime' },
			credentials,
		},
		{
			id: crypto.randomUUID(),
			name: 'CLI',
			type: 'n8n-nodes-meshcore.meshCore',
			typeVersion: 1,
			position: [600, 0],
			parameters: { resource: 'device', operation: 'runCliCommand', localCommand: 'ver' },
			credentials,
		},
	],
	connections: {
		Time: { main: [[{ node: 'CLI', type: 'main', index: 0 }]] },
		Advert: { main: [[{ node: 'Time', type: 'main', index: 0 }]] },
	},
	settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all' },
});
await request('/rest/workflows/' + workflow.id + '/activate', { versionId: workflow.versionId });
await waitForMarker('subscription-request');
docker(container, 'touch', '/tmp/emit-advert');
if (mux) {
	await waitForMarker('second-client-ok');
	console.log(
		'Second mux client received the advert and read the device clock on the same connection',
	);
}
for (let i = 0; i < 45; i++) {
	await wait(1000);
	const list = await request('/rest/executions?limit=10');
	const runs = list.results.filter(
		(e) => e.workflowId === workflow.id && ['success', 'error', 'crashed'].includes(e.status),
	);
	if (runs.length < 2) continue;
	assert.equal(runs.length, 2);
	const events = [];
	for (const run of runs) {
		assert.equal(run.status, 'success');
		const execution = await request('/rest/executions/' + run.id);
		// n8n stores execution data as a flattened JSON array of objects and references.
		const records = JSON.parse(execution.data);
		if (records.includes('2a'.repeat(32))) events.push('advert');
		if (records.some((item) => item?.tag === 99 && item.timestamp === 23)) {
			assert.ok(records.some((item) => item?.channel === 1 && item.value === 4));
			events.push('telemetryPush');
		}
		assert.ok(records.includes('mock-1.19'), 'local CLI reply');
		assert.ok(
			records.some((item) => item?.epochSecs === 42),
			'device time',
		);
	}
	assert.deepEqual(events.sort(), ['advert', 'telemetryPush']);
	console.log(
		'MeshCore credentials, Advert and Telemetry Push → Get Device Time → Run CLI Command passed',
	);
	process.exit(0);
}
throw new Error('No completed MeshCore execution');
