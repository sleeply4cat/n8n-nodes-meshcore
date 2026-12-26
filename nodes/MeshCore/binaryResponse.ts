import type { IDataObject } from 'n8n-workflow';
import { bytesToHex } from '../shared/params';
import { parseSensorHistory } from '../shared/telemetrySubscription';
import { parseNeighbours, parseRepeaterStats, parseLpp } from '../shared/vendor/meshcore-tcp';
import { asObject } from './operationHelpers';
/** PERM_ACL_* role in the low two bits of a client's permissions byte (ClientACL.h). */
const ACL_ROLES: Record<number, string> = {
	0: 'guest',
	1: 'read-only',
	2: 'read-write',
	3: 'admin',
};

export function parseAccessList(response: Buffer) {
	const clients: IDataObject[] = [];
	// entries are a 6-byte public key prefix followed by one permissions byte
	for (let offset = 0; offset + 7 <= response.length; offset += 7) {
		const permissions = response[offset + 6];
		// The reply is encrypted, and the cipher zero-pads to a block, so the tail can
		// hold a partial run of zeros. A zero permissions byte is also how the firmware
		// marks a deleted entry, so skipping it covers both.
		if (permissions === 0) {
			continue;
		}
		clients.push({
			publicKeyPrefix: bytesToHex(response.subarray(offset, offset + 6)),
			permissions,
			role: ACL_ROLES[permissions & 0x03] ?? 'unknown',
		});
	}
	return { clients, count: clients.length };
}
export function parseOwnerInfo(response: Buffer) {
	// The repeater sprintf()s "<firmware>\n<node name>\n<owner info>". The reply is
	// encrypted, so the cipher's zero padding rides along on the end — cut it off.
	const nul = response.indexOf(0);
	const text = response.subarray(0, nul === -1 ? response.length : nul).toString('utf8');
	const [firmwareVersion = '', nodeName = '', ...rest] = text.split('\n');
	return { firmwareVersion, nodeName, ownerInfo: rest.join('\n'), raw: text };
}
// Binary replies omit the request type. Decode only a correlated reply,
// never infer a response format for an unsolicited push.
export function decodeBinaryResponse(request: Buffer, response: Buffer): IDataObject | null {
	switch (request[0]) {
		case 1:
			return asObject(parseRepeaterStats(response));
		case 3:
			return asObject({ telemetry: parseLpp(response) });
		case 4:
			return parseSensorHistory(response);
		case 5:
			return parseAccessList(response);
		case 6:
			return request[1] === 0 ? asObject(parseNeighbours(response, request[6])) : null;
		case 7:
			return parseOwnerInfo(response);
		default:
			return null;
	}
}
