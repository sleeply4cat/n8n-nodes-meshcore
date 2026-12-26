import type { IExecuteFunctions } from 'n8n-workflow';
import type { SharedConnection } from '../../../shared/ConnectionManager';
import { bytesToHex, hexToBytes } from '../../../shared/params';
import { TxtTypes } from '../../../shared/codes';
import type { OperationHandler } from '../../operationHelpers';
import {
	call,
	callWithTimeout,
	asObject,
	OK,
	TRACE_COMMAND_CEILING_MS,
	str,
	num,
} from '../../operationHelpers';
import {
	parseSensorHistory,
	subscriptionRequest,
	updateSubscription,
} from '../../../shared/telemetrySubscription';
import { startReplyWatcher } from '../../replyWatcher';

import { parseAccessList, parseOwnerInfo } from '../../binaryResponse';

/**
 * Send a binary request to a node and return its response bytes. Shared by the operations
 * that wrap a specific REQ_TYPE_*, so they all get the same timeout handling.
 */
async function binaryRequest(
	conn: SharedConnection,
	ctx: IExecuteFunctions,
	i: number,
	request: Buffer,
): Promise<Buffer> {
	const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
	const response = await callWithTimeout<Uint8Array>(
		conn,
		'sendBinaryRequest',
		TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
		hexToBytes(str(ctx, 'contactPublicKey', i)),
		request,
		extraTimeoutMs,
	);
	return Buffer.from(response ?? []);
}

async function accessList(conn: SharedConnection, ctx: IExecuteFunctions, i: number) {
	// REQ_TYPE_GET_ACCESS_LIST, then two reserved bytes the firmware requires to be 0
	const response = await binaryRequest(conn, ctx, i, Buffer.from([0x05, 0x00, 0x00, 0x00]));
	return parseAccessList(response);
}

export const repeaterOperations: Record<string, OperationHandler> = {
	'repeater:getStatus': async (conn, ctx, i) => {
		const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
		return asObject(
			await callWithTimeout(
				conn,
				'getStatus',
				TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
				hexToBytes(str(ctx, 'contactPublicKey', i)),
				extraTimeoutMs,
			),
		);
	},
	'repeater:getAccessList': accessList,
	'repeater:getAccessLevel': async (conn, ctx, i) => {
		const self = asObject(await call(conn, 'getSelfInfo', 10000));
		if (typeof self.publicKey !== 'string' || self.publicKey.length !== 64)
			throw new Error('Missing companion public key');
		const publicKeyPrefix = self.publicKey.slice(0, 12);
		const { clients } = await accessList(conn, ctx, i);
		const matches = clients.filter((entry) => entry.publicKeyPrefix === publicKeyPrefix);
		return matches.length === 1
			? matches[0]
			: { publicKeyPrefix, role: 'unknown', permissions: null };
	},
	'repeater:subscribeTelemetry': async (conn, ctx, i) =>
		updateSubscription(
			conn,
			hexToBytes(str(ctx, 'contactPublicKey', i)),
			subscriptionRequest(
				num(ctx, 'pushTag', i),
				num(ctx, 'durationSeconds', i),
				str(ctx, 'minimumDeltas', i),
			),
			num(ctx, 'extraTimeoutMs', i),
		),
	'repeater:unsubscribeTelemetry': async (conn, ctx, i) =>
		updateSubscription(
			conn,
			hexToBytes(str(ctx, 'contactPublicKey', i)),
			Buffer.from([9]),
			num(ctx, 'extraTimeoutMs', i),
		),
	'repeater:getOwnerInfo': async (conn, ctx, i) => {
		const response = await binaryRequest(conn, ctx, i, Buffer.from([0x07, 0x00, 0x00, 0x00]));
		return parseOwnerInfo(response);
	},
	'repeater:getAvgMinMax': async (conn, ctx, i) => {
		// SensorMesh reads two reserved zero bytes after the two uint32 offsets.
		const request = Buffer.alloc(11);
		request[0] = 0x04; // REQ_TYPE_GET_AVG_MIN_MAX
		request.writeUInt32LE(num(ctx, 'startSecsAgo', i) >>> 0, 1);
		request.writeUInt32LE(num(ctx, 'endSecsAgo', i) >>> 0, 5);
		const response = await binaryRequest(conn, ctx, i, request);
		return {
			responseData: bytesToHex(response),
			...(ctx.getNodeParameter('decodeHistory', i, false) ? parseSensorHistory(response) : {}),
		};
	},
	'repeater:getNeighbours': async (conn, ctx, i) => {
		const extraTimeoutMs = num(ctx, 'extraTimeoutMs', i);
		// getNeighbours goes through sendBinaryRequest, which waits on the air; without a
		// raised ceiling a distant repeater trips the queue timeout instead of answering.
		return asObject(
			await callWithTimeout(
				conn,
				'getNeighbours',
				TRACE_COMMAND_CEILING_MS + extraTimeoutMs,
				hexToBytes(str(ctx, 'contactPublicKey', i)),
				num(ctx, 'count', i),
				num(ctx, 'offset', i),
				num(ctx, 'orderBy', i),
				num(ctx, 'publicKeyPrefixLength', i),
				extraTimeoutMs,
			),
		);
	},
	'repeater:login': async (conn, ctx, i) =>
		asObject(
			await callWithTimeout(
				conn,
				'login',
				TRACE_COMMAND_CEILING_MS + 1000,
				hexToBytes(str(ctx, 'contactPublicKey', i)),
				str(ctx, 'password', i),
			),
		),
	'repeater:hasConnection': async (conn, ctx, i) =>
		asObject(await call(conn, 'hasConnection', hexToBytes(str(ctx, 'contactPublicKey', i)))),
	'repeater:logout': async (conn, ctx, i) => {
		await call(conn, 'logout', hexToBytes(str(ctx, 'contactPublicKey', i)));
		return OK;
	},
	'repeater:sendAnonReq': async (conn, ctx, i) =>
		asObject(
			await call(
				conn,
				'sendAnonReq',
				hexToBytes(str(ctx, 'contactPublicKey', i)),
				hexToBytes(str(ctx, 'requestData', i)),
			),
		),
	'repeater:sendControlData': async (conn, ctx, i) => {
		await call(conn, 'sendControlData', hexToBytes(str(ctx, 'controlData', i)));
		return OK;
	},
	'repeater:sendCliCommand': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'contactPublicKey', i));
		const timeoutMs = num(ctx, 'replyTimeoutMs', i) || 30000;
		const watcher = await startReplyWatcher(conn, publicKey);
		try {
			await call(conn, 'sendTextMessage', publicKey, str(ctx, 'command', i), TxtTypes.CliData);
			const reply = await watcher.wait(timeoutMs);
			return { replied: reply !== null, response: reply ?? null };
		} finally {
			watcher.cancel();
		}
	},
};
