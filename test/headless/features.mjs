import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { startLab } from './bridge.mjs';
const root = process.argv[2] || '../..';
const require = createRequire(new URL(root + '/dist/nodes/index.js', import.meta.url));
const { MeshCore } = require('./MeshCore/MeshCore.node');
const { ConnectionManager } = require('./shared/ConnectionManager');
const { operations } = require('./MeshCore/operations');
const { offlineOperations } = require('./MeshCore/utilities');
const { startSubscriptions, eventOptions } = require('./MeshCoreTrigger/events');
const props = new MeshCore().description.properties;
const possible = new Set(),
	read = new Set(),
	varied = new Set(),
	shapes = {};
for (const p of props) {
	const show = p.displayOptions?.show;
	if (!show?.operation) continue;
	for (const r of show.resource)
		for (const op of show.operation) {
			const id = r + ':' + op;
			if (operations[id] || offlineOperations[id]) possible.add(id + '.' + p.name);
		}
}
function observe(key, x) {
	if (typeof x === 'number') assert.ok(Number.isFinite(x), key);
	const type = x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x;
	assert.ok(['null', 'array', 'string', 'object', 'boolean', 'number'].includes(type), key);
	const types = (shapes[key] ??= []);
	if (!types.includes(type)) types.push(type);
	if (Array.isArray(x)) for (const value of x) observe(key + '[]', value);
	else if (type === 'object') for (const [k, v] of Object.entries(x)) observe(key + '.' + k, v);
}
const acceptedEvents = new Set();
const outputs = {},
	events = {},
	failures = [],
	unsupported = [];
const secret = 'ab'.repeat(16),
	channelIdx = 2,
	name = 'HOME';
const version = process.argv[3] || '1.19.0';
const fields = (x) =>
	Object.keys(x ?? {})
		.sort()
		.join(',');
