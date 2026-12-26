import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshCore } from '../../dist/nodes/MeshCore/MeshCore.node.js';
import { operations } from '../../dist/nodes/MeshCore/operations.js';
import { offlineOperations } from '../../dist/nodes/MeshCore/utilities.js';

test('each editor operation has exactly one matching handler, including offline utilities', () => {
	const { properties } = new MeshCore().description;
	const resources = properties.find((p) => p.name === 'resource').options.map((o) => o.value);
	const selectors = properties.filter((p) => p.name === 'operation');
	assert.deepEqual(
		selectors.map((p) => p.displayOptions.show.resource[0]).sort(),
		resources.sort(),
	);
	for (const selector of selectors) {
		const [resource] = selector.displayOptions.show.resource;
		const handlers = resource === 'utilities' ? offlineOperations : operations;
		const keys = selector.options.map((o) => resource + ':' + o.value);
		assert.ok(keys.includes(resource + ':' + selector.default));
		assert.deepEqual(
			keys.sort(),
			Object.keys(handlers)
				.filter((k) => k.startsWith(resource + ':'))
				.sort(),
		);
	}
	for (const key of Object.keys(operations)) {
		assert.ok(resources.includes(key.split(':')[0]) && !key.startsWith('utilities:'));
	}
	assert.ok(Object.keys(offlineOperations).every((key) => key.startsWith('utilities:')));
});
