import { hexToBytes } from '../../../shared/params';
import type { OperationHandler } from '../../operationHelpers';
import { call, asObject, OK, str } from '../../operationHelpers';

function scopeKey(hex: string) {
	const key = hexToBytes(hex);
	if (key.length !== 16) throw new Error('Transport Key must be 16 bytes');
	return key;
}

export const floodScopeOperations: Record<string, OperationHandler> = {
	'floodScope:forceUnscoped': async (conn) => asObject(await call(conn, 'forceUnscoped')),
	'floodScope:clearDefault': async (conn) => asObject(await call(conn, 'clearDefaultFloodScope')),
	'floodScope:set': async (conn, ctx, i) => {
		await call(conn, 'setFloodScope', scopeKey(str(ctx, 'transportKey', i)));
		return OK;
	},
	'floodScope:clear': async (conn) => {
		await call(conn, 'clearFloodScope');
		return OK;
	},
	'floodScope:getDefault': async (conn) => asObject(await call(conn, 'getDefaultFloodScope')),
	'floodScope:setDefault': async (conn, ctx, i) => {
		const name = str(ctx, 'scopeName', i);
		if (!name || name.includes('\0') || Buffer.byteLength(name) > 30)
			throw new Error('Scope Name must be 1–30 UTF-8 bytes');
		await call(conn, 'setDefaultFloodScope', name, scopeKey(str(ctx, 'transportKey', i)));
		return OK;
	},
};
