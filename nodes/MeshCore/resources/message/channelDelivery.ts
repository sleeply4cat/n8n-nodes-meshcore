import type { SharedConnection } from '../../../shared/ConnectionManager';
import { PushCodes, ResponseCodes, TxtTypes } from '../../../shared/codes';
import {
	PAYLOAD_TYPE_GRP_TXT,
	buffersEqual,
	computePacketHash,
	parseRxFrame,
} from '../../../shared/channelHash';

/**
 * Send one CMD_SEND_CHANNEL_TXT_MSG frame with an explicit `senderTimestamp` (so
 * retries share the same timestamp → same packet hash on air → repeaters dedupe
 * and receivers don't surface duplicates) and wait for the device's RESP_CODE_OK.
 */
export async function sendChannelTxtRaw(
	conn: SharedConnection,
	channelIdx: number,
	senderTimestamp: number,
	text: string,
): Promise<void> {
	return conn.run(
		(c) =>
			new Promise<void>((resolve, reject) => {
				const off = () => {
					c.off(ResponseCodes.Ok, onOk);
					c.off(ResponseCodes.Err, onErr);
				};
				const onOk = () => {
					off();
					resolve();
				};
				const onErr = (response: unknown) => {
					off();
					const errCode = (response as { errCode?: unknown } | null)?.errCode;
					reject(
						new Error(
							`MeshCore device returned ERR for SEND_CHANNEL_TXT_MSG${errCode != null ? ` (errCode=${String(errCode)})` : ''}`,
						),
					);
				};
				c.once(ResponseCodes.Ok, onOk);
				c.once(ResponseCodes.Err, onErr);
				const fn = (c as Record<string, unknown>).sendCommandSendChannelTxtMsg as
					| ((t: number, ch: number, ts: number, txt: string) => Promise<void>)
					| undefined;
				if (typeof fn !== 'function') {
					off();
					reject(new Error('meshcore.js does not implement "sendCommandSendChannelTxtMsg"'));
					return;
				}
				fn.call(c, TxtTypes.Plain, channelIdx, senderTimestamp, text).catch((e: unknown) => {
					off();
					reject(
						e instanceof Error
							? e
							: new Error(
									'sendCommandSendChannelTxtMsg failed: device returned an error or did not respond',
								),
					);
				});
			}),
	);
}

interface ReliableChannelOptions {
	/** On-air hash of the packet each attempt puts on the radio; retries must repeat it. */
	expectedHash: Buffer;
	/** Transmit one attempt. Must produce a packet hashing to `expectedHash` every time. */
	send: () => Promise<void>;
	retries: number;
	perAttemptTimeoutMs: number;
}

interface HeardEcho {
	snr: number;
	rssi: number;
	/** Hex of the LAST hop appended to the on-air path — that's our immediate
	 * retransmitter's publicKey prefix (firmware appends `hashSize` bytes of its
	 * own pubKey, see `Identity::copyHashTo`). May be empty if hops=0 (we heard
	 * our own packet from someone who marked it do-not-retransmit, unusual). */
	relayHashPrefixHex: string;
	/** Full hex of the path field as it was on the wire — `hops * hashSize` bytes,
	 * each chunk a 1..4-byte publicKey prefix of one repeater along the route. */
	fullPathHex: string;
	/** Total hops accumulated in the heard frame — usually 1 for a direct neighbor. */
	hops: number;
	hashSize: number;
}

interface ReliableChannelResult {
	delivered: boolean;
	attempts: number;
	firstHeard: HeardEcho | null;
	expectedHashHex: string;
}

/**
 * Send a channel (broadcast) message reliably. The channel protocol has no
 * per-recipient ACK, so "reliable" here means: at least one neighbor heard our
 * broadcast and retransmitted it on the radio (the only signal of mesh propagation
 * available to a single node). We compute the on-air packet hash locally and
 * watch `PUSH_CODE_LOG_RX_DATA` for a frame whose hash matches.
 *
 * Retries must reuse the SAME senderTimestamp + text → SAME packet hash → repeaters
 * dedupe via their hashSeen table and receivers don't get duplicate UI entries
 * (same idea as the direct-message retry path).
 *
 * The transmit step is a callback so this works for both ways of putting a channel
 * message on the air: the device's own `CMD_SEND_CHANNEL_TXT_MSG`, and a packet we
 * assembled ourselves to carry a custom nickname. The echo is the same either way — the
 * hash covers the payload, and neither the sender's identity nor the route is in it.
 */
