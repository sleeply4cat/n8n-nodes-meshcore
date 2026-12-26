// Runs in the disposable n8n container. Both the fake radio and the second client
// are restricted to container loopback. No serial, Bluetooth or LAN connections.
if (process.env.NODE_TEST_CONTEXT) process.exit(0);
const net = require('node:net');
const fs = require('node:fs');
const mux = process.argv[2] === '1';
const mark = (name) => fs.writeFileSync('/tmp/' + name, '1');
const peers = new Set();
function frames(socket, receive) {
	let pending = Buffer.alloc(0);
	socket.on('data', (chunk) => {
		pending = Buffer.concat([pending, chunk]);
		while (pending.length >= 3) {
			const end = 3 + pending.readUInt16LE(1);
			if (pending.length < end) return;
			receive(pending.subarray(3, end));
			pending = pending.subarray(end);
		}
	});
}
function secondClient() {
	const client = net.connect(5000, '127.0.0.1');
	const query = () => client.write(Buffer.from([60, 1, 0, 5]));
	let receivedAdvert = false;
	client.once('connect', query);
	frames(client, (body) => {
		if (body[0] === 128 && body.subarray(1).equals(Buffer.alloc(32, 42))) {
			receivedAdvert = true;
			query();
		}
		if (body[0] === 9 && body.readUInt32LE(1) === 42) {
			mark(receivedAdvert ? 'second-client-ok' : 'radio-ready');
		}
	});
}
let initialized = false;
net
	.createServer((socket) => {
		peers.add(socket);
		socket.on('close', () => peers.delete(socket));
		socket.on('error', () => socket.destroy());
		frames(socket, ([command, ...args]) => {
			const send = (bytes) => socket.write(Buffer.from([62, bytes.length, 0, ...bytes]));
			switch (command) {
				case 50: {
					const expected = Buffer.from([
						...Buffer.alloc(32, 1),
						8,
						99,
						0,
						0,
						0,
						16,
						14,
						0,
						4,
						1,
						116,
						0,
						10,
					]);
					if (!Buffer.from(args).equals(expected)) throw new Error('Unexpected subscription');
					send([6, 0, 42, 0, 0, 0, 100, 0, 0, 0]);
					setTimeout(() => send([140, 0, 98, 0, 0, 0, 1, 2, 3, 4]), 20);
					setTimeout(() => send([140, 0, 42, 0, 0, 0, 8, 7, 0, 0, ...Buffer.from('lab')]), 60);
					mark('subscription-request');
					return;
				}
				case 66:
					if (Buffer.from(args).toString() !== 'ver') throw new Error('Unexpected CLI command');
					return send([29, ...Buffer.from('mock-1.19')]);
				case 22:
					return send([13, 14, ...Buffer.alloc(19)]);
				case 1:
					return send([5, ...Buffer.alloc(60)]);
				case 5:
					return send([9, 42, 0, 0, 0]);
				case 10:
					send([10]);
					if (mux && !initialized) {
						initialized = true;
						secondClient();
					}
					return;
				default:
					throw new Error('Unexpected companion command ' + command);
			}
		});
	})
	.listen(mux ? 5001 : 5000, '127.0.0.1', () => {
		mark(mux ? 'mock-listening' : 'radio-ready');
	});
// The test requests synthetic incoming events once the workflow is active.
const timer = setInterval(() => {
	if (!fs.existsSync('/tmp/emit-advert') || !peers.size) return;
	clearInterval(timer);
	for (const socket of peers) {
		socket.write(Buffer.from([62, 33, 0, 128, ...Buffer.alloc(32, 42)]));
		for (const tag of [98, 99]) {
			socket.write(Buffer.from([62, 14, 0, 140, 0, tag, 0, 0, 0, 23, 0, 0, 0, 1, 116, 1, 144]));
		}
	}
}, 100);
