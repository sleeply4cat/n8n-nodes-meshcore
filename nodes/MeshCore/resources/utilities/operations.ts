import type { IExecuteFunctions, IDataObject } from 'n8n-workflow';
import {
	buildGroupTextPacket,
	composeGroupPayload,
	computePacketHash,
} from '../../../shared/channelHash';
import {
	buildAdvertPacket,
	buildFrame,
	calcSharedSecret,
	composeAnonPayload,
	composeDirectPayload,
	composeDirectTextPlaintext,
	composeGroupDataPlaintext,
	composeMultipartPayload,
	composePathPlaintext,
	composeTracePayload,
	decodePacket,
	expectedAckCode,
	PAYLOAD_TYPE_ACK,
	PAYLOAD_TYPE_ADVERT,
	PAYLOAD_TYPE_ANON_REQ,
	PAYLOAD_TYPE_CONTROL,
	PAYLOAD_TYPE_MULTIPART,
	PAYLOAD_TYPE_PATH,
	PAYLOAD_TYPE_TRACE,
	PAYLOAD_TYPE_TXT_MSG,
	publicKeyFromPrivate,
	ROUTE_TYPE_DIRECT,
	ROUTE_TYPE_FLOOD,
} from '../../../shared/packetCodec';
import type { ChannelKey, Identity, PeerKey } from '../../../shared/packetCodec';
import { KEYED_OPERATIONS } from './keyedOperations';

/**
 * The Utilities resource: encode and decode MeshCore frames without touching a device.
 *
 * These operations never open a connection, so they work on frames from the trigger's
 * sniffer events, from an MQTT bridge, or from a capture. They live in this node rather
 * than in nodes of their own so that one integration presents one entry in the panel.
 */

const PAYLOAD_TYPE_GRP_DATA = 0x06;
const PAYLOAD_TYPE_RAW_CUSTOM = 0x0f;

/** Parse a hex parameter, tolerating spaces and colons. */
function readHex(value: string, label: string): Buffer {
	const cleaned = (value ?? '').replace(/[\s:]/g, '');
	if (!cleaned) return Buffer.alloc(0);
	if (!/^[0-9a-fA-F]+$/.test(cleaned) || cleaned.length % 2 !== 0) {
		throw new Error(`${label} must be an even-length hex string`);
	}
	return Buffer.from(cleaned, 'hex');
}

/** Read one `fixedCollection` of labelled hex keys into decoder input. */
function collectKeys<T>(
	ctx: IExecuteFunctions,
	itemIndex: number,
	parameter: string,
	valueField: string,
	outField: string,
): T[] {
	const raw = ctx.getNodeParameter(parameter, itemIndex, {}) as {
		entry?: Array<Record<string, string>>;
	};
	const out: T[] = [];
	for (const entry of raw?.entry ?? []) {
		const hex = (entry[valueField] ?? '').replace(/[\s:]/g, '');
		if (!hex) continue;
		if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
			throw new Error(`${parameter}: "${entry.name || hex.slice(0, 8)}" is not valid hex`);
		}
		out.push({ name: entry.name ?? '', [outField]: Buffer.from(hex, 'hex') } as T);
	}
	return out;
}

/** Explicit timestamp when one is given, otherwise now. */
function timestampFor(ctx: IExecuteFunctions, itemIndex: number): number {
	const supplied = Number(ctx.getNodeParameter('encodeTimestamp', itemIndex, 0));
	return supplied > 0 ? Math.floor(supplied) : Math.floor(Date.now() / 1000);
}

/**
 * An operation that needs no device. Returning null means "emit nothing for this item",
 * which is how the decoder's packet-type filter drops non-matching frames.
 */
export type OfflineOperationHandler = (
	ctx: IExecuteFunctions,
	itemIndex: number,
) => Promise<IDataObject | null>;

/** Common encode result: the frame, its size, and the mesh's dedup hash for the payload. */
function finish(
	frame: Buffer,
	payloadType: number,
	payload: Buffer,
	pathHashSize: number,
): IDataObject {
	return {
		packet: frame.toString('hex'),
		packetBytes: frame.length,
		packetHash: computePacketHash(payloadType, payload).toString('hex'),
		pathHashSize,
	};
}

/**
 * The packet types encrypted to one recipient. All of them key the cipher with the ECDH
 * shared secret between the sender's identity and the recipient's public key, so they
 * share the key handling and differ only in what goes inside.
 */
