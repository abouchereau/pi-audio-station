import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const helper = fileURLToPath(new URL('./helpers/led-spi-write.py', import.meta.url));

export function encodeColor(red, green, blue, order = 'RGB') {
    if (!/^(RGB|RBG|GRB|GBR|BRG|BGR)$/.test(order)) {
        throw new Error('Ordre invalide : utiliser une permutation de RGB.');
    }
    const channels = { R: red, G: green, B: blue };
    let bits = '';
    for (const channel of order) {
        for (let bit = 7; bit >= 0; bit--) {
            bits += (channels[channel] & (1 << bit)) ? '110' : '100';
        }
    }
    const bytes = [];
    for (let i = 0; i < bits.length; i += 8) {
        bytes.push(parseInt(bits.slice(i, i + 8), 2));
    }
    return Buffer.concat([Buffer.alloc(120), Buffer.from(bytes), Buffer.alloc(120)]);
}

export async function writeColor(color, order = 'RGB', python = 'python3') {
    await execFileAsync(python, [helper, encodeColor(...color, order).toString('hex')], {
        timeout: 2000
    });
}
