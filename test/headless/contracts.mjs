import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versions } from './bridge.mjs';
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const contract = read('output-contract.json');
for (const version of versions) {
	const { coverage, shapes, failures, missing, unsupported } = read('build/' + version + '.json');
	assert.deepEqual(failures, []);
	assert.deepEqual(missing, []);
	assert.deepEqual(coverage.unread, []);
	assert.deepEqual(coverage.unchanged, []);
	const expected = new Set();
	for (const [op, fields] of Object.entries(contract)) {
		if (unsupported.includes(op) || (op === 'trigger:telemetryPush' && version !== '1.19.0'))
			continue;
		for (const [field, types] of Object.entries(fields)) {
			const key = op + (field === '$' ? '' : '.' + field);
			expected.add(key);
			assert.ok(shapes[key], version + ' missing ' + key);
			for (const type of shapes[key])
				assert.ok(
					types.split('|').includes(type),
					version + ' ' + key + ' expected ' + types + ' got ' + type,
				);
		}
	}
	assert.deepEqual(
		Object.keys(shapes).filter((k) => !expected.has(k)),
		[],
	);
	console.log(
		version,
		coverage.varied + '/' + coverage.possible,
		'action inputs exercised with non-default values,',
		[...expected].filter((k) => k.includes('.') && !k.endsWith('[]')).length,
		'field paths checked',
	);
}
