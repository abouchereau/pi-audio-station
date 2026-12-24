import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const helper = fileURLToPath(new URL('./led-spi-write.py', import.meta.url));

// WS2812 uses GRB, most significant bit first. At 2.4 MHz, encode
// each bit as 100 (zero) or 110 (one). Zero bytes provide the reset time.
export function encodeColor(red, green, blue) {
    const bytes = [];
    let bits = '';
    for (const value of [green, red, blue]) {
        for (let bit = 7; bit >= 0; bit--) {
            bits += (value & (1 << bit)) ? '110' : '100';
        }
    }
    for (let i = 0; i < bits.length; i += 8) {
        bytes.push(parseInt(bits.slice(i, i + 8), 2));
    }
    return Buffer.concat([Buffer.alloc(120), Buffer.from(bytes), Buffer.alloc(120)]);
}

const colors = [
    ['Rouge', 64, 0, 0],
    ['Vert', 0, 64, 0],
    ['Bleu', 0, 0, 64],
    ['Orange', 64, 20, 0],
    ['Violet', 40, 0, 64],
    ['Jaune', 48, 48, 0],
];

async function setColor(red, green, blue) {
    await execFileAsync(process.env.PYTHON || 'python3', [
        helper, encodeColor(red, green, blue).toString('hex')
    ]);
}

async function main() {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let written = false;
    try {
        let index = 0;
        while (!controller.signal.aborted) {
            const [name, red, green, blue] = colors[index++ % colors.length];
            await setColor(red, green, blue);
            written = true;
            console.log(name);
            await delay(2000, undefined, { signal: controller.signal });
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
