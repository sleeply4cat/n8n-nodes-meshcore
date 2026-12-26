import { decodeBinaryResponse } from '../../binaryResponse';
import { bytesToHex, hexToBytes } from '../../../shared/params';
import { PushCodes } from '../../../shared/codes';
import type { OperationHandler } from '../../operationHelpers';
import {
	call,
	callWithTimeout,
	optionalHex,
	asObject,
	OK,
	TRACE_COMMAND_CEILING_MS,
	str,
	num,
} from '../../operationHelpers';

export const diagnosticsOperations: Record<string, OperationHandler> = {
	'diagnostics:getTelemetry': async (conn, ctx, i) => {
		const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
		// getTelemetry waits for the reply inside meshcore.js, for the device's airtime
		// estimate plus this extra, so the queue ceiling has to clear it.
		return asObject(
			await callWithTimeout(
				conn,
				'getTelemetry',
				TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
				hexToBytes(str(ctx, 'contactPublicKey', i)),
				extraTimeoutMs,
			),
		);
	},
	'diagnostics:tracePath': async (conn, ctx, i) => {
		const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
		// 0 = auto: ask the device for its path-hash mode. A route whose hop size does not
		// match the mesh is transmitted happily and simply never answered.
		let hashSize = Number(ctx.getNodeParameter('pathHashSize', i, 0));
		if (!hashSize) {
			const info = asObject(await call(conn, 'deviceQuery'));
			hashSize = Number(info.pathHashSize) || 1;
			// The mesh's path-hash mode allows 1, 2 or 3 bytes per hop, but a trace encodes
			// the size as a shift in its flags byte (1 << path_sz), so 3 has no encoding.
			if (hashSize === 3) {
				throw new Error(
					'This mesh uses 3-byte path hashes (path hash mode 2), which the trace ' +
						'command cannot express — its flags field encodes the hop size as a power of ' +
						'two. Set Path Hash Size explicitly to 2 or 4 and give the route in hops of ' +
						'that width.',
				);
			}
		}
		// tracePath waits for the reply from inside meshcore.js, for the device's own
		// airtime estimate plus this extra. Lift the queue's ceiling by the same extra so
		// raising it in the UI can never be swallowed by the generic command timeout.
		return asObject(
			await callWithTimeout(
				conn,
				'tracePath',
				TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
				optionalHex(str(ctx, 'path', i)),
				extraTimeoutMs,
				hashSize,
				Number(ctx.getNodeParameter('traceTag', i, 0)),
				Number(ctx.getNodeParameter('traceAuth', i, 0)),
			),
		);
	},
	'diagnostics:sendBinaryRequest': async (conn, ctx, i) => {
		const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
		const request = hexToBytes(str(ctx, 'requestData', i));
		const responseData = await callWithTimeout<Uint8Array>(
			conn,
			'sendBinaryRequest',
			TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
			hexToBytes(str(ctx, 'contactPublicKey', i)),
			request,
			extraTimeoutMs,
		);
		const raw = { responseData: bytesToHex(responseData) };
		if (!ctx.getNodeParameter('decodeResponse', i, false)) return raw;
		try {
			return { ...raw, decoded: decodeBinaryResponse(request, Buffer.from(responseData)) };
		} catch (error) {
			return {
				...raw,
				decoded: null,
				decodeError: error instanceof Error ? error.message : String(error),
			};
		}
	},
	'diagnostics:sendRawPacket': async (conn, ctx, i) => {
		await call(
			conn,
			'sendRawPacket',
			hexToBytes(str(ctx, 'rawPacket', i)),
			num(ctx, 'priority', i),
		);
		return OK;
	},
	'diagnostics:sendRawData': async (conn, ctx, i) => {
		const path = optionalHex(str(ctx, 'path', i));
		if (path.length > 0) {
			// The firmware reads this command's path-length byte both as a byte count and as
			// the packed count/size byte; those only agree with 1-byte hashes. Refuse rather
			// than emit a packet that routes somewhere nobody asked for.
			const info = asObject(await call(conn, 'deviceQuery'));
			const hashSize = Number(info.pathHashSize) || 1;
			if (hashSize > 1) {
				throw new Error(
					`Send Raw Data cannot use a path on this mesh: it uses ${hashSize}-byte path ` +
						"hashes, and the firmware parses this command's path length inconsistently for " +
						'anything but 1-byte hashes. Leave Path empty to send zero-hop, or use Send Raw ' +
						'Packet, which carries its own correctly packed path length.',
				);
			}
		}
		await call(conn, 'sendRawData', path, hexToBytes(str(ctx, 'rawData', i)));
		return OK;
	},
	'diagnostics:sendPathDiscovery': async (conn, ctx, i) =>
		asObject(await call(conn, 'sendPathDiscoveryReq', hexToBytes(str(ctx, 'contactPublicKey', i)))),
	'diagnostics:discoverPath': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'contactPublicKey', i));
		const prefixHex = bytesToHex(publicKey.subarray(0, 6));
		const timeoutMs = num(ctx, 'resultTimeoutMs', i) || 30000;
		const expect = conn.expectPush<{ pubKeyPrefix: string }>(PushCodes.PathDiscoveryResponse);
		try {
			await call(conn, 'sendPathDiscoveryReq', publicKey);
			const result = await expect.match((p) => p.pubKeyPrefix === prefixHex, timeoutMs);
			return result ? asObject(result) : { found: false };
		} finally {
			expect.cancel(); // no-op if already matched/timed out
		}
	},
	'diagnostics:awaitEvent': async (conn, ctx, i) => {
		const code = num(ctx, 'pushCode', i);
		const timeoutMs = num(ctx, 'resultTimeoutMs', i) || 30000;
		const result = await conn.expectPush(code).match(() => true, timeoutMs);
		return result ? asObject(result) : { received: false };
	},
};
