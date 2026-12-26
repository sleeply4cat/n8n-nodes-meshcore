import type { INodeProperties } from 'n8n-workflow';
import type { SharedConnection } from './ConnectionManager';
import { hexToBytes } from './params';
import { callWithTimeout, TRACE_COMMAND_CEILING_MS } from '../MeshCore/operationHelpers';

export const tagField: INodeProperties = {
	displayName: 'Push Tag',
	name: 'pushTag',
	type: 'number',
	default: 4026531841,
	typeOptions: { minValue: 1, maxValue: 4294967295 },
	required: true,
	description:
		'Choose a unique tag per repeater. Binary pushes carry no sender identity. Avoid Unix timestamps used as request tags.',
};
export const subscriptionFields: INodeProperties[] = [
	{
		displayName: 'Duration (Seconds)',
		name: 'durationSeconds',
		type: 'number',
		default: 3600,
		typeOptions: { minValue: 60, maxValue: 65535 },
		required: true,
		description: 'The repeater may shorten the requested duration',
	},
	{
		displayName: 'Minimum Deltas (Hex)',
		name: 'minimumDeltas',
		type: 'string',
		default: '0174000a',
		required: true,
		description:
			'Cayenne LPP thresholds, up to 14 bytes. Use 0174000a for 0.10 V or 0167000a for 1 °C on channel 1.',
	},
];

export function checkTag(tag: number) {
	if (!Number.isInteger(tag) || tag < 1 || tag > 0xffffffff) throw new Error('Invalid Push Tag');
	return tag;
}

// Scalar widths understood by simple_repeater's LPPData::getDataSize.
const widths: Record<number, number> = {
	0: 1,
	1: 1,
	2: 2,
	3: 2,
	100: 4,
	101: 2,
	102: 1,
	103: 2,
	115: 2,
	116: 2,
	117: 2,
	118: 4,
	120: 1,
	121: 2,
	125: 2,
	128: 2,
	130: 4,
	131: 4,
	132: 2,
	133: 4,
	142: 1,
};

// SensorMesh encodes an LE timestamp followed by MSB-first min/max/avg triples.
// LPPDataHelpers.h uses two bytes and tenths for humidity in this specific format.
export function parseSensorHistory(data: Buffer) {
	if (data.length < 4) throw new Error('Incomplete sensor history timestamp');
	const readings: Array<{ channel: number; type: number; min: number; max: number; avg: number }> =
		[];
	let pos = 4;
	while (pos < data.length && data.subarray(pos).some(Boolean)) {
		const channel = data[pos],
			type = data[pos + 1];
		const width = type === 104 ? 2 : widths[type];
		if (!width || pos + 2 + 3 * width > data.length) break;
		const scale = [117, 130, 131].includes(type)
			? 1000
			: [2, 3, 116].includes(type)
				? 100
				: [103, 104, 115].includes(type)
					? 10
					: 1;
		const signed = [2, 3, 103, 121].includes(type);
		pos += 2;
		const read = () => {
			const value = signed ? data.readIntBE(pos, width) : data.readUIntBE(pos, width);
			pos += width;
			return value / scale;
		};
		readings.push({ channel, type, min: read(), max: read(), avg: read() });
	}
	return {
		timestamp: data.readUInt32LE(),
		readings,
		...(data.subarray(pos).some(Boolean)
			? { unparsedHex: data.subarray(pos).toString('hex') }
			: {}),
	};
}

export function subscriptionRequest(tag: number, seconds: number, hex: string) {
	const deltas = hexToBytes(hex);
	if (!Number.isInteger(seconds) || seconds < 60 || seconds > 65535)
		throw new Error('Invalid subscription duration');
	if (deltas.length > 14) throw new Error('Minimum Deltas exceeds 14 bytes');
	for (let i = 0; i < deltas.length; ) {
		const type = deltas[i + 1];
		const width = widths[type];
		if (!width || i + 2 + width > deltas.length)
			throw new Error('Unsupported or incomplete LPP threshold');
		const signed = [2, 3, 103, 121].includes(type);
		if ((signed ? deltas.readIntBE(i + 2, width) : deltas.readUIntBE(i + 2, width)) <= 0) {
			throw new Error('Minimum Deltas must be positive');
		}
		i += 2 + width;
	}
	const request = Buffer.alloc(9 + deltas.length);
	request[0] = 8;
	request.writeUInt32LE(checkTag(tag), 1);
	request.writeUInt16LE(seconds, 5);
	request[8] = deltas.length;
	deltas.copy(request, 9);
	return request;
}

export async function updateSubscription(
	conn: SharedConnection,
	key: Buffer,
	request: Buffer,
	extra = 5000,
) {
	if (key.length !== 32) throw new Error('Expected a 32-byte repeater public key');
	const data = Buffer.from(
		await callWithTimeout<Uint8Array>(
			conn,
			'sendBinaryRequest',
			TRACE_COMMAND_CEILING_MS + extra,
			key,
			request,
			extra,
		),
	);
	if (request[0] === 9) {
		if (data.length < 8 || data.subarray(0, 8).some(Boolean))
			throw new Error('Invalid unsubscribe reply');
		return { subscribed: false };
	}
	if (data.length < 4) throw new Error('Incomplete subscription reply');
	const durationSeconds = data.readUInt16LE();
	if (!durationSeconds)
		throw new Error('Subscription rejected. Check scope, default region and thresholds.');
	return {
		subscribed: true,
		pushTag: request.readUInt32LE(1),
		durationSeconds,
		scopeName: data.subarray(4).toString('utf8').split('\0')[0],
	};
}

export async function maintainSubscription(
	renew: () => Promise<number>,
	report: (error: Error) => void,
) {
	let closed = false;
	let timer: ReturnType<typeof setTimeout>;
	const schedule = async () => {
		const seconds = await renew();
		if (closed) return;
		if (seconds < 60) throw new Error('Granted duration too short for automatic renewal');
		timer = setTimeout(
			() =>
				void schedule().catch((error) => {
					if (!closed) report(error);
				}),
			seconds * 800,
		);
	};
	await schedule();
	return () => {
		closed = true;
		clearTimeout(timer);
	};
}
