import type { INodeProperties } from 'n8n-workflow';
import { tagField, subscriptionFields } from '../../../shared/telemetrySubscription';
import { showFor } from '../../displayOptions';

export const repeaterSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['repeater'] } },
	default: 'login',
	options: [
		{
			name: 'Get Access Level',
			value: 'getAccessLevel',
			action: 'Get companion access level',
			description: 'Match the companion against the remote access list (requires admin access)',
		},
		{
			name: 'Get Access List',
			value: 'getAccessList',
			action: 'Get a node access list',
			description:
				'List the clients a repeater or room server knows, with their roles (needs admin)',
		},
		{
			name: 'Get Avg Min Max',
			value: 'getAvgMinMax',
			action: 'Get sensor averages',
			description: 'Ask a sensor node for averaged/min/max readings over a time window',
		},
		{
			name: 'Get Neighbours',
			value: 'getNeighbours',
			action: 'Get repeater neighbours',
			description: 'List neighbours a repeater hears, with SNR and age (firmware v1.9.0+)',
		},
		{
			name: 'Get Owner Info',
			value: 'getOwnerInfo',
			action: 'Get node owner info',
			description: "Read a repeater's firmware version, node name and owner text",
		},
		{
			name: 'Get Status',
			value: 'getStatus',
			action: 'Get status from a node',
			description:
				'Uptime, packet and duplicate counters, airtime and battery from a repeater, room server or sensor',
		},
		{
			name: 'Has Connection',
			value: 'hasConnection',
			action: 'Check repeater connection',
			description: 'Check whether there is an active connection to a node',
		},
		{
			name: 'Login',
			value: 'login',
			action: 'Log in to a repeater',
			description: 'Authenticate to a repeater/room server',
		},
		{
			name: 'Logout',
			value: 'logout',
			action: 'Log out of a repeater',
			description: 'End the connection/session to a node',
		},
		{
			name: 'Send Anonymous Request',
			value: 'sendAnonReq',
			action: 'Send an anonymous request',
			description: 'Send an anonymous request to a contact',
		},
		{
			name: 'Send CLI Command',
			value: 'sendCliCommand',
			action: 'Send a CLI command',
			description: 'Send a CLI command to a repeater/room and wait for the response (log in first)',
		},
		{
			name: 'Send Control Data',
			value: 'sendControlData',
			action: 'Send control data',
			description: 'Send a zero-hop control datagram',
		},
		{
			name: 'Subscribe Telemetry',
			value: 'subscribeTelemetry',
			action: 'Subscribe to telemetry',
			description:
				'Request threshold-based telemetry on MeshCore 1.19+ (requires read access and a region)',
		},
		{
			name: 'Unsubscribe Telemetry',
			value: 'unsubscribeTelemetry',
			action: 'Unsubscribe from telemetry',
			description: 'Cancel the subscription for this companion on the repeater',
		},
	],
};

export const passwordFields: INodeProperties[] = [
	// repeater password
	{
		displayName: 'Password',
		name: 'password',
		type: 'string',
		typeOptions: { password: true },
		default: '',
		required: true,
		description: 'Repeater/room login password',
		displayOptions: showFor('repeater', ['login']),
	},
];

export const repeaterQueryFields: INodeProperties[] = [
	{
		displayName: 'Decode History',
		name: 'decodeHistory',
		type: 'boolean',
		default: false,
		description:
			'Whether to include timestamp and per-channel minimum, maximum and average alongside raw bytes',
		displayOptions: showFor('repeater', ['getAvgMinMax']),
	},
	...[tagField, ...subscriptionFields].map((field) => ({
		...field,
		displayOptions: showFor('repeater', ['subscribeTelemetry']),
	})),
	{
		displayName: 'Start Seconds Ago',
		name: 'startSecsAgo',
		type: 'number',
		default: 3600,
		description: 'Beginning of the window to summarise, counted back from now',
		displayOptions: showFor('repeater', ['getAvgMinMax']),
	},
	{
		displayName: 'End Seconds Ago',
		name: 'endSecsAgo',
		type: 'number',
		default: 0,
		description: 'End of the window to summarise, counted back from now. 0 means up to now.',
		displayOptions: showFor('repeater', ['getAvgMinMax']),
	},
	{
		displayName: 'Count',
		name: 'count',
		type: 'number',
		default: 10,
		description: 'How many neighbours to fetch',
		displayOptions: showFor('repeater', ['getNeighbours']),
	},
	{
		displayName: 'Offset',
		name: 'offset',
		type: 'number',
		default: 0,
		description: 'Result offset for pagination',
		displayOptions: showFor('repeater', ['getNeighbours']),
	},
	{
		displayName: 'Order By',
		name: 'orderBy',
		type: 'options',
		default: 0,
		options: [
			{ name: 'Newest to Oldest', value: 0 },
			{ name: 'Oldest to Newest', value: 1 },
			{ name: 'Strongest to Weakest', value: 2 },
			{ name: 'Weakest to Strongest', value: 3 },
		],
		displayOptions: showFor('repeater', ['getNeighbours']),
	},
	{
		displayName: 'Public Key Prefix Length',
		name: 'publicKeyPrefixLength',
		type: 'number',
		default: 8,
		description: 'Number of public key prefix bytes to return per neighbour',
		displayOptions: showFor('repeater', ['getNeighbours']),
	},
];

export const controlDataFields: INodeProperties[] = [
	{
		displayName: 'Control Data',
		name: 'controlData',
		type: 'string',
		default: '',
		required: true,
		description: 'Control datagram bytes as hex (first byte must have bit 0x80 set)',
		displayOptions: showFor('repeater', ['sendControlData']),
	},
];

export const commandFields: INodeProperties[] = [
	{
		displayName: 'CLI Command',
		name: 'command',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. reboot',
		description: 'CLI command text to send to the repeater/room',
		displayOptions: showFor('repeater', ['sendCliCommand']),
	},
];
