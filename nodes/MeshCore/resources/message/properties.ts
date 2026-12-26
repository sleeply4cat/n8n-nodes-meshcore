import type { INodeProperties } from 'n8n-workflow';
import { showFor } from '../../displayOptions';

export const messageSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['message'] } },
	default: 'sendDirect',
	options: [
		{
			name: 'Await Delivery',
			value: 'awaitDelivery',
			action: 'Await a delivery confirmation',
			description: 'Wait for the delivery confirmation (ack) of an already-sent message',
		},
		{
			name: 'Get Waiting Messages',
			value: 'getWaiting',
			action: 'Get waiting messages',
			description: 'Drain all messages queued on the device',
		},
		{
			name: 'Send Channel Message',
			value: 'sendChannel',
			action: 'Send a channel message',
			description: 'Send a text message to a channel',
		},
		{
			name: 'Send Channel Message With Custom Nickname',
			value: 'sendChannelWithNickname',
			action: 'Send a channel message with a custom nickname',
			description:
				'Send a channel message under any nickname, by assembling the packet on the host (firmware v1.16.0+)',
		},
		{
			name: 'Send Direct Message',
			value: 'sendDirect',
			action: 'Send a direct message',
			description:
				'Send a text message to a contact by public key; enable Reliable Delivery for retries + delivery confirmation',
		},
		{
			name: 'Send Direct Message and Await Reply',
			value: 'sendDirectAwaitReply',
			action: 'Send a direct message and await reply',
			description: 'Send a direct message and wait for the contact to reply',
		},
		{
			name: 'Sync Next Message',
			value: 'syncNext',
			action: 'Sync the next message',
			description: 'Fetch the next single queued message',
		},
	],
};

export const messageFields: INodeProperties[] = [
	// message body
	{
		displayName: 'Message',
		name: 'message',
		type: 'string',
		typeOptions: { rows: 2 },
		default: '',
		required: true,
		description: 'Text to send',
		displayOptions: showFor('message', [
			'sendDirect',
			'sendChannel',
			'sendChannelWithNickname',
			'sendDirectAwaitReply',
		]),
	},
	{
		displayName: 'Text Type',
		name: 'txtType',
		type: 'options',
		default: 0,
		options: [
			{ name: 'Plain', value: 0 },
			{ name: 'CLI Data', value: 1 },
			{
				name: 'CLI Command',
				value: 3,
				description:
					'Requires Companion protocol 14 or newer. CLI messages do not produce delivery ACKs.',
			},
		],
		description: 'Message text type',
		displayOptions: showFor('message', ['sendDirect', 'sendDirectAwaitReply']),
	},
];

export const nicknameFields: INodeProperties[] = [
	{
		displayName: 'Nickname',
		name: 'nickname',
		type: 'string',
		default: '',
		required: true,
		description:
			"Author shown in the channel. The nickname is only a prefix inside the encrypted text, so anyone can claim any nickname — treat a channel message's author as unverified, both here and on receive.",
		displayOptions: showFor('message', ['sendChannelWithNickname']),
	},
	{
		displayName: 'Priority',
		name: 'priority',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 255 },
		description: 'Outbound queue priority; lower goes out sooner',
		displayOptions: showFor('message', ['sendChannelWithNickname']),
	},
];

export const deliveryFields: INodeProperties[] = [
	{
		displayName: 'Ack Code',
		name: 'ackCode',
		type: 'number',
		default: 0,
		required: true,
		description: 'The expected ack code (from a prior Send Direct Message output)',
		displayOptions: showFor('message', ['awaitDelivery']),
	},
	{
		displayName: 'Reliable Delivery',
		name: 'reliableDelivery',
		type: 'boolean',
		default: false,
		description:
			'Whether to send with delivery retries and confirmation. On Send Direct Message, enabling this turns the node into a reliable-send (path + flood retry phases, throws on non-delivery → red status). On Send Direct Message and Await Reply, it runs the same retry+ack pipeline before listening for the reply. On Send Channel Message and Send Channel Message With Custom Nickname, retries are confirmed by hearing a neighbor retransmit the broadcast on the radio (channels have no per-recipient ack); throws if no retransmission heard.',
		displayOptions: showFor('message', [
			'sendDirect',
			'sendDirectAwaitReply',
			'sendChannel',
			'sendChannelWithNickname',
		]),
	},
	{
		displayName: 'Channel Retries',
		name: 'channelRetries',
		type: 'number',
		default: 3,
		description: 'How many times to broadcast the message before giving up',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendChannel', 'sendChannelWithNickname'],
				reliableDelivery: [true],
			},
		},
	},
	{
		displayName: 'Channel Echo Timeout (Ms)',
		name: 'channelEchoTimeoutMs',
		type: 'number',
		default: 8000,
		description:
			'How long to wait per attempt for a neighbor to retransmit our broadcast (heard via the radio LogRxData stream) before retrying',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendChannel', 'sendChannelWithNickname'],
				reliableDelivery: [true],
			},
		},
	},
	// Retry/timeout fields are shown when the operation supports them — either always
	// (awaitDelivery needs ackTimeout) or gated on the Reliable Delivery toggle for
	// sendDirect / sendDirectAwaitReply. Each field is declared once per show set;
	// the displayOptions are kept simple (no `hide` clause) because n8n was matching
	// `reliableDelivery: [false]` on operations where the param doesn't exist.
	{
		displayName: 'Ack Timeout (Ms)',
		name: 'ackTimeoutMs',
		type: 'number',
		default: 15000,
		description: 'How long to wait for the delivery confirmation per attempt',
		displayOptions: showFor('message', ['awaitDelivery']),
	},
	{
		displayName: 'Ack Timeout (Ms)',
		name: 'ackTimeoutMs',
		type: 'number',
		default: 15000,
		description: 'How long to wait for the delivery confirmation per attempt',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendDirect', 'sendDirectAwaitReply'],
				reliableDelivery: [true],
			},
		},
	},
	{
		displayName: 'Path Retries',
		name: 'pathRetries',
		type: 'number',
		default: 2,
		description:
			'How many times to send along the stored route before resetting it and falling back to flood routing',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendDirect', 'sendDirectAwaitReply'],
				reliableDelivery: [true],
			},
		},
	},
	{
		displayName: 'Flood Retries',
		name: 'floodRetries',
		type: 'number',
		default: 2,
		description:
			'How many times to retry by flooding (route reset) after the path phase is exhausted',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendDirect', 'sendDirectAwaitReply'],
				reliableDelivery: [true],
			},
		},
	},
	{
		displayName: 'Force Flood',
		name: 'forceFlood',
		type: 'boolean',
		default: false,
		description:
			'Whether to skip the path phase and reset the route before sending so the message goes via flood from the first attempt',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendDirect', 'sendDirectAwaitReply'],
				reliableDelivery: [true],
			},
		},
	},
	{
		displayName: 'Reset Path on Flood Fallback',
		name: 'resetPathOnFloodFallback',
		type: 'boolean',
		default: true,
		description:
			'Whether to clear the stored route to the contact when switching from path retries to flood retries. A stale route is the typical reason path attempts fail. Disable only to preserve the route; flood-phase retries then proceed without clearing it (firmware will keep using the same path).',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['sendDirect', 'sendDirectAwaitReply'],
				reliableDelivery: [true],
			},
		},
	},
];
