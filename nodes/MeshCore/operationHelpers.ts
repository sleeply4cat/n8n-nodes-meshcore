import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import type { MeshConnection, SharedConnection } from '../shared/ConnectionManager';
import { hexToBytes, normalizeBytesDeep } from '../shared/params';

/**
 * One action-node operation. Reads its parameters from the execution context for the
 * given item, runs the command against the (serialized) shared connection, and returns
 * the JSON to emit (a single object or an array of objects).
 */
export type OperationHandler = (
	conn: SharedConnection,
	ctx: IExecuteFunctions,
	itemIndex: number,
) => Promise<IDataObject | IDataObject[]>;

/**
 * Invoke a meshcore.js high-level method by name, serialized through the shared
 * connection's command queue. Throws a clear error if the installed meshcore.js does
 * not implement it (see scripts/vendor/meshcore-extended.mjs).
 */
export function call<T = unknown>(
	conn: SharedConnection,
	method: string,
	...args: unknown[]
): Promise<T> {
	return callWithTimeout<T>(conn, method, undefined, ...args);
}

/** `call`, with an explicit ceiling for commands that wait on the air inside meshcore.js. */
export function callWithTimeout<T = unknown>(
	conn: SharedConnection,
	method: string,
	timeoutMs: number | undefined,
	...args: unknown[]
): Promise<T> {
	return conn
		.run((c: MeshConnection) => {
			const fn = (c as Record<string, unknown>)[method];
			if (typeof fn !== 'function') {
				throw new Error(`meshcore.js does not implement "${method}" (needs a protocol extension)`);
			}
			return (fn as (...a: unknown[]) => Promise<T>).apply(c, args);
		}, timeoutMs)
		.catch((error: unknown) => {
			// meshcore.js rejects with `undefined` on a device ERR response; turn that
			// (and any non-Error rejection) into an actionable message for the user.
			if (error instanceof Error) {
				throw error;
			}
			throw new Error(
				`MeshCore "${method}" failed: the device returned an error or did not respond`,
			);
		});
}

/** Parse an optional hex field; empty string yields an empty byte buffer. */
export function optionalHex(value: string): Buffer {
	const trimmed = value.trim();
	return trimmed ? hexToBytes(trimmed) : Buffer.alloc(0);
}

export function asObject(value: unknown): IDataObject {
	const normalized = normalizeBytesDeep(value);
	if (normalized && typeof normalized === 'object' && !Array.isArray(normalized)) {
		return normalized as IDataObject;
	}
	return { result: normalized ?? null };
}

/** Result for fire-and-confirm commands that resolve with no payload (OK response). */
export const OK: IDataObject = { success: true };

/**
 * Queue ceiling for `tracePath` before the user's extra timeout is added. The command's
 * own budget is the device's airtime estimate plus that extra, so this only has to cover
 * the estimate; it exists so the queue never times out ahead of the trace's own, specific
 * error message.
 */
export const TRACE_COMMAND_CEILING_MS = 30000;

export const str = (ctx: IExecuteFunctions, name: string, i: number): string =>
	ctx.getNodeParameter(name, i) as string;
export const num = (ctx: IExecuteFunctions, name: string, i: number): number =>
	Number(ctx.getNodeParameter(name, i));

export function channelIndex(ctx: IExecuteFunctions, i: number): number {
	const value = ctx.getNodeParameter('channelIdx', i);
	if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) {
		throw new Error('Channel index must be an integer from 0 to 255');
	}
	const index = Number(value);
	if (!Number.isInteger(index) || index < 0 || index > 255) {
		throw new Error('Channel index must be an integer from 0 to 255');
	}
	return index;
}