function record(map, k, x) {
	observe((map === events ? 'trigger:' : '') + k, x);
	const keys = Array.isArray(x) ? '[' + fields(x[0]) + ']' : fields(x);
	map[k] ??= [];
	if (!map[k].includes(keys)) map[k].push(keys);
}
async function suite(pair, sensor = false, sign = false) {
	const lab = await startLab(0, {
			pair,
			sensor,
			companion: version,
			repeater: sensor ? '1.19.0' : version,
		}),
		connections = [],
		off = [];
	const subscribe = (index, selected) =>
		off.push(
			...startSubscriptions(
				connections[index],
				selected,
				(k, v) => {
					record(events, k, require('./shared/params').normalizeBytesDeep(v));
					received.push([k, v]);
				},
				0xf0000002,
			),
		);
	const received = [];
	const expectEvent = (name, predicate) => {
		const ok = received.some(
			([k, v]) => k === name && predicate(require('./shared/params').normalizeBytesDeep(v)),
		);
		assert.ok(ok, 'No matching trigger payload: ' + name);
		acceptedEvents.add(name);
	};
	try {
		for (const port of [lab.port, lab.peerPort].filter(Boolean))
			connections.push(await ConnectionManager.acquire({ host: '127.0.0.1', port }));
		async function action(id, args = {}, index = 0) {
			const [resource, operation] = id.split(':');
			const defaults = Object.fromEntries(
				props
					.filter(
						(p) =>
							p.displayOptions?.show?.resource?.includes(resource) &&
							p.displayOptions.show.operation?.includes(operation),
					)
					.map((p) => [p.name, p.default]),
			);
			const values = {
				...defaults,
				resource,
				operation,
				publicKey: lab.key,
				contactPublicKey: lab.key,
				extraTimeoutMs: 400,
				replyTimeoutMs: 1500,
				resultTimeoutMs: 700,
				ackTimeoutMs: 800,
				channelEchoTimeoutMs: 1000,
				channelRetries: 1,
				...args,
			};
			const ctx = {
				getNode: () => ({ name: 'lab', type: 'meshCore' }),
				getNodeParameter: (k, i, d) => {
					if (Object.hasOwn(defaults, k)) {
						const key = id + '.' + k;
						read.add(key);
						if (JSON.stringify(values[k]) !== JSON.stringify(defaults[k])) varied.add(key);
					}
					return values[k] ?? d;
				},
			};
			const [items] = await MeshCore.prototype.execute.call({
				...ctx,
				getInputData: () => [{ json: {} }],
				continueOnFail: () => false,
				getCredentials: async () => {
					assert.ok(!offlineOperations[id]);
					return { host: '127.0.0.1', port: index ? lab.peerPort : lab.port };
				},
			});
			assert.ok(items.every((i) => i.pairedItem === 0));
			return !args.incremental &&
				['contact:getAll', 'channel:getAll', 'message:getWaiting'].includes(id)
				? items.map((i) => i.json)
				: items[0]?.json;
		}
		async function run(id, args = {}, check = () => true, index = 0) {
			if (!operations[id] && !offlineOperations[id]) return;
			if (id === 'device:runCliCommand' && ['1.16.0', '1.17.1'].includes(version)) {
				await assert.rejects(action(id, args, index), /unsupported command/);
				unsupported.push(id);
				return;
			}
			if (
				version !== '1.19.0' &&
				['repeater:subscribeTelemetry', 'repeater:unsubscribeTelemetry'].includes(id)
			) {
				await assert.rejects(action(id, args, index), /no reply arrived/);
				unsupported.push(id);
				return;
			}
			try {
				const x = await action(id, args, index);

				assert.ok(
					x != null && x.success !== false && x.found !== false && check(x),
					'invalid result ' + fields(x),
				);
				record(outputs, id, x);
				return x;
			} catch (e) {
				failures.push([id, e.message]);
				console.error(id, e.message);
			}
		}
		if (sign) {
			const publicKey = createPublicKey({
				key: Buffer.from('302a300506032b6570032100' + lab.self, 'hex'),
				type: 'spki',
				format: 'der',
			});
			await run('device:sign', { data: 'ab'.repeat(210) }, (x) =>
				verify(null, Buffer.alloc(210, 0xab), publicKey, Buffer.from(x.signature, 'hex')),
			);
			await run(
				'floodScope:setDefault',
				{ scopeName: 'test', transportKey: secret },
				(x) => x.success,
			);
			await run('floodScope:getDefault', {}, (x) => x.name === 'test' && x.key === secret);
			return;
		}
		if (sensor) {
			await run('repeater:login', { password: 'lab-only' }, (x) => x.isAdmin);
			await run(
				'repeater:getAvgMinMax',
				{},
				(x) => x.responseData.slice(8, 12) === '0174' && x.responseData.slice(20, 24) === '0190',
			);
			await run(
				'repeater:getAvgMinMax',
				{ decodeHistory: true },
				(x) =>
					x.timestamp > 0 &&
					x.readings[0].avg === 4 &&
					x.readings[0].min === 3.9 &&
					x.readings[0].max === 4.1,
			);
			await run(
				'diagnostics:sendBinaryRequest',
				{ requestData: '04100e0000000000000000', decodeResponse: true },
				(x) => x.decoded.readings[0].avg === 4,
			);
			await run(
				'repeater:getAvgMinMax',
				{ decodeHistory: true, startSecsAgo: 120, endSecsAgo: 10 },
				(x) => x.readings.length === 0,
			);

			return;
		}
		if (pair) {
			await run('advert:flood', {}, (x) => x.success);
			await lab.run('stats');
			assert.ok(
				lab.trace.some((p) => p.from === 'companion' && p.type === 4 && p.mode === 'flood'),
			);
			await run('advert:zeroHop', {}, (x) => x.success, 1);
			await lab.run('stats');
			assert.ok(lab.trace.some((p) => p.from === 'peer' && p.type === 4 && p.mode === 'direct'));
			for (const i of [0, 1]) {
				await run('channel:set', { channelIdx, name, secret }, (x) => x.success, i);
				assert.equal(
					(await run('channel:get', { channelIdx }, (x) => x.secret === secret, i))?.name,
					name,
				);
			}
			for (const channelIdx of [258, -254, 2.1]) {
				await assert.rejects(action('channel:delete', { channelIdx }), /Channel index/);
			}
			for (const bad of [{ name: 'я'.repeat(16) }, { secret: 'ab'.repeat(18) }]) {
				await assert.rejects(
					action('channel:set', { channelIdx, name, secret, ...bad }),
					/Channel name|Channel secret/,
				);
			}
			const intact = await action('channel:get', { channelIdx });
			assert.equal(intact.name, name);
			assert.equal(intact.secret, secret);
			await run('channel:getAll', {}, (x) => x.some((c) => c.name === name));
			await run('channel:findByName', { name }, (x) => x.secret === secret);
			await run('channel:findBySecret', { secret }, (x) => x.name === name);
			subscribe(0, ['sendConfirmed', 'pathUpdated', 'logRxData', 'advert']);
			const sent = await run('message:sendDirect', { message: 'one' }, (x) =>
				Number.isInteger(x.ackCode),
			);
			if (sent) await run('message:awaitDelivery', { ackCode: sent.ackCode }, (x) => x.delivered);
			await run('message:syncNext', {}, (x) => JSON.stringify(x).includes('one'), 1);
			await run('message:syncNext', {}, (x) => x.noMoreMessages, 1);
			await run(
				'message:sendDirect',
				{ message: 'two', reliableDelivery: true },
				(x) => x.delivered,
			);
			await run(
				'message:getWaiting',
				{},
				(x) => x.length === 1 && JSON.stringify(x).includes('two'),
				1,
			);
			// Leave a real old DM on the companion before arming the new wait.
			await action('message:sendDirect', { message: 'old', contactPublicKey: lab.self }, 1);
			await lab.run('stats');
			const stale = await action('message:sendDirectAwaitReply', {
				message: 'no new reply',
				replyTimeoutMs: 100,
			});
			assert.equal(stale.replied, false);
			assert.equal(stale.reply, null);
			assert.equal((await action('message:syncNext', {}, 1)).contactMessage.text, 'no new reply');
			await action('contact:setPath', { publicKey: lab.key, path: '' });
			const offset = lab.trace.length;
			const flood = await action('message:sendDirect', {
				message: 'only flood',
				reliableDelivery: true,
				pathRetries: 0,
				floodRetries: 1,
				resetPathOnFloodFallback: true,
			});
			assert.equal(flood.delivered, true);
			assert.equal(flood.phase, 'flood');
			assert.deepEqual(
				lab.trace
					.slice(offset)
					.filter((p) => p.from === 'companion' && p.type === 2)
					.map((p) => p.mode),
				['flood'],
			);
			subscribe(1, [
				'directMessage',
				'channelData',
				'channelMessage',
				'rawData',
				'controlData',
				'newAdvert',
			]);
			const respond = action('message:sendDirectAwaitReply', {
				message: 'ping',
				forceFlood: true,
				resetPathOnFloodFallback: false,
				pathRetries: 1,
				floodRetries: 1,
				reliableDelivery: true,
			})
				.then((x) => {
					record(outputs, 'message:sendDirectAwaitReply', x);
					assert.equal(x.reply?.text, 'pong');
				})
				.catch((e) => failures.push(['message:sendDirectAwaitReply', e.message]));
			for (
				let t = 0;
				t < 60 && !received.some(([k, v]) => k === 'directMessage' && v.text === 'ping');
				t++
			)
				await wait(10);
			await run(
				'message:sendDirect',
				{ message: 'pong', contactPublicKey: lab.self },
				(x) => Number.isInteger(x.ackCode),
				1,
			);
			await respond;
			await run(
				'message:sendDirectAwaitReply',
				{ message: 'no answer', replyTimeoutMs: 100 },
				(x) => x.replied === false && x.reply === null,
			);
			await lab.run('stats');
			await lab.run('drop');
			const before = lab.trace.length;
			await run(
				'message:sendDirect',
				{
					message: 'retry',
					reliableDelivery: true,
					pathRetries: 1,
					floodRetries: 1,
					ackTimeoutMs: 500,
				},
				(x) => x.delivered && x.phase === 'flood' && x.attempts === 2,
			);
			assert.deepEqual(
				lab.trace
					.slice(before)
					.filter((p) => p.from === 'companion' && p.type === 2)
					.map((p) => [p.mode, p.lost]),
				[
					['direct', true],
					['flood', false],
				],
			);
			await run(
				'message:awaitDelivery',
				{ ackCode: -1, ackTimeoutMs: 50 },
				(x) => !x.delivered && x.roundTrip === null,
			);
			await run(
				'message:sendDirect',
				{
					message: 'force',
					reliableDelivery: true,
					forceFlood: true,
					resetPathOnFloodFallback: false,
				},
				(x) => x.phase === 'flood' && x.delivered,
			);
			const { privateKey } = await action('device:exportPrivateKey', { confirmExport: true });
			const signed = await run(
				'utilities:encodeDirectMessage',
				{
					identityPrivateKey: privateKey,
					recipientPublicKey: lab.key,
					directMessage: 'Привет',
					directTxtType: 2,
					senderPrefix: '00ff1241',
					directAttempt: 2,
					directTimestamp: 1797999999,
				},
				(x) => x.expectedAck.length === 8,
			);
			await run(
				'utilities:decode',
				{
					packet: signed.packet,
					identities: { entry: [{ name: 'lab', privateKey }] },
					peerKeys: { entry: [{ name: 'peer', publicKey: lab.key }] },
				},
				(x) =>
					x.decrypted?.senderPrefix === '00ff1241' &&
					x.decrypted.text === 'Привет' &&
					x.decrypted.attempt === 2 &&
					x.decrypted.textType === 2,
			);
			await run(
				'diagnostics:sendRawPacket',
				{ rawPacket: signed.packet, priority: 1 },
				(x) => x.success,
			);
			await run('message:sendChannel', { channelIdx, message: 'hello' }, (x) => x.success);
			await run(
				'message:sendChannelWithNickname',
				{ channelIdx, nickname: 'lab', message: 'nick', priority: 1 },
				(x) => x.success && x.packetBytes > 0,
			);
			await run(
				'channel:sendData',
				{ channelIdx, payload: 'deadbeef', dataType: 42 },
				(x) => x.success,
			);
			await run(
				'channel:sendData',
				{ channelIdx, payload: '0102', routing: 'direct', path: '', dataType: 43 },
				(x) => x.success,
			);
			await run(
				'channel:sendData',
				{
					channelIdx,
					routing: 'direct',
					routeHashSize: 2,
					path: 'aabb',
					payload: '0123',
					dataType: 17,
				},
				(x) => x.success,
			);
			await run('diagnostics:sendRawData', { path: 'ab', rawData: 'deadbeef' }, (x) => x.success);
			await run('diagnostics:sendRawData', { rawData: '01020304' }, (x) => x.success);
			await run('repeater:sendControlData', { controlData: '90010203' }, (x) => x.success);
			await run('contact:remove', { publicKey: lab.self }, (x) => x.success, 1);
			const other = {
				manualAddContacts: true,
				telemetryModeBase: 1,
				telemetryModeLoc: 2,
				telemetryModeEnv: 1,
				multiAcks: 1,
				advertLocPolicy: 1,
			};
			await run('device:setOtherParams', other, (x) => x.success, 1);
			const actual = await action('device:getSelfInfo', {}, 1);
			for (const key of Object.keys(other))
				assert.equal(Number(actual[key]), Number(other[key]), key);
			assert.ok((await action('device:getSelfInfo', {}, 1)).manualAddContacts);
			await run('advert:zeroHop');
			await wait(100);
			await action('device:setOtherParams', { manualAddContacts: false }, 1);
			subscribe(1, ['contactsFull', 'contactDeleted']);
			for (let i = 1; i <= 100; i++) {
				const publicKey = i.toString(16).padStart(2, '0') + 'ab'.repeat(31);
				await action('contact:addOrUpdate', { publicKey, name: 'lab' + i }, 1);
			}
			await action('device:setAutoAddConfig', { autoAddConfig: 2 }, 1);
			await action('advert:zeroHop');
			await action('device:setAutoAddConfig', { autoAddConfig: 3 }, 1);
			await action('advert:zeroHop');
			await wait(120);
			if (process.env.DEBUG_LAB)
				console.log(
					'received',
					received.filter(([k]) => k !== 'logRxData'),
				);
			for (const [event, key, val] of [
				['channelMessage', 'text', 'hello'],
				['channelMessage', 'author', 'lab'],
				['directMessage', 'text', 'ping'],
				['directMessage', 'senderPrefix', '00ff1241'],
				['directMessage', 'text', 'Привет'],
				['channelData', 'dataType', 42],
				['channelData', 'dataType', 43],
			])
				if (!received.some(([k, v]) => k === event && v[key] === val))
					failures.push([event, key + ' missing ' + val]);
			expectEvent('sendConfirmed', (x) => x.ackCode === sent.ackCode && x.roundTrip >= 0);
			expectEvent('pathUpdated', (x) => x.publicKey === lab.key);
			expectEvent('logRxData', (x) => /^[a-f0-9]+$/.test(x.raw) && x.raw.length > 4);
			expectEvent('newAdvert', (x) => x.publicKey === lab.self && x.type === 1);
			expectEvent(
				'directMessage',
				(x) => x.text === 'ping' && x.publicKeyPrefix === lab.self.slice(0, 12),
			);
			expectEvent(
				'channelMessage',
				(x) => x.channelIdx === channelIdx && x.rawText === 'lab: nick' && x.text === 'nick',
			);
			expectEvent(
				'channelData',
				(x) =>
					x.channelIdx === channelIdx &&
					x.dataType === 42 &&
					x.data === 'deadbeef' &&
					x.via === 'flood',
			);
			expectEvent(
				'channelData',
				(x) =>
					x.channelIdx === channelIdx &&
					x.dataType === 43 &&
					x.data === '0102' &&
					x.via === 'direct',
			);
			expectEvent('rawData', (x) => x.payload === '01020304');
			expectEvent('controlData', (x) => x.payload === '90010203');
			expectEvent('contactsFull', (x) => Object.keys(x).length === 0);
			expectEvent('contactDeleted', (x) => /^..(ab){31}$/.test(x.publicKey));
			await run('channel:delete', { channelIdx }, (x) => x.success);
			assert.equal((await action('channel:get', { channelIdx })).name, '');
			return;
		}
		subscribe(
			0,
			eventOptions
				.map((e) => e.value)
				.filter((k) => !['channelData', 'directMessage', 'channelMessage'].includes(k)),
		);
		// The stock repeater ignores wrong passwords. Feed a protocol failure through the real parser.
		await connections[0].run(async (c) =>
			c.onFrameReceived(Uint8Array.of(0x86, 0, ...Buffer.from(lab.key.slice(0, 12), 'hex'))),
		);
		await run('device:getDeviceInfo', {}, (x) => x.firmwareVersion === 'v' + version);
		await run('device:getSelfInfo', {}, (x) => x.publicKey === lab.self);
		await run('device:getDeviceTime', {}, (x) => x.epochSecs > 0);
		await run(
			'device:getBatteryVoltage',
			{},
			(x) => x.batteryMilliVolts === 4000 && !('storageUsedKb' in x),
		);
		await run(
			'device:getBatteryVoltage',
			{ includeStorage: true },
			(x) => x.storageUsedKb >= 0 && Number.isInteger(x.storageTotalKb),
		);
		await run('device:getSelfTelemetry', {}, (x) => x.telemetry[0].value === 4);
		await run('device:setAdvertName', { name: 'client' }, (x) => x.success);
		await run('device:setAdvertLatLong', { latitude: 51, longitude: -2 }, (x) => x.success);
		const self = await action('device:getSelfInfo');
		assert.equal(self.name, 'client');
		assert.equal(self.advLat, 51);
		assert.equal(self.advLon, -2);
		await run(
			'device:setRadioParams',
			{
				frequencyMhz: 433,
				bandwidthKhz: 125,
				spreadingFactor: 9,
				codingRate: 6,
				clientRepeat: true,
			},
			(x) => x.success,
		);
		await run('device:getDeviceInfo', {}, (x) => x.clientRepeat);
		await run(
			'device:getRadioParams',
			{},
			(x) => x.bandwidthKhz === 125 && x.spreadingFactor === 9 && x.codingRate === 6,
		);
		await run('device:setRadioParams', { frequencyMhz: 868.125 }, (x) => x.success);
		await run('device:setTxPower', { txPower: 10 }, (x) => x.success);
		await run(
			'device:getRadioParams',
			{},
			(x) => x.txPowerDbm === 10 && x.frequencyMhz === 868.125,
		);
		await run('device:setTuningParams', { rxDelayBase: 2, airtimeFactor: 3 }, (x) => x.success);
		await run('device:getTuningParams', {}, (x) => x.rxDelayBase === 2 && x.airtimeFactor === 3);
		await run('device:setAutoAddConfig', { autoAddConfig: 1, autoAddMaxHops: 3 }, (x) => x.success);
		await run('device:getAutoAddConfig', {}, (x) => x.config === 1 && x.maxHops === 3);
		await run('device:setAutoAddConfig', { autoAddConfig: 0 });
		await run('device:setDevicePin', { pin: 123456 }, (x) => x.success);
		await assert.rejects(action('device:setDevicePin', { pin: 2 ** 32 + 123457 }), /PIN/);
		assert.equal((await action('device:getDeviceInfo')).blePin, 123456);
		await run('device:setCustomVar', { varName: 'lab', varValue: '7' }, (x) => x.success);
		await run('device:getCustomVars', {}, (x) => JSON.stringify(x).includes('7'));
		await run('device:getAllowedRepeatFreq', {}, (x) => x.ranges.length > 0);
		for (const statsType of [0, 1, 2])
			await run(
				'device:getStats',
				{ statsType },
				(x) =>
					x.type === statsType &&
					[x.data.batteryMilliVolts === 4000, x.data.noiseFloor === 0, x.data.recv >= 1][statsType],
			);
		for (const pathHashMode of [1, 2, 0]) {
			await run('device:setPathHashMode', { pathHashMode }, (x) => x.success);
			assert.equal((await action('device:getDeviceInfo')).pathHashSize, pathHashMode + 1);
		}
		await run('device:runCliCommand', { localCommand: 'ver' }, (x) => x.reply.includes(version));
		await assert.rejects(action('device:exportPrivateKey'), /Risk/);
		const identity = await run(
			'device:exportPrivateKey',
			{ confirmExport: true },
			(x) => x.publicKey === lab.self && x.privateKey.length === 128,
		);
		const transportKey = 'cd'.repeat(16);
		await run('floodScope:setDefault', { scopeName: 'test', transportKey }, (x) => x.success);
		await run('floodScope:getDefault', {}, (x) => JSON.stringify(x).includes('test'));
		await action('channel:set', { channelIdx, name, secret });
		assert.equal((await action('channel:get', { channelIdx })).name, 'HOME');
		for (const [op, route] of [
			['clearDefault', 1],
			['set', 0],
			['clear', 1],
			['setDefault', 0],
			['forceUnscoped', 1],
			['clear', 0],
			['clearDefault', 1],
		]) {
			await run('floodScope:' + op, { transportKey, scopeName: 'test' }, (x) => x.success);
			const start = lab.trace.length;
			await action('message:sendChannel', { channelIdx, message: 'scope ' + start });
			await lab.run('stats');
			assert.deepEqual(
				lab.trace
					.slice(start)
					.filter((p) => p.from === 'companion' && p.type === 5)
					.map((p) => p.routeType),
				[route],
				op,
			);
		}
		assert.deepEqual(await action('floodScope:getDefault'), { name: null, key: null });
		const contacts = await run('contact:getAll', {}, (x) => x[0]?.publicKey === lab.key);
		await run(
			'contact:findByName',
			{ name: contacts?.[0].advName },
			(x) => x.publicKey === lab.key,
		);
		await run(
			'contact:findByPublicKeyPrefix',
			{ publicKeyPrefix: lab.key.slice(0, 12) },
			(x) => x.publicKey === lab.key,
		);
		await run('contact:getByKey', {}, (x) => x.publicKey === lab.key);
		await run('contact:getAdvertPath', {}, (x) => x.hops === 0);
		const exported = await run(
			'contact:export',
			{ exportPublicKey: lab.key },
			(x) => !!x.advertPacketBytes && x.advert.publicKey === lab.key && x.advert.signatureValid,
		);
		await run('contact:share', {}, (x) => x.success);
		await run('contact:setPath', { path: 'ab' }, (x) => x.success);
		await run('contact:getByKey', {}, (x) => x.outPath === 'ab');
		await run('contact:resetPath', {}, (x) => x.success);
		assert.equal((await action('contact:getByKey')).outPathHops, null);
		await run('repeater:login', { password: 'lab-only' }, (x) => x.isAdmin);
		await run('repeater:getStatus', {}, (x) => x.batteryMilliVolts === 4000);
		await run('repeater:getAccessLevel', {}, (x) => x.role === 'admin');
		await run('repeater:getAccessList', {}, (x) =>
			JSON.stringify(x).includes(lab.self.slice(0, 12)),
		);
		await run('repeater:getOwnerInfo', {}, (x) => x.firmwareVersion === 'v' + version);
		await run(
			'repeater:getNeighbours',
			{},
			(x) => Array.isArray(x.neighbours) && Number.isInteger(x.totalNeighboursCount),
		);

		await run(
			'repeater:getNeighbours',
			{ count: 3, offset: 2, orderBy: 3, publicKeyPrefixLength: 4 },
			(x) => Array.isArray(x.neighbours),
		);
		await run('repeater:hasConnection', {}, (x) => x.connected === false);
		await run('repeater:sendCliCommand', { command: 'ver' }, (x) =>
			x.response?.text.includes(version),
		);
		if (['1.18.0', '1.19.0'].includes(version)) {
			await run(
				'message:sendDirectAwaitReply',
				{ txtType: 3, message: 'ver' },
				(x) => x.replied && x.reply.text.includes(version),
			);
			await run('message:sendDirect', { txtType: 3, message: 'ver' }, (x) => x.ackCode === 0);
		} else
			await assert.rejects(
				action('message:sendDirect', { txtType: 3, message: 'ver' }),
				/device returned|unsupported/i,
			);
		await assert.rejects(
			action('message:sendDirect', { txtType: 2, message: 'test' }),
			/receive-only/,
		);
		await assert.rejects(
			action('message:sendDirectAwaitReply', {
				txtType: 1,
				message: 'ver',
				reliableDelivery: true,
			}),
			/no delivery ACK/,
		);
		await run('diagnostics:getTelemetry', {}, (x) => x.telemetry[0].value === 4);
		await run('diagnostics:sendBinaryRequest', { requestData: '07000000' }, (x) =>
			Buffer.from(x.responseData, 'hex').toString().includes(version),
		);
		for (const [requestData, check] of [
			['01000000', (d) => d.batteryMilliVolts === 4000],
			['03000000', (d) => d.telemetry[0].value === 4],
			['05000000', (d) => d.clients.some((c) => c.role === 'admin')],
			['0600030000000401020304', (d) => Array.isArray(d.neighbours)],
			['07000000', (d) => d.firmwareVersion === 'v' + version],
		]) {
			await run(
				'diagnostics:sendBinaryRequest',
				{ requestData, decodeResponse: true },
				(x) => !!x.responseData && check(x.decoded),
			);
		}
		await run('diagnostics:discoverPath', {}, (x) => x.publicKeyPrefix === lab.key.slice(0, 12));
		await run(
			'diagnostics:sendPathDiscovery',
			{},
			(x) => x.estTimeout > 0 && Number.isInteger(x.expectedAckCrc),
		);
		await run(
			'diagnostics:tracePath',
			{ path: lab.key.slice(0, 2), pathHashSize: 1, traceTag: 0xf1234567, traceAuth: 42 },
			(x) => x.pathHashes === lab.key.slice(0, 2) && x.tag === 0xf1234567 && x.authCode === 42,
		);
		const pending = run(
			'diagnostics:awaitEvent',
			{ pushCode: 128 },
			(x) => x.publicKey === lab.key,
		);
		await lab.run('advert');
		await pending;
		const fresh = await action('contact:export', { exportPublicKey: lab.key });
		assert.notEqual(fresh.advertPacketBytes, exported.advertPacketBytes);
		await run(
			'repeater:subscribeTelemetry',
			{ pushTag: 0xf0000002, minimumDeltas: '01740005', durationSeconds: 7200 },
			(x) => x.subscribed && x.pushTag === 0xf0000002 && x.durationSeconds === 3600,
		);
		await lab.run('sample 420');
		await run('repeater:unsubscribeTelemetry', {}, (x) => !x.subscribed);
		await run('channel:set', { channelIdx, name, secret }, (x) => x.success);
		assert.equal((await action('channel:get', { channelIdx })).name, name);
		for (const [op, message] of [
			['sendChannel', 'echo'],
			['sendChannelWithNickname', 'echo2'],
		])
			await run(
				'message:' + op,
				{ message, nickname: 'lab', channelIdx, reliableDelivery: true },
				(x) => x.delivered && x.firstRelayHashPrefix === lab.key.slice(0, 2),
			);
		await run('repeater:logout', {}, (x) => x.success);
		await run(
			'repeater:sendAnonReq',
			{ requestData: '00000000' },
			(x) => x.estTimeout > 0 && Number.isInteger(x.expectedAckCrc),
		);
		const fromPeer = (x) => x.publicKeyPrefix === lab.key.slice(0, 12);
		expectEvent('loginFail', fromPeer);
		expectEvent('loginSuccess', (x) => fromPeer(x) && x.isAdmin && x.role === 'admin');
		expectEvent('advert', (x) => x.publicKey === lab.key);
		expectEvent('statusResponse', (x) => fromPeer(x) && x.batteryMilliVolts === 4000);
		expectEvent('telemetryResponse', (x) => fromPeer(x) && x.telemetry[0]?.value === 4);
		expectEvent(
			'pathDiscoveryResponse',
			(x) => fromPeer(x) && x.inPathHops === 0 && x.outPathHops === 0,
		);
		expectEvent(
			'traceData',
			(x) => x.tag === 0xf1234567 && x.authCode === 42 && x.pathHashes === lab.key.slice(0, 2),
		);
		expectEvent(
			'binaryResponse',
			(x) =>
				Number.isInteger(x.tag) && Buffer.from(x.responseData, 'hex').toString().includes(version),
		);
		if (version === '1.19.0')
			expectEvent('telemetryPush', (x) => x.tag === 0xf0000002 && x.telemetry[0]?.value === 4.2);
		const privateKey = identity?.privateKey;
		const payloadChecks = {
			encodeAck: (x) => x.payloadType === 3 && x.parsed.ack_code === '01020304',
			encodeAdvert: (x) =>
				x.payloadType === 4 &&
				x.parsed.signatureValid &&
				x.parsed.publicKey === lab.self &&
				x.parsed.name === 'client' &&
				x.parsed.lat === 42000000 &&
				x.parsed.lon === 23000000,
			encodeAnonRequest: (x) =>
				x.payloadType === 7 &&
				x.parsed.src === lab.self &&
				x.parsed.dest === parseInt(lab.key.slice(0, 2), 16),
			encodeChannelData: (x) => x.payloadType === 6 && x.decrypted.data.startsWith('7b0002abcd'),
			encodeChannelMessage: (x) =>
				x.payloadType === 5 &&
				x.decrypted.rawText === 'lab: hello' &&
				x.decrypted.timestamp === 1234,
			encodeControlData: (x) => x.payloadType === 11 && x.payload === '90000000',
			encodeDirectDatagram: (x) => x.payloadType === 1 && x.decrypted.data.startsWith('11223344'),
			encodeDirectMessage: (x) =>
				x.payloadType === 2 &&
				x.decrypted.text === 'dm' &&
				x.decrypted.attempt === 1 &&
				x.decrypted.timestamp === 1234 &&
				x.decrypted.textType === 1,
			encodeMultipart: (x) => x.payloadType === 10 && x.payload === '22aabbccdd',
			encodePathReturn: (x) =>
				x.payloadType === 8 &&
				x.decrypted.returnPath === 'abcd' &&
				x.decrypted.data.startsWith('41abcd03deadbeef'),
			encodeRawCustom: (x) => x.payloadType === 15 && x.payload === '11223344',
			encodeRawFrame: (x) =>
				x.payloadType === 13 && x.payloadVersion === 1 && x.payload === '11223344',
		};
		for (const id of Object.keys(offlineOperations).filter((k) => !k.endsWith(':decode'))) {
			const fixture = {
				privateKey,
				identityPrivateKey: privateKey,
				recipientPublicKey: lab.key,
				advertName: 'client',
				channelSecret: secret,
				encodeNickname: 'lab',
				encodeMessage: 'hello',
				data: 'abcd',
				encodePayload: '11223344',
				directMessage: 'dm',
				directData: '11223344',
				ackCode: '01020304',
				controlData: '90000000',
				returnPath: '12',
				pathExtra: 'deadbeef',
				traceRoute: 'abcd',
				multipartInnerPayload: 'aabbccdd',
			};
			const enc = await run(id, fixture, (x) => x.packet.length === 2 * x.packetBytes);
			if (enc) {
				if (id !== 'utilities:encodeTrace') {
					for (const routeType of [0, 2, 3]) {
						const routed = await run(
							id,
							{
								...fixture,
								routeType,
								encodePathHashSize: 2,
								encodePath: 'abcd1234',
								transportCode1: 123,
								transportCode2: 456,
								returnPath: 'abcd',
								includeLocation: true,
								latitude: 42,
								longitude: 23,
								advertType: 2,
								encodeTimestamp: 1234,
								encodePayloadType: 13,
								payloadVersion: 1,
								dataType: 123,
								directTimestamp: 1234,
								directAttempt: 1,
								directTxtType: 1,
								datagramType: 1,
								pathExtraType: 3,
								multipartRemaining: 2,
								multipartInnerType: 2,
							},
							(x) => x.pathHashSize === 2,
						);
						if (routed)
							await run(
								'utilities:decode',
								{
									packet: routed.packet,
									verifyAdverts: true,
									channelKeys: { entry: [{ name: 'lab', secret }] },
									identities: { entry: [{ name: 'self', privateKey }] },
									peerKeys: { entry: [{ name: 'peer', publicKey: lab.key }] },
									payloadTypes: [(Buffer.from(routed.packet, 'hex')[0] >> 2) & 15],
								},
								(x) =>
									payloadChecks[id.split(':')[1]](x) &&
									x.routeType === routeType &&
									x.path === 'abcd1234' &&
									x.hops === 2 &&
									x.packetHash === routed.packetHash &&
									(routeType === 2 || (x.transportCode1 === 123 && x.transportCode2 === 456)),
							);
					}
				} else
					await run(
						id,
						{ ...fixture, traceTag: 123, traceAuth: 7, traceHashSize: 2 },
						(x) => x.tag === 123 && x.packet.endsWith('7b0000000700000001abcd'),
					);

				await run(
					'utilities:decode',
					{ packet: enc.packet, verifyAdverts: true },
					(x) => x.packetHash === enc.packetHash,
				);
				if (id === 'utilities:encodeRawCustom')
					await run(
						'diagnostics:sendRawPacket',
						{ rawPacket: enc.packet, priority: 1 },
						(x) => x.success,
					);
			}
		}
		await run('contact:remove', {}, (x) => x.success);
		assert.equal(
			(await action('contact:getAll')).some((c) => c.publicKey === lab.key),
			false,
		);
		const shared = { advertPacket: exported.advertPacketBytes };
		if (version === '1.16.0') await run('contact:import', shared, (x) => x.success);
		else {
			await assert.rejects(action('contact:import', shared), /import not confirmed/);
			assert.equal((await action('contact:getByKey')).found, false);
			// A newer advert was received during awaitEvent. Use that for a clean import.
			await run('contact:import', { advertPacket: fresh.advertPacketBytes }, (x) => x.success);
		}
		assert.equal((await action('contact:getByKey')).publicKey, lab.key);
		const testKey = 'ba'.repeat(32);
		await run(
			'contact:addOrUpdate',
			{ publicKey: testKey, name: 'peer', type: 2, outPath: 'ab', latitude: 51, longitude: -2 },
			(x) => x.success,
		);
		await run(
			'contact:getByKey',
			{ publicKey: testKey },
			(x) => x.advName === 'peer' && x.outPath === 'ab' && x.advLat === 51 && x.advLon === -2,
		);
		for (const routeHashSize of [2, 3]) {
			const path = 'ab'.repeat(routeHashSize * 2);
			await run(
				'contact:addOrUpdate',
				{
					publicKey: testKey,
					name: 'peer',
					type: 2,
					flags: 1,
					lastAdvert: 123,
					outPath: path,
					routeHashSize,
				},
				(x) => x.success,
			);
			await run(
				'contact:getByKey',
				{ publicKey: testKey },
				(x) =>
					x.outPathHashSize === routeHashSize &&
					x.outPathHops === 2 &&
					x.outPath === path &&
					x.flags === 1 &&
					x.lastAdvert === 123,
			);
			await run(
				'contact:setPath',
				{ publicKey: testKey, path: path.slice(0, routeHashSize * 2), routeHashSize },
				(x) => x.success,
			);
			await run(
				'contact:getByKey',
				{ publicKey: testKey },
				(x) => x.outPathHashSize === routeHashSize && x.outPathHops === 1,
			);
		}
		const page = await run(
			'contact:getAll',
			{ incremental: true },
			(x) => x.contacts.some((c) => c.publicKey === testKey) && x.mostRecentLastmod > 0,
		);
		if (page)
			await run(
				'contact:getAll',
				{ incremental: true, since: page.mostRecentLastmod },
				(x) =>
					!x.contacts.some((c) => c.publicKey === testKey) &&
					x.mostRecentLastmod >= page.mostRecentLastmod,
			);
		await run('contact:setPath', { publicKey: testKey, path: '' }, (x) => x.success);
		await run(
			'contact:getByKey',
			{ publicKey: testKey },
			(x) => x.outPathHops === 0 && x.advName === 'peer',
		);
		await run('device:syncDeviceTime', {}, (x) => x.success);
		assert.ok(Math.abs((await action('device:getDeviceTime')).epochSecs - Date.now() / 1000) < 15);
		await run(
			'device:setDeviceTime',
			{ epochSeconds: 1900000000 },
			(x) => x.epochSeconds === 1900000000,
		);
		await run('device:getDeviceTime', {}, (x) => x.epochSecs >= 1900000000);
		await assert.rejects(action('device:factoryReset'), /Confirm/);
		await run('device:reboot', {}, (x) => x.success && lab.reboots[0] === 1);
		await run('device:factoryReset', { confirm: true }, (x) => x.success);
		await lab.run('stats');
		assert.equal(lab.reboots[0], 2);
	} finally {
		off.forEach((f) => f());
		connections.forEach((c) => ConnectionManager.release(c));
		lab.close();
	}
}
for (const result of await Promise.allSettled([
	suite(false),
	suite(true),
	suite(false, true),
	suite(false, false, true),
]))
	if (result.status === 'rejected') failures.push(['suite', result.reason.stack]);
for (const { value } of eventOptions)
	if (value === 'telemetryPush' && version !== '1.19.0') assert.ok(!events[value]);
	else if (!events[value] || !acceptedEvents.has(value)) failures.push([value, 'no event']);
const missing = Object.keys({ ...operations, ...offlineOperations }).filter(
	(k) => !outputs[k] && !unsupported.includes(k),
);
console.log(
	Object.keys(outputs).length,
	'actions',
	Object.keys(events).length,
	'events',
	missing,
	failures,
);
writeFileSync(
	new URL('./build/' + (process.argv[4] || 'features') + '.json', import.meta.url),
	JSON.stringify(
		{
			version,
			acceptedEvents: [...acceptedEvents].sort(),
			outputs,
			events,
			unsupported,
			missing,
			failures,
			coverage: {
				possible: possible.size,
				read: read.size,
				varied: varied.size,
				unread: [...possible].filter((k) => !read.has(k)),
				unchanged: [...possible].filter((k) => !varied.has(k)).sort(),
			},
			shapes,
		},
		null,
		2,
	),
);
if (failures.length || missing.length) process.exitCode = 1;
