import type { SharedConnection } from '../../../shared/ConnectionManager';
import { PushCodes, ResponseCodes } from '../../../shared/codes';
import { call } from '../../operationHelpers';

interface ReliableSendOptions {
	publicKey: Buffer;
	message: string;
	txtType: number;
	pathRetries: number;
	floodRetries: number;
	forceFlood: boolean;
	/** When true (default), clear the cached route before the flood phase. */
	resetPathOnFloodFallback: boolean;
	perAttemptTimeoutMs: number;
}

interface ReliableSendResult {
	delivered: boolean;
	ackCode: number | null;
	attempts: number;
	phase: 'path' | 'flood' | null;
	roundTrip: number | null;
	lastSent: SentResponse | null;
}

interface SentResponse {
	result: number;
	expectedAckCrc: number;
	estTimeout: number;
}

/**
 * Send one CMD_SEND_TXT_MSG frame with explicit `attempt` and `senderTimestamp`,
 * waiting for the device's RESP_CODE_SENT (or RESP_CODE_ERR). The pair drives the
 * firmware's `expected_ack = sha256(timestamp || (attempt & 3) || text || senderKey)`
 * computation (BaseChatMesh::composeMsgPacket): a stable timestamp across retries
 * means the receiver recognizes the retries as the SAME logical message and does not
 * surface duplicates in its UI, while the incremented attempt makes each on-air
 * packet hash-unique so the mesh can flood every attempt without collapsing them.
 *
 * Uses meshcore.js's low-level `sendCommandSendTxtMsg` directly because the
 * high-level `sendTextMessage` hardcodes `attempt = 0` and re-stamps a fresh
 * `Date.now()` per call — which is what produced "duplicates on the receiver" when
 * we used it for retries.
 */
async function sendTxtRaw(
	conn: SharedConnection,
	txtType: number,
	attempt: number,
	senderTimestamp: number,
	publicKey: Buffer,
	text: string,
	onExpected: (code: number) => void,
): Promise<SentResponse> {
	return conn.run(
		(c) =>
			new Promise<SentResponse>((resolve, reject) => {
				const off = () => {
					c.off(ResponseCodes.Sent, onSent);
					c.off(ResponseCodes.Err, onErr);
				};
				const onSent = (response: unknown) => {
					off();
					// SENT and its ACK can arrive in the same TCP read.
					const sent = response as SentResponse;
					onExpected(Number(sent.expectedAckCrc));
					resolve(sent);
				};
				const onErr = (response: unknown) => {
					off();
					const errCode = (response as { errCode?: unknown } | null)?.errCode;
					reject(
						new Error(
							`MeshCore device returned ERR for SEND_TXT_MSG${errCode != null ? ` (errCode=${String(errCode)})` : ''}`,
						),
					);
				};
				c.once(ResponseCodes.Sent, onSent);
				c.once(ResponseCodes.Err, onErr);

				const fn = (c as Record<string, unknown>).sendCommandSendTxtMsg as
					| ((t: number, a: number, ts: number, pk: Uint8Array, txt: string) => Promise<void>)
					| undefined;
				if (typeof fn !== 'function') {
					off();
					reject(
						new Error(
							'meshcore.js does not implement "sendCommandSendTxtMsg" (needs a protocol extension)',
						),
					);
					return;
				}
				fn.call(c, txtType, attempt, senderTimestamp, publicKey, text).catch((e: unknown) => {
					off();
					reject(
						e instanceof Error
							? e
							: new Error(
									'sendCommandSendTxtMsg failed: device returned an error or did not respond',
								),
					);
				});
			}),
	);
}

/**
 * Send a direct text message with retry policy that mirrors the MeshCore app: a path
 * phase (up to N attempts using the stored route, if any) followed by a flood phase
 * (M attempts after a path reset, since the device will keep using the cached route
 * until it's cleared). Retries fire immediately on per-attempt timeout (no backoff).
 * When `forceFlood` is set, the path phase is skipped after an upfront resetPath.
 *
 * Two safety nets for the ack handling:
 *  1. A STABLE `senderTimestamp` is used for the whole logical send, and `attempt`
 *     is monotonic — so the receiver de-duplicates retries instead of surfacing them
 *     as separate messages to the user (see `sendTxtRaw` for the firmware contract).
 *  2. Ack matching is CUMULATIVE: every attempt's `expectedAckCrc` (returned by the
 *     device in RESP_CODE_SENT) goes into a shared set, and a single SendConfirmed
 *     subscriber resolves on the first push whose ackCode is in that set. A late
 *     ack from attempt #1 arriving during attempt #2's wait is recognized as
 *     "delivered" and short-circuits the loop instead of being silently dropped.
 */