async function encodeKeyed(
	ctx: IExecuteFunctions,
	i: number,
	operation: string,
	pathHashSize: number,
	route: { routeType: number; path: Buffer; transportCodes?: [number, number] },
): Promise<IDataObject> {
	const privateKey = readHex(
		ctx.getNodeParameter('identityPrivateKey', i) as string,
		'Identity Private Key',
	);
	const recipient = readHex(
		ctx.getNodeParameter('recipientPublicKey', i) as string,
		'Recipient Public Key',
	);
	const senderPublicKey = await publicKeyFromPrivate(privateKey);
	const shared = await calcSharedSecret(privateKey, recipient);

	if (operation === 'encodeDirectMessage') {
		const supplied = Number(ctx.getNodeParameter('directTimestamp', i, 0));
		const timestamp = supplied > 0 ? Math.floor(supplied) : Math.floor(Date.now() / 1000);
		const txtType = Number(ctx.getNodeParameter('directTxtType', i, 0));
		if (![0, 1, 2, 3].includes(txtType)) throw new Error('Unsupported text type');
		const senderPrefix =
			txtType === 2
				? readHex(ctx.getNodeParameter('senderPrefix', i, '') as string, 'Room Author Prefix')
				: undefined;
		const plaintext = composeDirectTextPlaintext(
			ctx.getNodeParameter('directMessage', i) as string,
			timestamp,
			txtType,
			Number(ctx.getNodeParameter('directAttempt', i, 0)),
			senderPrefix,
		);
		const payload = composeDirectPayload(shared, recipient, senderPublicKey, plaintext);
		const frame = buildFrame({
			...route,
			payloadType: PAYLOAD_TYPE_TXT_MSG,
			pathHashSize,
			payload,
		});
		return {
			...finish(frame, PAYLOAD_TYPE_TXT_MSG, payload, pathHashSize),
			timestamp,
			senderPublicKey: senderPublicKey.toString('hex'),
			// what the recipient will send back, so a workflow can wait for delivery
			expectedAck:
				txtType === 0 || txtType === 2
					? expectedAckCode(plaintext, txtType === 2 ? recipient : senderPublicKey).toString('hex')
					: null,
		};
	}

	if (operation === 'encodeDirectDatagram') {
		const payloadType = Number(ctx.getNodeParameter('datagramType', i, 0));
		const payload = composeDirectPayload(
			shared,
			recipient,
			senderPublicKey,
			readHex(ctx.getNodeParameter('directData', i) as string, 'Data'),
		);
		const frame = buildFrame({ ...route, payloadType, pathHashSize, payload });
		return {
			...finish(frame, payloadType, payload, pathHashSize),
			senderPublicKey: senderPublicKey.toString('hex'),
		};
	}

	if (operation === 'encodeAnonRequest') {
		const payload = composeAnonPayload(
			shared,
			recipient,
			senderPublicKey,
			readHex(ctx.getNodeParameter('directData', i) as string, 'Data'),
		);
		const frame = buildFrame({
			...route,
			payloadType: PAYLOAD_TYPE_ANON_REQ,
			pathHashSize,
			payload,
		});
		return {
			...finish(frame, PAYLOAD_TYPE_ANON_REQ, payload, pathHashSize),
			senderPublicKey: senderPublicKey.toString('hex'),
		};
	}

	// encodePathReturn
	const returnPath = readHex(ctx.getNodeParameter('returnPath', i, '') as string, 'Returned Path');
	const extra = readHex(ctx.getNodeParameter('pathExtra', i, '') as string, 'Extra');
	const hops = pathHashSize > 0 ? returnPath.length / pathHashSize : 0;
	if (!Number.isInteger(hops)) {
		throw new Error(
			`Returned Path is ${returnPath.length} bytes, which is not a whole number of ${pathHashSize}-byte hops`,
		);
	}
	const plaintext = composePathPlaintext(
		((pathHashSize - 1) << 6) | hops,
		returnPath,
		extra.length > 0 ? Number(ctx.getNodeParameter('pathExtraType', i, 0)) : null,
		extra,
	);
	const payload = composeDirectPayload(shared, recipient, senderPublicKey, plaintext);
	const frame = buildFrame({ ...route, payloadType: PAYLOAD_TYPE_PATH, pathHashSize, payload });
	return {
		...finish(frame, PAYLOAD_TYPE_PATH, payload, pathHashSize),
		senderPublicKey: senderPublicKey.toString('hex'),
	};
}

