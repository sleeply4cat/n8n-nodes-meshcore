import type { INodeProperties } from 'n8n-workflow';
import { showFor } from '../../displayOptions';

export const floodScopeSelector: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['floodScope'] } },
	default: 'set',
	options: [
		{ name: 'Clear Default', value: 'clearDefault', action: 'Clear the saved default scope', description: 'Erase the persistent default scope name and key' },
		{ name: 'Clear Scope', value: 'clear', action: 'Clear the flood scope', description: 'Reset the override and resume using the saved default scope' },
		{ name: 'Force Unscoped', value: 'forceUnscoped', action: 'Force unscoped flooding', description: 'Bypass the default scope for the shared companion until Set Scope or Clear Scope (protocol v12+)' },
		{ name: 'Get Default', value: 'getDefault', action: 'Get the default flood scope', description: 'Read the saved default flood scope name and key' },
		{ name: 'Set Default', value: 'setDefault', action: 'Set the default flood scope', description: 'Save a default flood scope name and key' },
		{ name: 'Set Scope', value: 'set', action: 'Set the flood scope', description: 'Set a 16-byte transport key as the flood scope' },
	],
};

export const transportKeyFields: INodeProperties[] = [
	{
		displayName: 'Transport Key',
		name: 'transportKey',
		type: 'string',
		typeOptions: { password: true },
		default: '',
		required: true,
		description: '16-byte transport key as hex',
		displayOptions: showFor('floodScope', ['set', 'setDefault']),
	},
];

export const scopeNameFields: INodeProperties[] = [
	{
		displayName: 'Scope Name',
		name: 'scopeName',
		type: 'string',
		default: '',
		required: true,
		description: 'Default flood scope name (max 30 chars)',
		displayOptions: showFor('floodScope', ['setDefault']),
	},
];