export async function reliableSend(
	conn: SharedConnection,
	opts: ReliableSendOptions,
): Promise<ReliableSendResult> {
	const {
		publicKey,
		message,
		txtType,
		pathRetries,
		floodRetries,
		forceFlood,
		resetPathOnFloodFallback,
		perAttemptTimeoutMs,
	} = opts;

	// Stable timestamp for the WHOLE logical send. With matching `(timestamp, attempt&3,
	// text)` across our retries, the receiver's firmware treats them as the same logical
	// message and does not produce duplicates in its UI.
	const senderTimestamp = Math.floor(Date.now() / 1000);

	const expectedAckCodes = new Set<number>();
	const phaseByAck = new Map<number, 'path' | 'flood'>();
	let confirmed: { ackCode: number; roundTrip: number } | null = null;
	let pendingResolve: ((c: { ackCode: number; roundTrip: number }) => void) | null = null;

	const unsubscribe = conn.subscribe(PushCodes.SendConfirmed, (raw) => {
		if (confirmed !== null) {
			return;
		}
		const payload = raw as { ackCode?: unknown; roundTrip?: unknown };
		const ackCode = Number(payload.ackCode);
		if (!Number.isFinite(ackCode) || !expectedAckCodes.has(ackCode)) {
			return;
		}
		confirmed = { ackCode, roundTrip: Number(payload.roundTrip) };
		if (pendingResolve) {
			const resolve = pendingResolve;
			pendingResolve = null;
			resolve(confirmed);
		}
	});

	const waitForAck = (timeoutMs: number) =>
		new Promise<{ ackCode: number; roundTrip: number } | null>((resolve) => {
			if (confirmed) {
				resolve(confirmed);
				return;
			}
			const timer = setTimeout(() => {
				pendingResolve = null;
				resolve(null);
			}, timeoutMs);
			pendingResolve = (c) => {
				clearTimeout(timer);
				resolve(c);
			};
		});

	let attempts = 0;
	let lastSent: SentResponse | null = null;
	// Monotonic attempt byte across the whole reliable send (firmware masks to 2 bits
	// internally; we keep counting for the on-air payload hash to stay unique).
	let attemptByte = 0;

	const finish = (phase: 'path' | 'flood' | null): ReliableSendResult => {
		if (confirmed) {
			return {
				delivered: true,
				ackCode: confirmed.ackCode,
				attempts,
				phase: phaseByAck.get(confirmed.ackCode) ?? phase,
				roundTrip: confirmed.roundTrip,
				lastSent,
			};
		}
		return { delivered: false, ackCode: null, attempts, phase: null, roundTrip: null, lastSent };
	};

	try {
		const tryPhase = async (phase: 'path' | 'flood', maxAttempts: number): Promise<boolean> => {
			for (let i = 0; i < maxAttempts; i++) {
				attempts++;
				lastSent = await sendTxtRaw(
					conn,
					txtType,
					attemptByte++,
					senderTimestamp,
					publicKey,
					message,
					(ackCode) => {
						if (Number.isFinite(ackCode)) {
							expectedAckCodes.add(ackCode);
							phaseByAck.set(ackCode, phase);
						}
					},
				);
				const result = await waitForAck(perAttemptTimeoutMs);
				if (result !== null) {
					return true;
				}
			}
			return false;
		};

		if (!forceFlood && pathRetries > 0 && (await tryPhase('path', pathRetries))) {
			return finish('path');
		}
		if (floodRetries > 0 && (forceFlood || resetPathOnFloodFallback)) {
			await call(conn, 'resetPath', publicKey);
		}
		if (floodRetries > 0 && (await tryPhase('flood', floodRetries))) {
			return finish('flood');
		}

		return finish(null);
	} finally {
		unsubscribe();
	}
}