async function encode(ctx: IExecuteFunctions, i: number, operation: string): Promise<IDataObject> {
	const pathHashSize = Number(ctx.getNodeParameter('encodePathHashSize', i, 1));
	const routeType = Number(ctx.getNodeParameter('routeType', i, ROUTE_TYPE_FLOOD));
	const transportCodes: [number, number] | undefined =
		routeType === 0 || routeType === 3
			? [
					Number(ctx.getNodeParameter('transportCode1', i, 0)),
					Number(ctx.getNodeParameter('transportCode2', i, 0)),
				]
			: undefined;
	if (transportCodes?.some((v) => !Number.isInteger(v) || v < 0 || v > 65535))
		throw new Error('Transport codes must be unsigned 16-bit integers');
	const route = {
		routeType,
		transportCodes,
		path: readHex(ctx.getNodeParameter('encodePath', i, '') as string, 'Path'),
	};

	if (operation === 'encodeChannelMessage') {
		const timestamp = timestampFor(ctx, i);
		const built = buildGroupTextPacket(
			readHex(ctx.getNodeParameter('channelSecret', i) as string, 'Channel Secret'),
			ctx.getNodeParameter('encodeNickname', i) as string,
			ctx.getNodeParameter('encodeMessage', i) as string,
			timestamp,
			pathHashSize,
		);
		const frame = buildFrame({
			...route,
			payloadType: 5,
			pathHashSize,
			payload: built.frame.subarray(2),
		});
		return {
			packet: frame.toString('hex'),
			packetBytes: frame.length,
			packetHash: built.hash.toString('hex'),
			truncated: built.truncated,
			pathHashSize,
			timestamp,
		};
	}

	if (operation === 'encodeAdvert') {
		const timestamp = timestampFor(ctx, i);
		const includeLocation = ctx.getNodeParameter('includeLocation', i, false) as boolean;
		const built = await buildAdvertPacket({
			privateKey: readHex(ctx.getNodeParameter('privateKey', i) as string, 'Private Key'),
			timestamp,
			pathHashSize,
			...route,
			fields: {
				type: Number(ctx.getNodeParameter('advertType', i, 1)),
				name: ctx.getNodeParameter('advertName', i) as string,
				latitude: includeLocation ? Number(ctx.getNodeParameter('latitude', i, 0)) : undefined,
				longitude: includeLocation ? Number(ctx.getNodeParameter('longitude', i, 0)) : undefined,
			},
		});
		return {
			packet: built.frame.toString('hex'),
			packetBytes: built.frame.length,
			packetHash: computePacketHash(PAYLOAD_TYPE_ADVERT, built.payload).toString('hex'),
			publicKey: built.publicKey.toString('hex'),
			signature: built.signature.toString('hex'),
			appData: built.appData.toString('hex'),
			pathHashSize,
			timestamp,
		};
	}

	if (operation === 'encodeChannelData') {
		const plaintext = composeGroupDataPlaintext(
			Number(ctx.getNodeParameter('dataType', i)),
			readHex(ctx.getNodeParameter('data', i) as string, 'Data'),
		);
		const payload = composeGroupPayload(
			readHex(ctx.getNodeParameter('channelSecret', i) as string, 'Channel Secret'),
			plaintext,
		);
		const frame = buildFrame({
			...route,
			payloadType: PAYLOAD_TYPE_GRP_DATA,
			pathHashSize,
			payload,
		});
		return {
			packet: frame.toString('hex'),
			packetBytes: frame.length,
			packetHash: computePacketHash(PAYLOAD_TYPE_GRP_DATA, payload).toString('hex'),
			pathHashSize,
		};
	}

	if (KEYED_OPERATIONS.includes(operation)) {
		return encodeKeyed(ctx, i, operation, pathHashSize, route);
	}

	if (operation === 'encodeAck') {
		const ack = readHex(ctx.getNodeParameter('ackCode', i) as string, 'ACK Code');
		return finish(
			buildFrame({ ...route, payloadType: PAYLOAD_TYPE_ACK, pathHashSize, payload: ack }),
			PAYLOAD_TYPE_ACK,
			ack,
			pathHashSize,
		);
	}

	if (operation === 'encodeControlData') {
		const data = readHex(ctx.getNodeParameter('controlData', i) as string, 'Control Data');
		if (data.length === 0 || (data[0] & 0x80) === 0) {
			throw new Error(
				'Control data must start with a byte whose top bit is set — the firmware rejects anything else',
			);
		}
		return finish(
			buildFrame({ ...route, payloadType: PAYLOAD_TYPE_CONTROL, pathHashSize, payload: data }),
			PAYLOAD_TYPE_CONTROL,
			data,
			pathHashSize,
		);
	}

	if (operation === 'encodeTrace') {
		const suppliedTag = Number(ctx.getNodeParameter('traceTag', i, 0));
		const tag = suppliedTag > 0 ? suppliedTag >>> 0 : Math.floor(Math.random() * 0x100000000);
		const payload = composeTracePayload(
			tag,
			Number(ctx.getNodeParameter('traceAuth', i, 0)),
			readHex(ctx.getNodeParameter('traceRoute', i) as string, 'Trace Route'),
			Number(ctx.getNodeParameter('traceHashSize', i, 1)),
		);
		// a trace carries its route in the payload, so the frame's own path stays empty
		const frame = buildFrame({
			routeType: ROUTE_TYPE_DIRECT,
			payloadType: PAYLOAD_TYPE_TRACE,
			pathHashSize: 1,
			payload,
		});
		return { ...finish(frame, PAYLOAD_TYPE_TRACE, payload, 1), tag };
	}

	if (operation === 'encodeMultipart') {
		const payload = composeMultipartPayload(
			Number(ctx.getNodeParameter('multipartInnerType', i)),
			Number(ctx.getNodeParameter('multipartRemaining', i, 0)),
			readHex(ctx.getNodeParameter('multipartInnerPayload', i) as string, 'Inner Payload'),
		);
		return finish(
			buildFrame({ ...route, payloadType: PAYLOAD_TYPE_MULTIPART, pathHashSize, payload }),
			PAYLOAD_TYPE_MULTIPART,
			payload,
			pathHashSize,
		);
	}

	// encodeRawCustom / encodeRawFrame
	const payload = readHex(ctx.getNodeParameter('encodePayload', i) as string, 'Payload');
	const payloadType =
		operation === 'encodeRawCustom'
			? PAYLOAD_TYPE_RAW_CUSTOM
			: Number(ctx.getNodeParameter('encodePayloadType', i));
	const frame = buildFrame({
		...route,
		payloadType,
		pathHashSize,
		payload,
		payloadVersion:
			operation === 'encodeRawFrame' ? Number(ctx.getNodeParameter('payloadVersion', i, 0)) : 0,
	});
	return {
		packet: frame.toString('hex'),
		packetBytes: frame.length,
		packetHash: computePacketHash(payloadType, payload).toString('hex'),
		pathHashSize,
	};
}

