import type { INodeProperties } from 'n8n-workflow';

export const advertSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['advert'] } },
	default: 'flood',
	options: [
		{ name: 'Send Flood Advert', value: 'flood', action: 'Send a flood advert', description: 'Broadcast a flood advertisement' },
		{ name: 'Send Zero-Hop Advert', value: 'zeroHop', action: 'Send a zero hop advert', description: 'Broadcast a zero-hop advertisement' },
	],
};
