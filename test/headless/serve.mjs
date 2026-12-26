import { startLab } from './bridge.mjs';
import { createInterface } from 'node:readline';
const lab = await startLab(Number(process.argv[2] ?? 0), {
	companion: process.env.COMPANION_VERSION,
	repeater: process.env.REPEATER_VERSION,
	allow: process.argv.includes('--allow'),
});
console.log(JSON.stringify({ host: '127.0.0.1', port: lab.port, key: lab.key }));
try {
	for await (const line of createInterface({ input: process.stdin })) {
		if (line === 'quit') break;
		if (
			!/^(stats|advert|drop|sample [0-9]{1,5})$/.test(line) ||
			Number(line.split(' ')[1]) > 6553
		) {
			console.error('Use stats, advert, sample 400, drop or quit');
			continue;
		}
		console.log(JSON.stringify(await lab.run(line)));
	}
} finally {
	lab.close();
}