export const offlineOperations: Record<string, OfflineOperationHandler> = {
	'utilities:decode': async (ctx, i) => {
		const raw = (ctx.getNodeParameter('packet', i) as string).trim();
		if (!raw) {
			throw new Error('Packet is empty');
		}
		const bytes = readHex(raw, 'Packet');

		const decoded = await decodePacket(bytes, {
			channels: collectKeys<ChannelKey>(ctx, i, 'channelKeys', 'secret', 'secret'),
			identities: collectKeys<Identity>(ctx, i, 'identities', 'privateKey', 'privateKey'),
			peers: collectKeys<PeerKey>(ctx, i, 'peerKeys', 'publicKey', 'publicKey'),
			verifyAdverts: ctx.getNodeParameter('verifyAdverts', i, false) as boolean,
		});

		const wanted = ctx.getNodeParameter('payloadTypes', i, []) as number[];
		if (wanted.length > 0 && !wanted.includes(decoded.payloadType)) {
			return null; // filtered out: emit nothing for this item
		}
		return decoded as unknown as IDataObject;
	},
	'utilities:encodeAdvert': async (ctx, i) => encode(ctx, i, 'encodeAdvert'),
	'utilities:encodeChannelMessage': async (ctx, i) => encode(ctx, i, 'encodeChannelMessage'),
	'utilities:encodeChannelData': async (ctx, i) => encode(ctx, i, 'encodeChannelData'),
	'utilities:encodeRawCustom': async (ctx, i) => encode(ctx, i, 'encodeRawCustom'),
	'utilities:encodeRawFrame': async (ctx, i) => encode(ctx, i, 'encodeRawFrame'),
	'utilities:encodeAck': async (ctx, i) => encode(ctx, i, 'encodeAck'),
	'utilities:encodeAnonRequest': async (ctx, i) => encode(ctx, i, 'encodeAnonRequest'),
	'utilities:encodeControlData': async (ctx, i) => encode(ctx, i, 'encodeControlData'),
	'utilities:encodeDirectDatagram': async (ctx, i) => encode(ctx, i, 'encodeDirectDatagram'),
	'utilities:encodeDirectMessage': async (ctx, i) => encode(ctx, i, 'encodeDirectMessage'),
	'utilities:encodeMultipart': async (ctx, i) => encode(ctx, i, 'encodeMultipart'),
	'utilities:encodePathReturn': async (ctx, i) => encode(ctx, i, 'encodePathReturn'),
	'utilities:encodeTrace': async (ctx, i) => encode(ctx, i, 'encodeTrace'),
};
