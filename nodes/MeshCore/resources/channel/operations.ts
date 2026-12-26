import { hexToBytes } from '../../../shared/params';
import { encodePathLen, OUT_PATH_UNKNOWN } from '../../../shared/contactPath';
import type { OperationHandler } from '../../operationHelpers';
import { call, optionalHex, asObject, OK, str, num, channelIndex } from '../../operationHelpers';

function channelSecret(hex: string): Buffer {
	const secret = hexToBytes(hex);
	if (secret.length !== 16) throw new Error('Channel secret must be exactly 16 bytes');
	return secret;
}

export const channelOperations: Record<string, OperationHandler> = {
	'channel:get': async (conn, ctx, i) =>
		asObject(await call(conn, 'getChannel', channelIndex(ctx, i))),
	'channel:getAll': async (conn) => {
		const channels = (await call<unknown[]>(conn, 'getChannels')) ?? [];
		// drop unconfigured slots (firmware returns fixed slots with an empty name)
		const configured = channels.filter((ch) => {
			const name = (ch as { name?: unknown })?.name;
			return typeof name === 'string' && name.length > 0;
		});
		return configured.map(asObject);
	},
	'channel:set': async (conn, ctx, i) => {
		const name = str(ctx, 'name', i);
		if (!name || name.includes('\0') || Buffer.byteLength(name, 'utf8') > 31) {
			throw new Error('Channel name must be 1–31 UTF-8 bytes without NUL');
		}
		await call(
			conn,
			'setChannel',
			channelIndex(ctx, i),
			name,
			channelSecret(str(ctx, 'secret', i)),
		);
		return OK;
	},
	'channel:delete': async (conn, ctx, i) => {
		await call(conn, 'deleteChannel', channelIndex(ctx, i));
		return OK;
	},
	'channel:findByName': async (conn, ctx, i) => {
		const channel = await call(conn, 'findChannelByName', str(ctx, 'name', i));
		return channel ? asObject(channel) : { found: false };
	},
	'channel:findBySecret': async (conn, ctx, i) => {
		const channel = await call(conn, 'findChannelBySecret', channelSecret(str(ctx, 'secret', i)));
		return channel ? asObject(channel) : { found: false };
	},
	'channel:sendData': async (conn, ctx, i) => {
		const index = channelIndex(ctx, i);
		const payload = hexToBytes(str(ctx, 'payload', i));
		const dataType = num(ctx, 'dataType', i);
		if (!Number.isInteger(dataType) || dataType < 1 || dataType > 65535) {
			throw new Error('Data type must be an integer from 1 to 65535');
		}
		let pathLen: number;
		let path: Buffer;
		if (str(ctx, 'routing', i) === 'direct') {
			const width = Number(ctx.getNodeParameter('routeHashSize', i, 1) ?? 1);
			path = optionalHex(str(ctx, 'path', i));
			pathLen = encodePathLen(path.length / width, width);
		} else {
			// Flood: the firmware needs OUT_PATH_UNKNOWN (0xFF), NOT path_len 0 — a 0 is a
			// valid zero-hop DIRECT send (Packet::isValidPathLen). With no scope set the
			// device floods plainly; otherwise it applies the current/default flood scope.
			path = Buffer.alloc(0);
			pathLen = OUT_PATH_UNKNOWN;
		}
		await call(conn, 'sendChannelData', index, pathLen, path, dataType, payload);
		return OK;
	},
};
