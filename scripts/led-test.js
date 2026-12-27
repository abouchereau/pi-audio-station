import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeColor } from '../src/led.js';

const colors = [
    ['Rouge', 64, 0, 0],
    ['Vert', 0, 64, 0],
    ['Bleu', 0, 0, 64],
    ['Orange', 64, 20, 0],
    ['Violet', 40, 0, 64],
    ['Jaune', 48, 48, 0],
];

async function setColor(red, green, blue, order) {
    await writeColor([red, green, blue], order, process.env.PYTHON || 'python3');
}

async function main() {
    const args = process.argv.slice(2);
    const order = args.find(arg => arg.startsWith('--order='))?.slice(8).toUpperCase() || 'RGB';
    if (!/^(RGB|RBG|GRB|GBR|BRG|BGR)$/.test(order) ||
        args.some(arg => arg !== '--calibrate' && !arg.startsWith('--order='))) {
        console.error('Usage : npm run test:led -- [--calibrate] [--order=RGB]');
        process.exitCode = 1;
        return;
    }
    const calibrating = args.includes('--calibrate');
    const sequence = calibrating ? [
        ['Octet 1', 64, 0, 0],
        ['Octet 2', 0, 64, 0],
        ['Octet 3', 0, 0, 64],
    ] : colors;
    if (calibrating) console.log('Note la couleur visible pour chaque octet.');
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let written = false;
    try {
        let index = 0;
        while (!controller.signal.aborted) {
            const [name, red, green, blue] = sequence[index++ % sequence.length];
            await setColor(red, green, blue, calibrating ? 'RGB' : order);
            written = true;
            console.log(name);
            await delay(calibrating ? 4000 : 2000, undefined, { signal: controller.signal });
        }
    } catch (error) {
        if (error.name !== 'AbortError') {
            console.error('Erreur SPI :', error.stderr?.trim() || error.message);
            process.exitCode = 1;
        }
    } finally {
        if (written) {
            try {
                await setColor(0, 0, 0);
            } catch (error) {
                console.error('Extinction impossible :', error.stderr?.trim() || error.message);
                process.exitCode = 1;
            }
        }
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await main();
}
