import type { OperationHandler } from './operationHelpers';
export type { OperationHandler } from './operationHelpers';
import { deviceOperations } from './resources/device/operations';
import { contactOperations } from './resources/contact/operations';
import { messageOperations } from './resources/message/operations';
import { channelOperations } from './resources/channel/operations';
import { advertOperations } from './resources/advert/operations';
import { diagnosticsOperations } from './resources/diagnostics/operations';
import { repeaterOperations } from './resources/repeater/operations';
import { floodScopeOperations } from './resources/floodScope/operations';

/** Dispatch table keyed by `${resource}:${operation}`. */
export const operations: Record<string, OperationHandler> = {
	...deviceOperations,
	...contactOperations,
	...messageOperations,
	...channelOperations,
	...advertOperations,
	...diagnosticsOperations,
	...repeaterOperations,
	...floodScopeOperations,
};
