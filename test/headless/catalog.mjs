import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { MeshCore } from '../../dist/nodes/MeshCore/MeshCore.node.js';
import { MeshCoreTrigger } from '../../dist/nodes/MeshCoreTrigger/MeshCoreTrigger.node.js';
import { versions } from './bridge.mjs';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const results = versions.map((v) => JSON.parse(read('build/' + v + '.json')));
for (const r of results) {
	assert.deepEqual(r.failures, []);
	assert.deepEqual(r.missing, []);
}
const latest = results.at(-1),
	props = new MeshCore().description.properties,
	trigger = new MeshCoreTrigger().description.properties;
const fw = readFileSync(
	(process.env.MC || '../../../upstream/MeshCore') + '/examples/companion_radio/MyMesh.cpp',
	'utf8',
);
const commands = [...fw.matchAll(/^#define CMD_(\w+)\s+(\d+)/gm)].map((m) => [m[2], m[1]]);
const pushes = [...fw.matchAll(/^#define PUSH_CODE_(\w+)\s+(0x\w+)/gm)].map((m) =>
	String(Number(m[2])),
);
const mapped = new Set(),
	emitted = new Set(),
	seen = new Set(),
	out = [];
const code = (s) => '\x60' + s + '\x60';
function parameter(p) {
	const conditions = Object.entries(p.displayOptions?.show ?? {})
		.filter(([k]) => !['resource', 'operation'].includes(k))
		.map(([k, v]) => k + '=' + v.join('/'));
	return (
		code(p.name + (p.required ? '*' : '') + '=' + JSON.stringify(p.default)) +
		(conditions.length ? ' при ' + conditions.join(', ') : '')
	);
}
let resource;
for (const line of read('scenarios.txt').trim().split('\n')) {
	if (!line.includes(' ')) {
		resource = line;
		out.push('', '## ' + resource, '');
		if (resource === 'trigger')
			out.push(
				'Каждый результат содержит поле event. Параметры триггера — ' +
					trigger.map(parameter).join(', ') +
					'. Для telemetryPush задайте отдельный тег для каждого источника. При manageSubscription=true нода продлевает подписку по выданному TTL.',
				'',
			);
		out.push(
			resource === 'trigger'
				? '| Событие | Push | Сценарий | Поля после event | Проверка |'
				: '| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |',
			resource === 'trigger' ? '|---|---|---|---|---|' : '|---|---|---|---|---|---|',
		);
		continue;
	}
	const [cmd, op, ...text] = line.split(' '),
		id = resource + ':' + op;
	assert.ok(!seen.has(id));
	seen.add(id);
	const event = resource === 'trigger';
	const keys = event ? latest.events[op] : latest.outputs[id];
	assert.ok(keys, id);
	const output = keys
		.slice()
		.sort()
		.map((s) => (s ? code(s.replaceAll(',', ', ')) : '—'))
		.join('<br>или ');
	const covered = results
		.filter((r) => (event ? r.events[op] : r.outputs[id]))
		.map((r) => r.version);
	const range = covered.length === results.length ? 'все' : covered.join(', ');
	if (event) {
		emitted.add(cmd);
		out.push(
			'| ' +
				code(op) +
				' | 0x' +
				Number(cmd).toString(16).toUpperCase() +
				' | ' +
				text.join(' ') +
				' | ' +
				output +
				' | ' +
				(op === 'loginFail' ? 'кадр парсера' : range) +
				' |',
		);
	} else {
		for (const c of cmd.split(',')) if (c !== '—') mapped.add(c);
		const fields = props.filter(
			(p) =>
				p.displayOptions?.show?.resource?.includes(resource) &&
				p.displayOptions.show.operation?.includes(op),
		);
		out.push(
			'| ' +
				code(op) +
				' | ' +
				cmd +
				' | ' +
				text.join(' ') +
				' | ' +
				(fields.map(parameter).join('<br>') || '—') +
				' | ' +
				output +
				' | ' +
				(resource === 'utilities' ? 'офлайн' : op === 'getAvgMinMax' ? 'Sensor 1.19.0' : range) +
				' |',
		);
	}
}
assert.deepEqual(
	commands.filter(([n]) => !mapped.has(n)),
	[['24', 'IMPORT_PRIVATE_KEY']],
);
assert.deepEqual([...emitted].sort(), pushes.sort());
for (const selector of props.filter((p) => p.name === 'operation'))
	for (const op of selector.options)
		assert.ok(seen.has(selector.displayOptions.show.resource[0] + ':' + op.value));
for (const opt of trigger.find((p) => p.name === 'events').options)
	assert.ok(seen.has('trigger:' + opt.value));
const criteria = [
	...read('../../ACCEPTANCE.ru.md').matchAll(
		/^\| ([a-zA-Z]+:[a-zA-Z]+) \| ([^|]+) \|$/gm,
	),
].map(([, id]) => id);
assert.deepEqual(
	criteria.sort(),
	[...seen].sort(),
	'Each feature needs exactly one acceptance scenario',
);
for (const r of results) {
	const absent =
		r.version === '1.19.0'
			? []
			: ['repeater:subscribeTelemetry', 'repeater:unsubscribeTelemetry', 'trigger:telemetryPush'];
	if (['1.16.0', '1.17.1'].includes(r.version)) absent.push('device:runCliCommand');
	const covered = [...Object.keys(r.outputs), ...r.acceptedEvents.map((name) => 'trigger:' + name)];
	assert.deepEqual(
		covered.sort(),
		criteria.filter((id) => !absent.includes(id)),
		r.version,
	);
	assert.deepEqual(
		[...r.unsupported].sort(),
		absent.filter((id) => !id.startsWith('trigger:')).sort(),
	);
	console.log(r.version, covered.length, 'accepted,', absent.length, 'expected limitations');
}
const target = new URL('../../FEATURES.ru.md', import.meta.url);
const md = read('guide.md').trimEnd() + '\n' + out.join('\n') + '\n';
if (process.argv.includes('--check'))
	assert.ok(
		readFileSync(target, 'utf8') === md,
		'Regenerate the feature map with node catalog.mjs',
	);
else writeFileSync(target, md);
console.log(seen.size, 'entries,', mapped.size, 'commands,', emitted.size, 'push codes');
