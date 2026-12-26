import type { INodeProperties } from 'n8n-workflow';
import { showFor } from '../../displayOptions';

export const diagnosticsSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['diagnostics'] } },
	default: 'getTelemetry',
	options: [
		{
			name: 'Await Event',
			value: 'awaitEvent',
			action: 'Await a push event',
			description: 'Wait for the next push event of a chosen type',
		},
		{
			name: 'Discover Path',
			value: 'discoverPath',
			action: 'Discover a path',
			description: 'Flood a path-discovery request and wait for the discovered route',
		},
		{
			name: 'Get Telemetry',
			value: 'getTelemetry',
			action: 'Get telemetry from a node',
			description: 'Request telemetry from any node that shares it, including a plain companion',
		},
		{
			name: 'Send Binary Request',
			value: 'sendBinaryRequest',
			action: 'Send a binary request',
			description: 'Send a raw binary request and return the response',
		},
		{
			name: 'Send Path Discovery',
			value: 'sendPathDiscovery',
			action: 'Send a path discovery request',
			description: 'Flood a path-discovery request to a contact (result arrives async)',
		},
		{
			name: 'Send Raw Data',
			value: 'sendRawData',
			action: 'Send raw data',
			description: 'Send a custom payload as a RAW_CUSTOM packet along an explicit route',
		},
		{
			name: 'Send Raw Packet',
			value: 'sendRawPacket',
			action: 'Send a raw packet',
			description: 'Transmit a fully-formed packet you assembled yourself (firmware v1.16.0+)',
		},
		{
			name: 'Trace Path',
			value: 'tracePath',
			action: 'Trace a path',
			description: 'Trace the route to/along a path',
		},
	],
};

export const tracePathFields: INodeProperties[] = [
	{
		displayName: 'Trace Tag',
		name: 'traceTag',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 4294967295 },
		description: 'Set to 0 for an automatically generated tag',
		displayOptions: showFor('diagnostics', ['tracePath']),
	},
	{
		displayName: 'Auth Code',
		name: 'traceAuth',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 4294967295 },
		displayOptions: showFor('diagnostics', ['tracePath']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		default: '',
		required: true,
		description:
			'Route to trace, as hex path-hash bytes — one byte per hop, e.g. "dd4c". Cannot be empty: the firmware requires at least one hop and rejects an empty path.',
		displayOptions: showFor('diagnostics', ['tracePath']),
	},
];

export const rawPacketFields: INodeProperties[] = [
	{
		displayName: 'Decode Response',
		name: 'decodeResponse',
		type: 'boolean',
		default: false,
		description:
			'Whether to decode status, telemetry, sensor history, access list, neighbours or owner info alongside the raw response',
		displayOptions: showFor('diagnostics', ['sendBinaryRequest']),
	},
	{
		displayName: 'Raw Packet',
		name: 'rawPacket',
		type: 'string',
		default: '',
		required: true,
		description:
			'The complete packet as hex: header, transport codes (only if the header sets that bit), the packed path-length byte, the path, then the payload. The device validates it and queues it as-is.',
		displayOptions: showFor('diagnostics', ['sendRawPacket']),
	},
	{
		displayName: 'Priority',
		name: 'priority',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 255 },
		description:
			'Outbound queue priority; lower goes out sooner. The firmware uses 0 for normal traffic, 1 for path packets and 5 for traces.',
		displayOptions: showFor('diagnostics', ['sendRawPacket']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		default: '',
		description:
			"Route as hex path-hash bytes; leave empty to send zero-hop. Only usable on a mesh with 1-byte path hashes — the firmware parses this command's path length inconsistently otherwise, so the node refuses a path on a wider mesh.",
		displayOptions: showFor('diagnostics', ['sendRawData']),
	},
	{
		displayName: 'Raw Data',
		name: 'rawData',
		type: 'string',
		default: '',
		required: true,
		description: 'Payload as hex, at least 4 bytes. The device wraps it in a RAW_CUSTOM packet.',
		displayOptions: showFor('diagnostics', ['sendRawData']),
	},
	{
		displayName: 'Path Hash Size',
		name: 'pathHashSize',
		type: 'options',
		default: 0,
		options: [
			{
				name: 'Auto (From Device)',
				value: 0,
				description: "Use the device's path-hash mode (recommended)",
			},
			{ name: '1 Byte per Hop', value: 1 },
			{ name: '2 Bytes per Hop', value: 2 },
			{ name: '4 Bytes per Hop', value: 4 },
			{ name: '8 Bytes per Hop', value: 8 },
		],
		description:
			'How many bytes each hop takes in the route. It has to match how the route was written: on a 2-byte mesh a route sent as 1-byte hops is read as twice as many wrong hops, and the trace is transmitted but never answered. A trace encodes this size as a power of two, so unlike the mesh path-hash mode it cannot express 3 bytes per hop.',
		displayOptions: showFor('diagnostics', ['tracePath']),
	},
];

export const eventFields: INodeProperties[] = [
	{
		displayName: 'Result Timeout (Ms)',
		name: 'resultTimeoutMs',
		type: 'number',
		default: 30000,
		description: 'How long to wait for the result/event',
		displayOptions: showFor('diagnostics', ['discoverPath', 'awaitEvent']),
	},
	{
		displayName: 'Event',
		name: 'pushCode',
		type: 'options',
		default: 0x82,
		options: [
			{ name: 'Advert', value: 0x80 },
			{ name: 'Path Updated', value: 0x81 },
			{ name: 'Send Confirmed', value: 0x82 },
			{ name: 'Message Waiting', value: 0x83 },
			{ name: 'Raw Data', value: 0x84 },
			{ name: 'Login Success', value: 0x85 },
			{ name: 'Login Failed', value: 0x86 },
			{ name: 'Status Response', value: 0x87 },
			{ name: 'Log RX Data', value: 0x88 },
			{ name: 'Trace Data', value: 0x89 },
			{ name: 'New Advert', value: 0x8a },
			{ name: 'Telemetry Response', value: 0x8b },
			{ name: 'Binary Response', value: 0x8c },
			{ name: 'Path Discovery Response', value: 0x8d },
			{ name: 'Control Data', value: 0x8e },
			{ name: 'Contact Deleted', value: 0x8f },
			{ name: 'Contacts Full', value: 0x90 },
		],
		description: 'Which push event to wait for',
		displayOptions: showFor('diagnostics', ['awaitEvent']),
	},
];
