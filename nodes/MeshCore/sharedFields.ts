import type { INodeProperties } from 'n8n-workflow';
import { showForAny } from './displayOptions';

export const contactPublicKeyFields: INodeProperties[] = [
	// public key (hex) shared by message/diagnostics/repeater
	{
		displayName: 'Contact Public Key',
		name: 'contactPublicKey',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. a1b2c3d4e5f6...',
		description: 'Target public key as hex (first 6 bytes are used for routing)',
		displayOptions: showForAny(
			['message', 'diagnostics', 'repeater'],
			[
				'sendDirect',
				'sendDirectAwaitReply',
				'getStatus',
				'getTelemetry',
				'login',
				'getNeighbours',
				'sendBinaryRequest',
				'sendPathDiscovery',
				'discoverPath',
				'hasConnection',
				'logout',
				'sendAnonReq',
				'sendCliCommand',
				'getAccessList',
				'getAccessLevel',
				'subscribeTelemetry',
				'unsubscribeTelemetry',
				'getOwnerInfo',
				'getAvgMinMax',
			],
		),
	},
];

export const nameFields: INodeProperties[] = [
	// name (advert name / contact name / channel name)
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		default: '',
		required: true,
		description: 'Name value',
		displayOptions: showForAny(
			['device', 'contact', 'channel'],
			['setAdvertName', 'findByName', 'set', 'addOrUpdate'],
		),
	},
];

export const channelIdxFields: INodeProperties[] = [
	// channel index
	{
		displayName: 'Channel Index',
		name: 'channelIdx',
		typeOptions: { minValue: 0, maxValue: 255, numberPrecision: 0 },
		type: 'number',
		default: 0,
		required: true,
		description: 'Zero-based channel index',
		displayOptions: showForAny(
			['message', 'channel'],
			['sendChannel', 'sendChannelWithNickname', 'get', 'set', 'delete', 'sendData'],
		),
	},
];

export const locationFields: INodeProperties[] = [
	{
		displayName: 'Latitude',
		name: 'latitude',
		type: 'number',
		default: 0,
		required: true,
		displayOptions: showForAny(['device', 'contact'], ['setAdvertLatLong', 'addOrUpdate']),
	},
	{
		displayName: 'Longitude',
		name: 'longitude',
		type: 'number',
		default: 0,
		required: true,
		displayOptions: showForAny(['device', 'contact'], ['setAdvertLatLong', 'addOrUpdate']),
	},
];

export const requestDataFields: INodeProperties[] = [
	{
		displayName: 'Request Data',
		name: 'requestData',
		type: 'string',
		default: '',
		required: true,
		description: 'Binary request bytes as hex (first byte is the request type)',
		displayOptions: showForAny(['diagnostics', 'repeater'], ['sendBinaryRequest', 'sendAnonReq']),
	},
];

export const extraTimeoutMsFields: INodeProperties[] = [
	{
		displayName: 'Extra Timeout (Ms)',
		name: 'extraTimeoutMs',
		type: 'number',
		default: 5000,
		description:
			"Extra time to wait on top of the device's own airtime estimate. That estimate is computed for the outbound packet, but a trace grows a hash and an SNR byte at every hop, so the reply takes longer than it predicts — raise this on long or slow paths.",
		displayOptions: showForAny(
			['diagnostics', 'repeater'],
			[
				'tracePath',
				'sendBinaryRequest',
				'getStatus',
				'getTelemetry',
				'getNeighbours',
				'getAccessList',
				'getAccessLevel',
				'subscribeTelemetry',
				'unsubscribeTelemetry',
				'getOwnerInfo',
				'getAvgMinMax',
			],
		),
	},
];

export const replyTimeoutMsFields: INodeProperties[] = [
	{
		displayName: 'Reply Timeout (Ms)',
		name: 'replyTimeoutMs',
		type: 'number',
		default: 30000,
		description: 'How long to wait for a reply',
		displayOptions: showForAny(['message', 'repeater'], ['sendDirectAwaitReply', 'sendCliCommand']),
	},
];
