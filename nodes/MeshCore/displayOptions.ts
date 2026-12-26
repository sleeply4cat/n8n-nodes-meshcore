import type { INodeProperties } from 'n8n-workflow';

/** displayOptions helper: show a property for a resource + set of operations. */
export const showFor = (
	resource: string,
	operations: string[],
): INodeProperties['displayOptions'] => ({
	show: { resource: [resource], operation: operations },
});

/** displayOptions helper for a field shared across resources (operation names are unique). */
export const showForAny = (
	resources: string[],
	operations: string[],
): INodeProperties['displayOptions'] => ({
	show: { resource: resources, operation: operations },
});
