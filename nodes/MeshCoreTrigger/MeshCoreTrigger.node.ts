import type {
	IDataObject,
	ITriggerFunctions,
	INodeType,
	INodeTypeDescription,
	ITriggerResponse,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { ConnectionManager } from '../shared/ConnectionManager';
import { meshCoreTcpApiTest } from '../shared/credentialTest';
import {
	checkTag,
	tagField,
	subscriptionFields,
	subscriptionRequest,
	updateSubscription,
	maintainSubscription,
} from '../shared/telemetrySubscription';
import { hexToBytes, normalizeBytesDeep } from '../shared/params';
import { eventOptions, startSubscriptions } from './events';
import type { EmitFn } from './messageStream';

const telemetryOnly = { show: { events: ['telemetryPush'] } };
const managedOnly = { show: { events: ['telemetryPush'], manageSubscription: [true] } };

export class MeshCoreTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MeshCore Trigger',
		name: 'meshCoreTrigger',
		icon: { light: 'file:../../icons/meshcore.svg', dark: 'file:../../icons/meshcore.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{ $parameter["events"] }}',
		description: 'Starts a workflow on MeshCore device events',
		defaults: {
			name: 'MeshCore Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'meshCoreTcpApi',
				required: true,
				testedBy: 'meshCoreTcpApiTest',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: eventOptions,
				default: ['directMessage'],
				required: true,
			},
			{ ...tagField, displayOptions: telemetryOnly },
			{
				displayName: 'Manage Subscription',
				name: 'manageSubscription',
				type: 'boolean',
				default: false,
				required: true,
				description:
					'Whether to send a subscription request and renew it at 80% of the granted duration. Replaces any subscription for this companion on the repeater.',
				displayOptions: telemetryOnly,
			},
			{
				displayName: 'Repeater Public Key',
				name: 'repeaterPublicKey',
				type: 'string',
				default: '',
				required: true,
				displayOptions: managedOnly,
			},
			...subscriptionFields.map((field) => ({ ...field, displayOptions: managedOnly })),
		],
	};

	methods = {
		credentialTest: {
			meshCoreTcpApiTest,
		},
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const credentials = await this.getCredentials('meshCoreTcpApi');
		const host = (credentials.host as string)?.trim();
		const port = Number(credentials.port) || 5000;
		const events = this.getNodeParameter('events', []) as string[];

		const tag = events.includes('telemetryPush')
			? checkTag(Number(this.getNodeParameter('pushTag', tagField.default)))
			: undefined;
		const manage = tag !== undefined && this.getNodeParameter('manageSubscription', false);
		const connection = await ConnectionManager.acquire({ host, port });

		const emit: EmitFn = (event: string, payload: IDataObject) => {
			const json = normalizeBytesDeep({ event, ...payload }) as IDataObject;
			this.emit([this.helpers.returnJsonArray([json])]);
		};

		const unsubscribers = startSubscriptions(connection, events, emit, tag);

		const closeFunction = async () => {
			for (const unsubscribe of unsubscribers) {
				unsubscribe();
			}
			ConnectionManager.release(connection);
		};

		if (manage && tag !== undefined) {
			try {
				const key = hexToBytes(String(this.getNodeParameter('repeaterPublicKey')));
				const request = subscriptionRequest(
					tag,
					Number(this.getNodeParameter('durationSeconds')),
					String(this.getNodeParameter('minimumDeltas')),
				);
				unsubscribers.push(
					await maintainSubscription(
						async () => {
							const result = await updateSubscription(connection, key, request);
							return result.durationSeconds ?? 0;
						},
						(error) => this.emitError(error),
					),
				);
			} catch (error) {
				await closeFunction();
				throw new NodeOperationError(this.getNode(), error as Error);
			}
		}

		// Arm only; queued messages are drained by the hub on subscribe, and live events
		// emit as they arrive. closeFunction hard-stops so the editor's "Stop" never hangs.
		const manualTriggerFunction = async () => {};

		return { closeFunction, manualTriggerFunction };
	}
}
