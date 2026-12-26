import type { INodeProperties } from 'n8n-workflow';
import { showFor } from '../../displayOptions';

export const channelSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['channel'] } },
	default: 'getAll',
	options: [
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete a channel',
			description: 'Clear a channel at an index',
		},
		{
			name: 'Find by Name',
			value: 'findByName',
			action: 'Find a channel by name',
			description: 'Find the first channel with an exact name match',
		},
		{
			name: 'Find by Secret',
			value: 'findBySecret',
			action: 'Find a channel by secret',
			description: 'Find the first channel matching a secret',
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get a channel',
			description: 'Read a single channel by index',
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many channels',
			description: 'List many configured channels',
		},
		{
			name: 'Send Data',
			value: 'sendData',
			action: 'Send channel data',
			description: 'Send a binary datagram to a channel',
		},
		{
			name: 'Set',
			value: 'set',
			action: 'Set a channel',
			description: 'Create or update a channel at an index',
		},
	],
};

export const secretFields: INodeProperties[] = [
	// channel secret (hex)
	{
		displayName: 'Secret',
		name: 'secret',
		type: 'string',
		typeOptions: { password: true },
		default: '',
		required: true,
		description: 'Channel secret as hex (16 bytes)',
		displayOptions: showFor('channel', ['set', 'findBySecret']),
	},
];

export const routingFields: INodeProperties[] = [
	{
		displayName: 'Route Hash Size',
		name: 'routeHashSize',
		type: 'options',
		default: 1,
		options: [
			{ name: '1 Byte per Hop', value: 1 },
			{ name: '2 Bytes per Hop', value: 2 },
			{ name: '3 Bytes per Hop', value: 3 },
		],
		displayOptions: {
			show: { resource: ['channel'], operation: ['sendData'], routing: ['direct'] },
		},
	},
	{
		displayName: 'Routing',
		name: 'routing',
		type: 'options',
		default: 'flood',
		description: 'How to route the datagram into the channel',
		options: [
			{
				name: 'Flood',
				value: 'flood',
				description: 'Broadcast across the mesh (applies the device flood scope, if set)',
			},
			{ name: 'Direct', value: 'direct', description: 'Send along a specific repeater path' },
		],
		displayOptions: showFor('channel', ['sendData']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		default: '',
		description: 'Route bytes as hex using the selected hash size. Empty sends zero-hop direct.',
		displayOptions: {
			show: { resource: ['channel'], operation: ['sendData'], routing: ['direct'] },
		},
	},
	{
		displayName: 'Data Type',
		name: 'dataType',
		typeOptions: { minValue: 1, maxValue: 65535, numberPrecision: 0 },
		type: 'number',
		default: 65535,
		required: true,
		description:
			'Application data type tag (uint16) passed through to receivers. 0 is reserved/rejected; 65535 (0xFFFF) is the developer namespace.',
		displayOptions: showFor('channel', ['sendData']),
	},
	{
		displayName: 'Payload',
		name: 'payload',
		type: 'string',
		default: '',
		required: true,
		description: 'Datagram payload as hex',
		displayOptions: showFor('channel', ['sendData']),
	},
];
