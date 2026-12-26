import type { IDataObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { bytesToHex, hexToBytes } from '../../../shared/params';
import { PushCodes, TxtTypes } from '../../../shared/codes';
import { buildGroupTextPacket, computeGroupTextPacketHash } from '../../../shared/channelHash';
import type { OperationHandler } from '../../operationHelpers';
import { call, asObject, OK, str, num, channelIndex } from '../../operationHelpers';
import { startReplyWatcher } from '../../replyWatcher';
import { reliableSend } from './directDelivery';
import { reliableChannelSend, sendChannelTxtRaw, resolveRelayCandidates } from './channelDelivery';

function asObjectArray(value: unknown): IDataObject[] {
	return Array.isArray(value) ? value.map(asObject) : [asObject(value)];
}

function checkDelivery(txtType: number, reliable: boolean) {
	if (txtType === TxtTypes.SignedPlain)
		throw new Error('Signed Plain is receive-only on Companion. Use Plain for outgoing messages.');
	if (![0, 1, 3].includes(txtType)) throw new Error('Unsupported message text type');
	if (reliable && txtType !== TxtTypes.Plain)
		throw new Error(
			'CLI messages have no delivery ACK. Disable Reliable Delivery and wait for a reply instead.',
		);
}

export const messageOperations: Record<string, OperationHandler> = {
	'message:sendDirect': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'contactPublicKey', i));
		const txtType = Number(ctx.getNodeParameter('txtType', i, TxtTypes.Plain));
		const reliableDelivery = ctx.getNodeParameter('reliableDelivery', i, false) as boolean;
		checkDelivery(txtType, reliableDelivery);

		if (!reliableDelivery) {
			// fire-and-forget: one send, surface ackCode so the user can pass it to a
			// later Await Delivery without translating field names.
			const result = (await call(
				conn,
				'sendTextMessage',
				publicKey,
				str(ctx, 'message', i),
				txtType,
			)) as { expectedAckCrc?: number } | undefined;
			if (!result) {
				return { sent: true };
			}
			const ackCode = Number(result.expectedAckCrc);
			return { ...asObject(result), ackCode: Number.isFinite(ackCode) ? ackCode : null };
		}

		// reliable mode: retry along path, then flood. Throws on final non-delivery so
		// the node turns red; Continue On Fail still lets workflows branch on it as data.
		// Defaults are passed to getNodeParameter explicitly: n8n throws "Could not get
		// parameter" when a value isn't saved AND no default was supplied.
		const perAttemptTimeoutMs = Number(ctx.getNodeParameter('ackTimeoutMs', i, 15000)) || 15000;
		const pathRetries = Math.max(0, Number(ctx.getNodeParameter('pathRetries', i, 2)));
		const floodRetries = Math.max(0, Number(ctx.getNodeParameter('floodRetries', i, 2)));
		const forceFlood = ctx.getNodeParameter('forceFlood', i, false) as boolean;
		const resetPathOnFloodFallback = ctx.getNodeParameter(
			'resetPathOnFloodFallback',
			i,
			true,
		) as boolean;

		const result = await reliableSend(conn, {
			publicKey,
			message: str(ctx, 'message', i),
			txtType,
			pathRetries,
			floodRetries,
			forceFlood,
			resetPathOnFloodFallback,
			perAttemptTimeoutMs,
		});

		if (!result.delivered) {
			throw new NodeOperationError(
				ctx.getNode(),
				`MeshCore message delivery not confirmed after ${result.attempts} attempt(s)`,
				{
					itemIndex: i,
					description: `Tried ${pathRetries} path + ${floodRetries} flood attempt(s)${forceFlood ? ' (force flood)' : ''}, ${perAttemptTimeoutMs}ms per attempt`,
				},
			);
		}

		return {
			...asObject(result.lastSent),
			ackCode: result.ackCode,
			delivered: true,
			phase: result.phase,
			attempts: result.attempts,
			roundTrip: result.roundTrip,
		};
	},
	'message:awaitDelivery': async (conn, ctx, i) => {
		const ackCode = num(ctx, 'ackCode', i);
		const timeoutMs = Number(ctx.getNodeParameter('ackTimeoutMs', i, 15000)) || 15000;
		const expect = conn.expectPush<{ ackCode: number; roundTrip: number }>(PushCodes.SendConfirmed);
		const confirmed = await expect.match((p) => p.ackCode === ackCode, timeoutMs);
		return { ackCode, delivered: confirmed !== null, roundTrip: confirmed?.roundTrip ?? null };
	},
	'message:sendChannel': async (conn, ctx, i) => {
		const channelIdx = channelIndex(ctx, i);
		const text = str(ctx, 'message', i);
		const reliableDelivery = ctx.getNodeParameter('reliableDelivery', i, false) as boolean;

		if (!reliableDelivery) {
			await call(conn, 'sendChannelTextMessage', channelIdx, text);
			return OK;
		}

		// Resolve our own advName (firmware embeds "<advName>: <text>" inside the
		// group payload; we must match it byte-for-byte to compute the on-air hash)
		// and the channel's 16-byte symmetric secret (AES key + HMAC material).
		const self = (await call(conn, 'getSelfInfo', 10000)) as { name?: unknown };
		const advName = String((self?.name as string) ?? '');
		const channel = (await call(conn, 'getChannel', channelIdx)) as { secret?: unknown };
		const secretBytes = channel?.secret;
		if (!(secretBytes instanceof Uint8Array) && !Array.isArray(secretBytes)) {
			throw new NodeOperationError(
				ctx.getNode(),
				`MeshCore channel ${channelIdx} has no secret available; cannot compute on-air packet hash for reliable send`,
				{ itemIndex: i },
			);
		}
		const channelSecret = Buffer.from(secretBytes as Uint8Array);

		const retries = Math.max(1, Number(ctx.getNodeParameter('channelRetries', i, 3)));
		const perAttemptTimeoutMs =
			Number(ctx.getNodeParameter('channelEchoTimeoutMs', i, 8000)) || 8000;

		// Same timestamp on every attempt, so every attempt hashes the same and the mesh
		// dedupes the retries instead of showing them twice.
		const senderTimestamp = Math.floor(Date.now() / 1000);
		const { hash: expectedHash } = computeGroupTextPacketHash(
			channelSecret,
			advName,
			text,
			senderTimestamp,
		);
		const result = await reliableChannelSend(conn, {
			expectedHash,
			send: () => sendChannelTxtRaw(conn, channelIdx, senderTimestamp, text),
			retries,
			perAttemptTimeoutMs,
		});

		if (!result.delivered) {
			throw new NodeOperationError(
				ctx.getNode(),
				`MeshCore channel broadcast not heard back after ${result.attempts} attempt(s)`,
				{
					itemIndex: i,
					description: `No neighbor retransmission of expected packet hash ${result.expectedHashHex} was heard within ${perAttemptTimeoutMs}ms per attempt. The mesh may be empty in range, or no node is configured to repeat on this channel.`,
				},
			);
		}

		// Resolve the relay's pubkey-prefix against the contact list. Done lazily
		// (only on success) so the happy path isn't paying for getContacts.
		const heard = result.firstHeard!;
		let relayCandidates: ReturnType<typeof resolveRelayCandidates> = [];
		if (heard.relayHashPrefixHex) {
			try {
				const contacts = ((await call(conn, 'getContacts')) ?? []) as unknown[];
				relayCandidates = resolveRelayCandidates(contacts, heard.relayHashPrefixHex);
			} catch {
				// non-fatal: still report the raw prefix below
			}
		}

		return {
			delivered: true,
			attempts: result.attempts,
			firstHeardSnr: heard.snr,
			firstHeardRssi: heard.rssi,
			firstHeardHops: heard.hops,
			firstHeardHashSize: heard.hashSize,
			// hex of the full on-air path: hops * hashSize bytes, each chunk a
			// publicKey prefix of one repeater along the route we just heard.
			firstHeardPath: heard.fullPathHex,
			// raw bytes of the LAST hop only (the immediate retransmitter we heard)
			firstRelayHashPrefix: heard.relayHashPrefixHex,
			// resolved contact(s) — empty if unknown to us, multiple if the short
			// hash prefix collides; ambiguous resolution is the workflow's call.
			firstRelayCandidates: relayCandidates,
			expectedPacketHash: result.expectedHashHex,
		};
	},
	'message:sendDirectAwaitReply': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'contactPublicKey', i));
		const txtType = Number(ctx.getNodeParameter('txtType', i, TxtTypes.Plain));
		const replyTimeoutMs = num(ctx, 'replyTimeoutMs', i) || 30000;
		const reliableDelivery = ctx.getNodeParameter('reliableDelivery', i, false) as boolean;
		checkDelivery(txtType, reliableDelivery);
		// arm the reply watcher BEFORE any send so a fast reply during the send loop is buffered
		const watcher = await startReplyWatcher(conn, publicKey);
		try {
			if (reliableDelivery) {
				const perAttemptTimeoutMs = Number(ctx.getNodeParameter('ackTimeoutMs', i, 15000)) || 15000;
				const pathRetries = Math.max(0, Number(ctx.getNodeParameter('pathRetries', i, 2)));
				const floodRetries = Math.max(0, Number(ctx.getNodeParameter('floodRetries', i, 2)));
				const forceFlood = ctx.getNodeParameter('forceFlood', i, false) as boolean;
				const resetPathOnFloodFallback = ctx.getNodeParameter(
					'resetPathOnFloodFallback',
					i,
					true,
				) as boolean;
				const send = await reliableSend(conn, {
					publicKey,
					message: str(ctx, 'message', i),
					txtType,
					pathRetries,
					floodRetries,
					forceFlood,
					resetPathOnFloodFallback,
					perAttemptTimeoutMs,
				});
				if (!send.delivered) {
					throw new NodeOperationError(
						ctx.getNode(),
						`MeshCore message delivery not confirmed after ${send.attempts} attempt(s)`,
						{
							itemIndex: i,
							description: `Tried ${pathRetries} path + ${floodRetries} flood attempt(s)${forceFlood ? ' (force flood)' : ''}, ${perAttemptTimeoutMs}ms per attempt`,
						},
					);
				}
				const reply = await watcher.wait(replyTimeoutMs);
				return {
					...asObject(send.lastSent),
					ackCode: send.ackCode,
					delivered: true,
					phase: send.phase,
					attempts: send.attempts,
					roundTrip: send.roundTrip,
					replied: reply !== null,
					reply: reply ?? null,
				};
			}
			const sent = await call(conn, 'sendTextMessage', publicKey, str(ctx, 'message', i), txtType);
			const reply = await watcher.wait(replyTimeoutMs);
			return { ...asObject(sent), replied: reply !== null, reply: reply ?? null };
		} finally {
			watcher.cancel();
		}
	},
	'message:sendChannelWithNickname': async (conn, ctx, i) => {
		const channelIdx = channelIndex(ctx, i);
		const nickname = str(ctx, 'nickname', i);
		if (!nickname.trim()) {
			throw new Error('Nickname is required — it becomes the author shown in the channel');
		}
		// The secret is read from the device, used to build the packet, and dropped — it is
		// deliberately never part of the node's output.
		const channel = await call<{ secret?: Uint8Array }>(conn, 'getChannel', channelIdx);
		const secret = Buffer.from(channel?.secret ?? []);
		if (secret.length < 16) {
			throw new Error(
				`Channel ${channelIdx} returned no usable secret (${secret.length} bytes) — is that slot configured?`,
			);
		}
		// Every repeater sizes the hash it appends by the packed path-length byte we set
		// here, so it has to match the mesh's own path-hash mode — the device uses
		// `path_hash_mode + 1` for its channel sends.
		const info = asObject(await call(conn, 'deviceQuery'));
		const hashSize = Number(info.pathHashSize) || 1;

		// One timestamp for every attempt: retries must hash identically or the mesh shows
		// them as separate messages instead of deduping them.
		const { frame, hash, truncated } = buildGroupTextPacket(
			secret,
			nickname,
			str(ctx, 'message', i),
			Math.floor(Date.now() / 1000),
			hashSize,
		);
		const priority = num(ctx, 'priority', i);
		const sent: IDataObject = {
			channelIdx,
			nickname,
			pathHashSize: hashSize,
			packetHash: bytesToHex(hash),
			packetBytes: frame.length,
			truncated,
		};

		if (!(ctx.getNodeParameter('reliableDelivery', i, false) as boolean)) {
			await call(conn, 'sendRawPacket', frame, priority);
			return { success: true, ...sent };
		}

		const retries = Math.max(1, Number(ctx.getNodeParameter('channelRetries', i, 3)));
		const perAttemptTimeoutMs =
			Number(ctx.getNodeParameter('channelEchoTimeoutMs', i, 8000)) || 8000;
		const result = await reliableChannelSend(conn, {
			expectedHash: hash,
			send: async () => {
				await call(conn, 'sendRawPacket', frame, priority);
			},
			retries,
			perAttemptTimeoutMs,
		});

		if (!result.delivered) {
			throw new NodeOperationError(
				ctx.getNode(),
				`MeshCore channel broadcast not heard back after ${result.attempts} attempt(s)`,
				{
					itemIndex: i,
					description: `No neighbor retransmission of expected packet hash ${result.expectedHashHex} was heard within ${perAttemptTimeoutMs}ms per attempt. The mesh may be empty in range, or no node is configured to repeat on this channel.`,
				},
			);
		}

		const heard = result.firstHeard!;
		let relayCandidates: ReturnType<typeof resolveRelayCandidates> = [];
		if (heard.relayHashPrefixHex) {
			try {
				const contacts = ((await call(conn, 'getContacts')) ?? []) as unknown[];
				relayCandidates = resolveRelayCandidates(contacts, heard.relayHashPrefixHex);
			} catch {
				// non-fatal: the raw prefix is still reported below
			}
		}
		return {
			success: true,
			delivered: true,
			attempts: result.attempts,
			...sent,
			firstHeardSnr: heard.snr,
			firstHeardRssi: heard.rssi,
			firstHeardHops: heard.hops,
			firstHeardHashSize: heard.hashSize,
			firstHeardPath: heard.fullPathHex,
			firstRelayHashPrefix: heard.relayHashPrefixHex,
			firstRelayCandidates: relayCandidates,
		};
	},
	'message:getWaiting': async (conn) => asObjectArray(await call(conn, 'getWaitingMessages')),
	'message:syncNext': async (conn) => {
		const message = await call(conn, 'syncNextMessage');
		return message ? asObject(message) : { noMoreMessages: true };
	},
};