export async function reliableChannelSend(
	conn: SharedConnection,
	opts: ReliableChannelOptions,
): Promise<ReliableChannelResult> {
	const { expectedHash, send, retries, perAttemptTimeoutMs } = opts;

	let heard: HeardEcho | null = null;
	let pendingResolve: ((h: HeardEcho | null) => void) | null = null;

	const unsubscribe = conn.subscribe(PushCodes.LogRxData, (raw) => {
		if (heard !== null) return;
		const frame = raw as { lastSnr?: number; lastRssi?: number; raw?: unknown };
		const rawBytes =
			frame.raw instanceof Uint8Array
				? frame.raw
				: Array.isArray(frame.raw)
					? Uint8Array.from(frame.raw as number[])
					: null;
		if (!rawBytes) return;
		const parsed = parseRxFrame(rawBytes);
		if (!parsed || parsed.payloadType !== PAYLOAD_TYPE_GRP_TXT) return;
		const hash = computePacketHash(PAYLOAD_TYPE_GRP_TXT, parsed.payload);
		if (!buffersEqual(hash, expectedHash)) return;
		// The LAST hop appended to the path is the most recent retransmitter — i.e.
		// the neighbor we just heard. Each hop's bytes are a prefix of that node's
		// publicKey (Identity::copyHashTo just memcpy's the first `hashSize` bytes).
		const relayHash =
			parsed.hops > 0
				? parsed.path.subarray(parsed.path.length - parsed.hashSize)
				: Buffer.alloc(0);
		heard = {
			snr: Number(frame.lastSnr ?? 0),
			rssi: Number(frame.lastRssi ?? 0),
			relayHashPrefixHex: relayHash.toString('hex'),
			fullPathHex: parsed.path.toString('hex'),
			hops: parsed.hops,
			hashSize: parsed.hashSize,
		};
		if (pendingResolve) {
			const r = pendingResolve;
			pendingResolve = null;
			r(heard);
		}
	});

	const waitForEcho = (timeoutMs: number) =>
		new Promise<HeardEcho | null>((resolve) => {
			if (heard) {
				resolve(heard);
				return;
			}
			const timer = setTimeout(() => {
				pendingResolve = null;
				resolve(null);
			}, timeoutMs);
			pendingResolve = (h) => {
				clearTimeout(timer);
				resolve(h);
			};
		});

	let attempts = 0;
	try {
		for (let i = 0; i < retries; i++) {
			attempts++;
			await send();
			const echo = await waitForEcho(perAttemptTimeoutMs);
			if (echo) {
				return {
					delivered: true,
					attempts,
					firstHeard: echo,
					expectedHashHex: expectedHash.toString('hex'),
				};
			}
		}
		return {
			delivered: false,
			attempts,
			firstHeard: null,
			expectedHashHex: expectedHash.toString('hex'),
		};
	} finally {
		unsubscribe();
	}
}

/**
 * Try to resolve a path-hash prefix back to a known contact. Each repeater
 * appends `hashSize` raw bytes of its own publicKey to the path; if any known
 * contact's publicKey starts with the same bytes, it's a candidate. With the
 * default 1-byte hashSize multiple contacts may collide, so we return ALL
 * candidates rather than picking one — the workflow can decide.
 */
export function resolveRelayCandidates(
	contacts: unknown[],
	relayHashPrefixHex: string,
): Array<{ publicKey: string; name: string; type: number | null }> {
	if (!relayHashPrefixHex) return [];
	const out: Array<{ publicKey: string; name: string; type: number | null }> = [];
	for (const c of contacts) {
		if (!c || typeof c !== 'object') continue;
		const rec = c as { publicKey?: unknown; advName?: unknown; type?: unknown };
		const pk = rec.publicKey;
		const pkHex =
			pk instanceof Uint8Array
				? Buffer.from(pk).toString('hex')
				: typeof pk === 'string'
					? pk.toLowerCase()
					: null;
		if (!pkHex || !pkHex.startsWith(relayHashPrefixHex.toLowerCase())) continue;
		out.push({
			publicKey: pkHex,
			name: typeof rec.advName === 'string' ? rec.advName : '',
			type: typeof rec.type === 'number' ? rec.type : null,
		});
	}
	return out;
}
