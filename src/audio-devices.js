import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

// Only parse capture device lines from `arecord -l`, in ALSA's listed order.
export function parseCaptureDevices(output) {
    const devices = [];
    for (const line of output.split(/\r?\n/)) {
        const match = line.match(/^\s*card\s+(\d+)\s*:.*?,\s*device\s+(\d+)\s*:/i);
        if (match) devices.push({ card: match[1], device: match[2], description: line.trim() });
    }
    return devices;
}

export function selectCaptureDevice(devices, name = '') {
    const filter = name.trim().toLowerCase();
    return devices.find(device => !filter || device.description.toLowerCase().includes(filter)) || null;
}

export async function listCaptureDevices() {
    const { stdout } = await execFileAsync('arecord', ['-l'], {
        timeout: 3000, env: { ...process.env, LC_ALL: 'C' }
    });
    return parseCaptureDevices(stdout);
}

export async function findCaptureDevice(name = '') {
    const device = selectCaptureDevice(await listCaptureDevices(), name);
    if (!device) throw new Error(name.trim()
        ? `Entrée audio introuvable pour le filtre : ${name}`
        : 'Aucune entrée de capture audio détectée par ALSA.');
    return device;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        const devices = await listCaptureDevices();
        for (const device of devices) console.log(`[INFO] ${device.description}`);
        const selected = selectCaptureDevice(devices, process.env.AUDIO_DEVICE_NAME || '');
        if (!selected) throw new Error('Aucune entrée de capture ne correspond à la sélection.');
        console.log(`[OK] Entrée sélectionnée : ${selected.description}`);
    } catch (error) {
        console.error(`[ÉCHEC] ${error.message}`);
        process.exitCode = 1;
    }
}
