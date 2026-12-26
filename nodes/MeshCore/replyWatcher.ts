import type { IDataObject } from 'n8n-workflow';
import type { SharedConnection } from '../shared/ConnectionManager';
import { bytesToHex, normalizeBytesDeep } from '../shared/params';

/**
 * Arm a reply watcher BEFORE sending, then call `wait(timeoutMs)` to bound how long to
 * wait for the first incoming direct message from `targetPublicKey` (matched by the
 * 6-byte sender prefix; meshcore.js's raw `pubKeyPrefix` field — renamed only at the
 * output normalizer). The watcher uses the shared message-hub, so concurrent triggers
 * still receive every message. Call `cancel()` if you abandon the wait (e.g. on send
 * failure) so the subscription is released.
 */
interface ReplyWatcher {
	wait(timeoutMs: number): Promise<IDataObject | null>;
	cancel(): void;
}

const pendingPeers = new WeakMap<SharedConnection, Set<string>>();

export async function startReplyWatcher(
	conn: SharedConnection,
	targetPublicKey: Buffer,
): Promise<ReplyWatcher> {
	const prefixHex = bytesToHex(targetPublicKey.subarray(0, 6));
	// The protocol identifies only the sender prefix. Two simultaneous waiters
	// for the same sender could otherwise claim a single answer.
	const peers = pendingPeers.get(conn) ?? new Set<string>();
	pendingPeers.set(conn, peers);
	if (peers.has(prefixHex)) throw new Error('Already awaiting a reply from this contact');
	peers.add(prefixHex);
	let armed = false;
	try {
		await conn.flushMessages();
		const watcher = watchNewMessages(conn, prefixHex, peers);
		armed = true;
		return watcher;
	} finally {
		if (!armed) peers.delete(prefixHex);
	}
}

function watchNewMessages(
	conn: SharedConnection,
	prefixHex: string,
	peers: Set<string>,
): ReplyWatcher {
	let buffered: IDataObject | null = null;
	let pendingResolve: ((value: IDataObject | null) => void) | null = null;
	let cancelled = false;

	const unsubscribe = conn.subscribeMessages((message) => {
		if (cancelled) {
			return;
		}
		const contactMessage = (message as { contactMessage?: { pubKeyPrefix?: unknown } })
			?.contactMessage;
		if (!contactMessage?.pubKeyPrefix) {
			return;
		}
		if (bytesToHex(contactMessage.pubKeyPrefix as Uint8Array) !== prefixHex) {
			return;
		}
		const normalized = normalizeBytesDeep(contactMessage) as IDataObject;
		if (pendingResolve) {
			const resolve = pendingResolve;
			pendingResolve = null;
			resolve(normalized);
		} else if (buffered === null) {
			buffered = normalized;
		}
	}, false);

	// internal teardown: just stop listening + flag. Kept separate from the public cancel
	// so the wait-resolve path can use it without re-entering its own pending-resolve.
	const teardown = () => {
		if (cancelled) {
			return;
		}
		cancelled = true;
		peers.delete(prefixHex);
		unsubscribe();
	};

	return {
		wait: (timeoutMs) =>
			new Promise<IDataObject | null>((resolve) => {
				if (buffered !== null) {
					const value = buffered;
					buffered = null;
					teardown();
					resolve(value);
					return;
				}
				if (cancelled) {
					resolve(null);
					return;
				}
				const timer = setTimeout(() => {
					pendingResolve = null;
					teardown();
					resolve(null);
				}, timeoutMs);
				pendingResolve = (value) => {
					clearTimeout(timer);
					teardown();
					resolve(value);
				};
			}),
		cancel: () => {
			teardown();
			if (pendingResolve) {
				const resolve = pendingResolve;
				pendingResolve = null;
				resolve(null);
			}
		},
	};
}
