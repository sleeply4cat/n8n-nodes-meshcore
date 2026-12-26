import type { OperationHandler } from '../../operationHelpers';
import { call, OK } from '../../operationHelpers';

export const advertOperations: Record<string, OperationHandler> = {
	'advert:flood': async (conn) => {
		await call(conn, 'sendFloodAdvert');
		return OK;
	},
	'advert:zeroHop': async (conn) => {
		await call(conn, 'sendZeroHopAdvert');
		return OK;
	},
};
