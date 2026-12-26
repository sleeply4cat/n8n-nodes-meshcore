import type { IDataObject } from 'n8n-workflow';
import { hexToBytes } from '../../../shared/params';
import { encodePathLen, enrichContactRecord } from '../../../shared/contactPath';
import { decodePacket } from '../../../shared/packetCodec';
import type { OperationHandler } from '../../operationHelpers';
import { call, optionalHex, asObject, OK, str, num } from '../../operationHelpers';

/**
 * Normalize a contact for output (Get Many / Find / Get by Key). Decoding of the
 * packed `outPathLen` + `outPath` lives in `shared/contactPath.ts` because the trigger
 * does the same enrichment for the NewAdvert push (which carries the same
 * contact-record shape).
 */
function contactJson(contact: unknown): IDataObject {
	if (contact && typeof contact === 'object') {
		const c = enrichContactRecord({ ...(contact as Record<string, unknown>) });
		return asObject(c);
	}
	return asObject(contact);
}

export const contactOperations: Record<string, OperationHandler> = {
	'contact:getAll': async (conn, ctx, i) => {
		if (ctx.getNodeParameter('incremental', i, false)) {
			const page = await call<{ contacts: unknown[]; mostRecentLastmod: number }>(
				conn,
				'getContactPage',
				Number(ctx.getNodeParameter('since', i, 0)),
			);
			return {
				contacts: page.contacts.map(contactJson),
				mostRecentLastmod: page.mostRecentLastmod,
			};
		}
		const contacts = (await call<unknown[]>(conn, 'getContacts')) ?? [];
		return contacts.map(contactJson);
	},
	'contact:findByName': async (conn, ctx, i) => {
		const contact = await call(conn, 'findContactByName', str(ctx, 'name', i));
		return contact ? contactJson(contact) : { found: false };
	},
	'contact:findByPublicKeyPrefix': async (conn, ctx, i) => {
		const contact = await call(
			conn,
			'findContactByPublicKeyPrefix',
			hexToBytes(str(ctx, 'publicKeyPrefix', i)),
		);
		return contact ? contactJson(contact) : { found: false };
	},
	'contact:remove': async (conn, ctx, i) => {
		await call(conn, 'removeContact', hexToBytes(str(ctx, 'publicKey', i)));
		return OK;
	},
	'contact:share': async (conn, ctx, i) => {
		await call(conn, 'shareContact', hexToBytes(str(ctx, 'publicKey', i)));
		return OK;
	},
	'contact:export': async (conn, ctx, i) => {
		const hex = str(ctx, 'exportPublicKey', i).trim();
		const arg = hex ? hexToBytes(hex) : null;
		const exported = asObject(await call(conn, 'exportContact', arg));
		// The export IS an advert packet, so decode it rather than hand back only hex:
		// name, node type, location, public key, and whether the signature holds.
		const packetHex = String(exported.advertPacketBytes ?? '');
		if (!packetHex) {
			return exported;
		}
		try {
			const decoded = await decodePacket(Buffer.from(packetHex, 'hex'), { verifyAdverts: true });
			return { ...exported, advert: (decoded.parsed ?? {}) as IDataObject };
		} catch {
			// a packet we cannot parse is still worth returning as bytes
			return exported;
		}
	},
	'contact:import': async (conn, ctx, i) => {
		const packet = hexToBytes(str(ctx, 'advertPacket', i));
		const { parsed } = await decodePacket(packet, { verifyAdverts: true });
		if (parsed?.signatureValid !== true || typeof parsed.publicKey !== 'string') {
			throw new Error('Import requires a valid signed contact advert');
		}
		const key = hexToBytes(parsed.publicKey);
		await call(conn, 'importContact', packet);
		// OK only enqueues a loopback packet. The firmware may still discard it
		// as a duplicate, or only emit NewAdvert under its contact policy.
		for (const delay of [0, 50, 150]) {
			if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
			const contact = await call<{ lastAdvert: number } | null>(conn, 'getContactByKey', key);
			if (contact && contact.lastAdvert >= Number(parsed.timestamp)) return OK;
		}
		throw new Error(
			'Contact import not confirmed. Check the contact policy and capacity, or use a fresh advert',
		);
	},
	'contact:resetPath': async (conn, ctx, i) => {
		await call(conn, 'resetPath', hexToBytes(str(ctx, 'publicKey', i)));
		return OK;
	},
	'contact:addOrUpdate': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'publicKey', i));
		const width = Number(ctx.getNodeParameter('routeHashSize', i, 1) ?? 1);
		const outPath = optionalHex(str(ctx, 'outPath', i));
		await call(
			conn,
			'addOrUpdateContact',
			publicKey,
			num(ctx, 'type', i),
			num(ctx, 'flags', i),
			encodePathLen(outPath.length / width, width),
			outPath,
			str(ctx, 'name', i),
			num(ctx, 'lastAdvert', i),
			num(ctx, 'latitude', i),
			num(ctx, 'longitude', i),
		);
		return OK;
	},
	'contact:setPath': async (conn, ctx, i) => {
		const publicKey = hexToBytes(str(ctx, 'publicKey', i));
		const contact = await call(conn, 'findContactByPublicKeyPrefix', publicKey);
		if (!contact) {
			return { found: false };
		}
		const path = optionalHex(str(ctx, 'path', i));
		const width = Number(ctx.getNodeParameter('routeHashSize', i, 1) ?? 1);
		await call(conn, 'setContactPath', contact, path, encodePathLen(path.length / width, width));
		return OK;
	},
	'contact:getByKey': async (conn, ctx, i) => {
		const contact = await call(conn, 'getContactByKey', hexToBytes(str(ctx, 'publicKey', i)));
		return contact ? contactJson(contact) : { found: false };
	},
	'contact:getAdvertPath': async (conn, ctx, i) => {
		const path = await call(conn, 'getAdvertPath', hexToBytes(str(ctx, 'publicKey', i)));
		return path ? asObject(path) : { found: false };
	},
};
