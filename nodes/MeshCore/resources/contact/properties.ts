import type { INodeProperties } from 'n8n-workflow';
import { showFor } from '../../displayOptions';

export const contactSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['contact'] } },
	default: 'getAll',
	options: [
		{
			name: 'Add or Update',
			value: 'addOrUpdate',
			action: 'Add or update a contact',
			description: 'Add a new contact or update an existing one',
		},
		{
			name: 'Export',
			value: 'export',
			action: 'Export a contact',
			description: 'Export a contact (or all) as a shareable advert',
		},
		{
			name: 'Find by Name',
			value: 'findByName',
			action: 'Find a contact by name',
			description: 'Find the first contact with an exact name match',
		},
		{
			name: 'Find by Public Key Prefix',
			value: 'findByPublicKeyPrefix',
			action: 'Find a contact by public key prefix',
			description: 'Find the first contact whose public key starts with the given prefix',
		},
		{
			name: 'Get Advert Path',
			value: 'getAdvertPath',
			action: 'Get a contact advert path',
			description: 'Read the stored advert path for a contact',
		},
		{
			name: 'Get by Key',
			value: 'getByKey',
			action: 'Get a contact by public key',
			description: 'Look up a contact by its full public key',
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many contacts',
			description: 'List many known contacts',
		},
		{
			name: 'Import',
			value: 'import',
			action: 'Import a contact',
			description: 'Import a contact from an advert packet',
		},
		{
			name: 'Remove',
			value: 'remove',
			action: 'Remove a contact',
			description: 'Delete a contact from the device',
		},
		{
			name: 'Reset Path',
			value: 'resetPath',
			action: 'Reset a contact path',
			description: 'Reset the stored route to a contact (revert to flood)',
		},
		{
			name: 'Set Path',
			value: 'setPath',
			action: 'Set a contact path',
			description: 'Set an explicit route (out path) to a contact',
		},
		{
			name: 'Share',
			value: 'share',
			action: 'Share a contact',
			description: 'Broadcast a contact to the mesh',
		},
	],
};

export const publicKeyFields: INodeProperties[] = [
	// contact public key (required) for remove/share/resetPath
	{
		displayName: 'Public Key',
		name: 'publicKey',
		type: 'string',
		default: '',
		required: true,
		description: 'Contact public key as hex',
		displayOptions: showFor('contact', [
			'remove',
			'share',
			'resetPath',
			'addOrUpdate',
			'setPath',
			'getByKey',
			'getAdvertPath',
		]),
	},
	// optional public key for export
	{
		displayName: 'Public Key',
		name: 'exportPublicKey',
		type: 'string',
		default: '',
		description: 'Contact public key as hex; leave empty to export all contacts',
		displayOptions: showFor('contact', ['export']),
	},
	{
		displayName: 'Public Key Prefix',
		name: 'publicKeyPrefix',
		type: 'string',
		default: '',
		required: true,
		description: 'Public key prefix as hex (1+ bytes)',
		displayOptions: showFor('contact', ['findByPublicKeyPrefix']),
	},
	{
		displayName: 'Advert Packet',
		name: 'advertPacket',
		type: 'string',
		default: '',
		required: true,
		description: 'Raw advert packet bytes as hex',
		displayOptions: showFor('contact', ['import']),
	},
];

export const contactDetailsFields: INodeProperties[] = [
	{
		displayName: 'Incremental Sync',
		name: 'incremental',
		type: 'boolean',
		default: false,
		description:
			'Whether to return one item with contacts and mostRecentLastmod, including for an empty page',
		displayOptions: showFor('contact', ['getAll']),
	},
	{
		displayName: 'Since',
		name: 'since',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 4294967295 },
		description: 'Return contacts modified strictly after this Unix timestamp',
		displayOptions: { show: { resource: ['contact'], operation: ['getAll'], incremental: [true] } },
	},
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
		displayOptions: showFor('contact', ['addOrUpdate', 'setPath']),
	},

	{
		displayName: 'Contact Type',
		name: 'type',
		type: 'number',
		default: 1,
		required: true,
		description: 'Advert type: 1=Chat, 2=Repeater, 3=Room',
		displayOptions: showFor('contact', ['addOrUpdate']),
	},
	{
		displayName: 'Flags',
		name: 'flags',
		type: 'number',
		default: 0,
		description: 'Contact flags bitfield',
		displayOptions: showFor('contact', ['addOrUpdate']),
	},
	{
		displayName: 'Last Advert',
		name: 'lastAdvert',
		type: 'number',
		default: 0,
		description: 'Unix time (seconds) of the last advert from this contact',
		displayOptions: showFor('contact', ['addOrUpdate']),
	},
	{
		displayName: 'Out Path',
		name: 'outPath',
		type: 'string',
		default: '',
		description:
			'Route as hex, using the selected hash size. Empty sets zero-hop direct. Use Reset Path for flood routing.',
		displayOptions: showFor('contact', ['addOrUpdate']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		default: '',
		description: 'Route bytes as hex (use the selected hash size); leave empty for a zero-hop path',
		displayOptions: showFor('contact', ['setPath']),
	},
];
