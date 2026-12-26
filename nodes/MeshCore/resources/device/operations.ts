import { bytesToHex, hexToBytes } from '../../../shared/params';
import type { OperationHandler } from '../../operationHelpers';
import { call, asObject, OK, str, num } from '../../operationHelpers';

/** Reject an out-of-range setting up front, naming the field as the UI labels it. */
function assertInRange(label: string, value: number, min: number, max: number): void {
	if (!Number.isFinite(value) || value < min || value > max) {
		throw new Error(`${label} must be between ${min} and ${max} (got ${value})`);
	}
}

/**
 * The firmware writes signed byte fields (e.g. tx_power_dbm, which goes down to -9) into
 * an unsigned frame byte, and meshcore.js reads them back unsigned.
 */
function toSignedByte(value: number): number {
	return value > 127 ? value - 256 : value;
}

export const deviceOperations: Record<string, OperationHandler> = {
	'device:runCliCommand': async (conn, ctx, i) =>
		asObject(await call(conn, 'runCliCommand', str(ctx, 'localCommand', i))),
	'device:getSelfInfo': async (conn) => asObject(await call(conn, 'getSelfInfo', 10000)),
	'device:getDeviceTime': async (conn) => asObject(await call(conn, 'getDeviceTime')),
	'device:setDeviceTime': async (conn, ctx, i) => {
		const epoch = num(ctx, 'epochSeconds', i) || Math.floor(Date.now() / 1000);
		await call(conn, 'setDeviceTime', epoch);
		return { ...OK, epochSeconds: epoch };
	},
	'device:syncDeviceTime': async (conn) => {
		await call(conn, 'syncDeviceTime');
		return OK;
	},
	'device:getBatteryVoltage': async (conn, ctx, i) => {
		const result = asObject(await call(conn, 'getBatteryVoltage'));
		if (!ctx.getNodeParameter('includeStorage', i, false)) {
			delete result.storageUsedKb;
			delete result.storageTotalKb;
		}
		return result;
	},
	'device:setAdvertName': async (conn, ctx, i) => {
		await call(conn, 'setAdvertName', str(ctx, 'name', i));
		return OK;
	},
	'device:setAdvertLatLong': async (conn, ctx, i) => {
		await call(conn, 'setAdvertLatLong', num(ctx, 'latitude', i), num(ctx, 'longitude', i));
		return OK;
	},
	'device:setTxPower': async (conn, ctx, i) => {
		await call(conn, 'setTxPower', num(ctx, 'txPower', i));
		return OK;
	},
	'device:getDeviceInfo': async (conn) => asObject(await call(conn, 'deviceQuery')),
	'device:exportPrivateKey': async (conn, ctx, i) => {
		if (!(ctx.getNodeParameter('confirmExport', i, false) as boolean)) {
			throw new Error(
				'Export Private Key is gated: switch on "I Understand the Risk" to confirm you want the key in workflow data',
			);
		}
		const key = await call<{ privateKey?: Uint8Array }>(conn, 'exportPrivateKey');
		const privateKey = Buffer.from(key?.privateKey ?? []);
		// The reply carries only prv_key, so pair it with the public key for the decoder,
		// which needs both to identify who a direct message was for.
		const self = asObject(await call(conn, 'getSelfInfo', 10000));
		return {
			privateKey: bytesToHex(privateKey),
			publicKey: String(self.publicKey ?? ''),
			advName: String(self.name ?? ''),
		};
	},
	'device:getRadioParams': async (conn) => {
		// The radio config only comes back on the AppStart handshake, inside SELF_INFO.
		const info = asObject(await call(conn, 'getSelfInfo', 10000));
		return {
			frequencyMhz: Number(info.radioFreq) / 1000, // wire is kHz
			bandwidthKhz: Number(info.radioBw) / 1000, // wire is Hz
			spreadingFactor: Number(info.radioSf),
			codingRate: Number(info.radioCr),
			txPowerDbm: toSignedByte(Number(info.txPower)),
			maxTxPowerDbm: Number(info.maxTxPower),
		};
	},
	'device:setRadioParams': async (conn, ctx, i) => {
		const frequencyMhz = num(ctx, 'frequencyMhz', i);
		const bandwidthKhz = num(ctx, 'bandwidthKhz', i);
		const spreadingFactor = num(ctx, 'spreadingFactor', i);
		const codingRate = num(ctx, 'codingRate', i);
		const clientRepeat = ctx.getNodeParameter('clientRepeat', i, false) as boolean;

		// Firmware units and limits (MyMesh.cpp, CMD_SET_RADIO_PARAMS): freq in kHz,
		// bandwidth in Hz. Range-check here so a typo is an explanatory message rather
		// than a bare ERR_CODE_ILLEGAL_ARG from the device.
		const freqKhz = Math.round(frequencyMhz * 1000);
		const bandwidthHz = Math.round(bandwidthKhz * 1000);
		assertInRange('Frequency (MHz)', frequencyMhz, 150, 2500);
		assertInRange('Bandwidth (kHz)', bandwidthKhz, 7, 500);
		assertInRange('Spreading Factor', spreadingFactor, 5, 12);
		assertInRange('Coding Rate', codingRate, 5, 8);

		await call(
			conn,
			'setRadioParams',
			freqKhz,
			bandwidthHz,
			spreadingFactor,
			codingRate,
			clientRepeat,
		);
		return OK;
	},
	'device:setOtherParams': async (conn, ctx, i) => {
		await call(conn, 'setOtherParams', {
			manualAddContacts: ctx.getNodeParameter('manualAddContacts', i, false) as boolean,
			telemetryModeBase: num(ctx, 'telemetryModeBase', i),
			telemetryModeLoc: num(ctx, 'telemetryModeLoc', i),
			telemetryModeEnv: num(ctx, 'telemetryModeEnv', i),
			advertLocPolicy: num(ctx, 'advertLocPolicy', i),
			multiAcks: num(ctx, 'multiAcks', i),
		});
		return OK;
	},
	'device:setTuningParams': async (conn, ctx, i) => {
		const rxDelayBase = num(ctx, 'rxDelayBase', i);
		const airtimeFactor = num(ctx, 'airtimeFactor', i);
		// the firmware clamps to these silently; reject instead, so the stored value is
		// never quietly different from what the workflow asked for
		assertInRange('RX Delay Base', rxDelayBase, 0, 20);
		assertInRange('Airtime Factor', airtimeFactor, 0, 9);
		await call(conn, 'setTuningParams', rxDelayBase, airtimeFactor);
		return OK;
	},
	'device:reboot': async (conn) => {
		await call(conn, 'reboot');
		return OK;
	},
	'device:getStats': async (conn, ctx, i) =>
		asObject(await call(conn, 'getStats', num(ctx, 'statsType', i))),
	'device:setDevicePin': async (conn, ctx, i) => {
		const pin = num(ctx, 'pin', i);
		if (!Number.isInteger(pin) || (pin !== 0 && (pin < 100000 || pin > 999999))) {
			throw new Error('PIN must be zero or a six-digit integer');
		}
		await call(conn, 'setDevicePin', pin);
		return OK;
	},
	'device:getCustomVars': async (conn) => asObject(await call(conn, 'getCustomVars')),
	'device:setCustomVar': async (conn, ctx, i) => {
		await call(conn, 'setCustomVar', str(ctx, 'varName', i), str(ctx, 'varValue', i));
		return OK;
	},
	'device:getTuningParams': async (conn) => asObject(await call(conn, 'getTuningParams')),
	'device:getAllowedRepeatFreq': async (conn) => asObject(await call(conn, 'getAllowedRepeatFreq')),
	'device:setPathHashMode': async (conn, ctx, i) => {
		await call(conn, 'setPathHashMode', num(ctx, 'pathHashMode', i));
		return OK;
	},
	'device:getAutoAddConfig': async (conn) => asObject(await call(conn, 'getAutoAddConfig')),
	'device:setAutoAddConfig': async (conn, ctx, i) => {
		await call(
			conn,
			'setAutoAddConfig',
			num(ctx, 'autoAddConfig', i),
			num(ctx, 'autoAddMaxHops', i),
		);
		return OK;
	},
	'device:factoryReset': async (conn, ctx, i) => {
		if (ctx.getNodeParameter('confirm', i) !== true) {
			throw new Error('Factory reset requires the "Confirm" toggle to be enabled');
		}
		return asObject(await call(conn, 'factoryReset'));
	},
	'device:getSelfTelemetry': async (conn) => asObject(await call(conn, 'getSelfTelemetry')),
	'device:sign': async (conn, ctx, i) => {
		const signature = await call<Uint8Array>(conn, 'sign', hexToBytes(str(ctx, 'data', i)));
		return { signature: bytesToHex(signature) };
	},
};
