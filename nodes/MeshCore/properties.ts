import type { INodeProperties } from 'n8n-workflow';
import { utilitiesOperationSelector, utilitiesProperties } from './utilities';
import {
	deviceSelector,
	epochSecondsFields,
	radioAndTelemetryFields,
	signingFields,
	deviceSettingsFields,
} from './resources/device/properties';
import { contactSelector, publicKeyFields, contactDetailsFields } from './resources/contact/properties';
import {
	messageSelector,
	messageFields,
	nicknameFields,
	deliveryFields,
} from './resources/message/properties';
import { channelSelector, secretFields, routingFields } from './resources/channel/properties';
import { advertSelector } from './resources/advert/properties';
import {
	diagnosticsSelector,
	tracePathFields,
	rawPacketFields,
	eventFields,
} from './resources/diagnostics/properties';
import {
	repeaterSelector,
	passwordFields,
	repeaterQueryFields,
	controlDataFields,
	commandFields,
} from './resources/repeater/properties';
import {
	floodScopeSelector,
	transportKeyFields,
	scopeNameFields,
} from './resources/floodScope/properties';
import {
	contactPublicKeyFields,
	nameFields,
	channelIdxFields,
	locationFields,
	requestDataFields,
	extraTimeoutMsFields,
	replyTimeoutMsFields,
} from './sharedFields';

const resourceSelect: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Advert', value: 'advert' },
		{ name: 'Channel', value: 'channel' },
		{ name: 'Contact', value: 'contact' },
		{ name: 'Device', value: 'device' },
		{ name: 'Diagnostic', value: 'diagnostics' },
		{ name: 'Flood Scope', value: 'floodScope' },
		{ name: 'Message', value: 'message' },
		{ name: 'Repeater', value: 'repeater' },
		{ name: 'Utility', value: 'utilities' },
	],
	default: 'device',
};

// Keep shared fields interleaved with resource fields in the existing editor order.
export const properties: INodeProperties[] = [
	resourceSelect,
	deviceSelector,
	contactSelector,
	messageSelector,
	channelSelector,
	advertSelector,
	diagnosticsSelector,
	repeaterSelector,
	floodScopeSelector,
	utilitiesOperationSelector,
	...contactPublicKeyFields,
	...publicKeyFields,
	...nameFields,
	...messageFields,
	...channelIdxFields,
	...nicknameFields,
	...secretFields,
	...epochSecondsFields,
	...locationFields,
	...radioAndTelemetryFields,
	...passwordFields,
	...contactDetailsFields,
	...tracePathFields,
	...routingFields,
	...requestDataFields,
	...rawPacketFields,
	...extraTimeoutMsFields,
	...repeaterQueryFields,
	...signingFields,
	...transportKeyFields,
	...deviceSettingsFields,
	...controlDataFields,
	...scopeNameFields,
	...commandFields,
	...deliveryFields,
	...replyTimeoutMsFields,
	...eventFields,
	...utilitiesProperties,
];
