import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const versions = ['1.16.0', '1.17.1', '1.18.0', '1.19.0'];
function node(role, version) {
	const path = fileURLToPath(new URL('./build/' + version + '/' + role, import.meta.url));
	const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'inherit'] });
	const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	let failure;
	child.on('error', (error) => {
		failure = error;
	});
	child.stdin.on('error', (error) => {
		failure = error;
	});
	async function read() {
		const { value, done } = await lines.next();
		if (done) throw failure ?? new Error(role + ' ' + version + ' stopped');
		return value.split(' ');
	}
	const ready = read().then(([kind, key]) => {
		if (kind !== 'ready' || !/^[0-9a-f]{64}$/.test(key))
			throw Error('Invalid startup from ' + role);
		return key;
	});
	async function step(commands, ms) {
		const events = [];
		child.stdin.write([...commands, 'step ' + ms].join('\n') + '\n');
		for (let i = 0; i <= commands.length; ) {
			const [kind, data] = await read();
			if (kind === 'done') i++;
			else if (kind === 'reboot' || kind === 'tx' || kind === 'frame') events.push({ kind, data });
			else throw Error('Unexpected ' + role + ' output: ' + kind);
		}
		return events;
	}
	return { ready, step, close: () => child.stdin.end() };
}

export async function startLab(
	port = 0,
	{ companion = '1.19.0', repeater = '1.19.0', allow = false, pair = false, sensor = false } = {},
) {
	if (!versions.includes(companion) || !versions.includes(repeater))
		throw Error('Unsupported release');
	const peers = [
		node('companion', companion),
		node(pair ? 'companion' : sensor ? 'sensor' : 'repeater', repeater),
	];
	const counts = [0, 0],
		inbox = [[], []],
		trace = [];
	const clients = [],
		reboots = [0, 0];
	let drop = false,
		closed = false,
		chain = Promise.resolve();
	async function advance(ms) {
		// Deliver raw packets at the next clock boundary. Clocks advance only on a command.
		while (ms > 0) {
			const dt = Math.min(ms, 100);
			const events = await Promise.all(peers.map((p, i) => p.step(inbox[i].splice(0), dt)));
			ms -= dt;
			for (const [i, list] of events.entries())
				for (const { kind, data } of list) {
					if (kind === 'reboot') {
						reboots[i]++;
						continue;
					}
					const client = clients[i];
					const bytes = Buffer.from(data, 'hex');
					if (kind === 'frame') {
						if (client && !client.destroyed)
							client.write(Buffer.concat([Buffer.from([62, bytes.length, 0]), bytes]));
						continue;
					}
					counts[i]++;
					const lost = i === 0 && drop;
					trace.push({
						from: i ? (pair ? 'peer' : 'repeater') : 'companion',
						routeType: bytes[0] & 3,
						mode: [0, 1].includes(bytes[0] & 3) ? 'flood' : 'direct',
						type: (bytes[0] >> 2) & 15,
						lost,
					});
					if (trace.length > 512) trace.shift();
					if (lost) drop = false;
					else inbox[1 - i].push('rx ' + data);
				}
		}
		return [...counts];
	}
	function run(command, index = 0) {
		chain = chain.then(async () => {
			if (closed) throw Error('Lab closed');
			if (command === 'stats') return [...counts];
			if (command === 'drop') {
				drop = true;
				return [...counts];
			}
			if (command.startsWith('sample ')) {
				const value = Number(command.slice(7));
				if (!Number.isInteger(value) || value < 0 || value > 6553) throw Error('Invalid voltage');
				inbox[1].push('mv ' + 10 * value);
				return advance(62000);
			}
			if (command === 'advert') inbox[1].push('advert');
			else if (/^[0-9a-f]{2,352}$/.test(command)) inbox[index].push('serial ' + command);
			else throw Error('Invalid lab command');
			return advance(2400);
		});
		return chain;
	}
	const servers = (pair ? [0, 1] : [0]).map((index) =>
		createServer((socket) => {
			if (clients[index] && !clients[index].destroyed) return socket.destroy();
			clients[index] = socket;
			socket.on('error', () => socket.destroy());
			let buffer = Buffer.alloc(0);
			socket.on('data', (chunk) => {
				buffer = Buffer.concat([buffer, chunk]);
				while (buffer.length >= 3) {
					const n = buffer.readUInt16LE(1);
					if (buffer[0] !== 60 || !n || n > 176) return socket.destroy();
					if (buffer.length < n + 3) return;
					const data = buffer.subarray(3, 3 + n);
					buffer = buffer.subarray(3 + n);
					run(data.toString('hex'), index).catch((e) => {
						if (!closed) console.error(e.message);
						socket.destroy();
					});
				}
			});
		}),
	);
	function close() {
		closed = true;
		clients.forEach((c) => c.destroy());
		servers.forEach((s) => s.close());
		for (const peer of peers) peer.close();
	}
	try {
		const [self, key] = await Promise.all(peers.map((p) => p.ready));
		if (allow) inbox[1].push('allow ' + self);
		if (!pair) await run('advert');
		counts.fill(0);
		trace.length = 0;
		for (const [i, server] of servers.entries()) {
			server.listen(i ? 0 : port, '127.0.0.1');
			await once(server, 'listening');
		}
		return {
			key,
			self,
			trace,
			reboots,
			port: servers[0].address().port,
			peerPort: servers[1]?.address().port,
			run,
			close,
		};
	} catch (error) {
		close();
		throw error;
	}
}
