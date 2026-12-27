
import os from "node:os";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { StatusLed, selectStatus } from './status-led.js';
import { findCaptureDevice } from './audio-devices.js';

const execFileAsync = promisify(execFile);
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));

const CONFIG = {
    audioDeviceName: process.env.AUDIO_DEVICE_NAME || '',
    keyboardName: process.env.KEYBOARD_NAME || "",
    homeRecordDir: process.env.RECORD_DIR || path.join(os.homedir(), "recordings"),
    sampleRate: Number(process.env.SAMPLE_RATE || 48000),
    channels: Number(process.env.CHANNELS || 2),
    captureVolume: process.env.CAPTURE_VOLUME ?? "70",
    python: process.env.PYTHON || "python3",
    ledEnabled: process.env.LED_ENABLED !== '0',
    ledOrder: (process.env.LED_ORDER || 'RGB').toUpperCase(),
};

class AudioRecorder {
    constructor() {
        this.audioDevice = null;
        this.detectedAudioDescription = null;
        this.recordProcess = null;
        this.isStarting = false;
        this.isStopping = false;
        this.shuttingDown = false;
        this.keyboardProcess = null;
        this.keyboardRestartTimer = null;
        this.keyboardReady = false;
        this.keyboardChecked = false;
        this.audioAvailable = false;
        this.audioChecked = false;
        this.recordingActive = false;
        this.fault = null;
        this.audioMonitor = null;
        this.probingAudio = false;
        this.powerRequestPending = false;
        this.led = new StatusLed({
            enabled: CONFIG.ledEnabled, order: CONFIG.ledOrder, python: CONFIG.python,
            log: (...args) => this.log(...args)
        });
    }

    log(...args) {
        console.log(new Date().toLocaleString("fr-FR"), "-", ...args);
    }

    updateStatus() {
        this.led.setState(selectStatus({
            shuttingDown: this.shuttingDown, recording: this.recordingActive,
            starting: this.isStarting, audioChecked: this.audioChecked,
            keyboardChecked: this.keyboardChecked, audioAvailable: this.audioAvailable,
            keyboardReady: this.keyboardReady, fault: this.fault
        }));
    }

    async findAudioCard() {
        return findCaptureDevice(CONFIG.audioDeviceName);
    }

    async checkAudioCard() {
        this.audioDevice = await this.findAudioCard();
        return this.audioDevice;
    }

    async probeAudio() {
        if (this.probingAudio || this.shuttingDown) return;
        this.probingAudio = true;
        const wasAvailable = this.audioAvailable;
        const wasChecked = this.audioChecked;
        try {
            const detected = await this.findAudioCard();
            this.audioAvailable = true;
            if (detected.description !== this.detectedAudioDescription) {
                this.log('Entrée audio sélectionnée :', detected.description);
                this.detectedAudioDescription = detected.description;
            }
            if (wasChecked && !wasAvailable) this.log('Entrée audio de nouveau détectée.');
            if (!wasAvailable && this.fault === 'audio') this.fault = null;
        } catch (error) {
            this.audioAvailable = false;
            this.detectedAudioDescription = null;
            if (!wasChecked || wasAvailable) this.log('Entrée audio indisponible :', error.message);
        } finally {
            this.audioChecked = true;
            this.probingAudio = false;
            this.updateStatus();
        }
    }

    startStatusMonitor() {
        this.updateStatus();
        void this.probeAudio();
        this.audioMonitor = setInterval(() => void this.probeAudio(), 5000);
        this.audioMonitor.unref();
    }

    async applyCaptureVolume() {
        const volume = CONFIG.captureVolume.trim();
        if (volume === "") return;
        if (!/^\d{1,3}$/.test(volume) || Number(volume) > 100) {
            this.log("CAPTURE_VOLUME invalide : utiliser un entier de 0 à 100.");
            return;
        }

        try {
            const options = { env: { ...process.env, LC_ALL: "C" } };
            const card = this.audioDevice.card;
            const { stdout } = await execFileAsync(
                "amixer", ["-c", card, "scontents"], options
            );
            const controls = [];
            for (const block of stdout.split(/(?=^Simple mixer control ')/m)) {
                const header = block.match(/^Simple mixer control '(.+)',(\d+)/);
                const capabilities = block.match(/^\s*Capabilities:\s*(.*)$/m);
                if (header && capabilities && /\bcvolume(?:\b|[-\s])/.test(capabilities[1])) {
                    controls.push({ name: header[1], index: header[2] });
                }
            }
            const control = controls.find(item => item.name.toLowerCase() === "capture") || controls[0];
            if (!control) {
                this.log("Aucun contrôle de volume de capture ALSA disponible.");
                return;
            }

            await execFileAsync("amixer", [
                "-c", card, "sset", `${control.name},${control.index}`, "capture", `${Number(volume)}%`
            ], options);
            this.log(`Volume de capture : ${Number(volume)}% (${control.name}).`);
        } catch (error) {
            this.log("Réglage du volume de capture impossible :", error.message);
        }
    }

    async getUsbMountPoint() {
        const { stdout } = await execFileAsync("lsblk", [
            "--json",
            "--paths",
            "--output",
            "NAME,TRAN,TYPE,MOUNTPOINTS"
        ]);

        const parsed = JSON.parse(stdout);
        const candidates = [];

        const visit = (devices, parentIsUsb = false) => {
            for (const device of devices || []) {
                const isUsb =
                    parentIsUsb ||
                    String(device.tran || "").toLowerCase() === "usb";

                if (isUsb) {
                    const points = Array.isArray(device.mountpoints)
                        ? device.mountpoints
                        : (device.mountpoints ? [device.mountpoints] : []);

                    for (const point of points) {
                        if (point && !candidates.includes(point)) {
                            candidates.push(point);
                        }
                    }
                }

                if (device.children) {
                    visit(device.children, isUsb);
                }
            }
        };

        visit(parsed.blockdevices);

        for (const mountPoint of candidates) {
            try {
                await fs.access(mountPoint, fsConstants.W_OK);
                return mountPoint;
            } catch {
                // Volume non accessible en écriture.
            }
        }

        return null;
    }

    async getRecordDirectory() {
        let usbMountPoint = null;

        try {
            usbMountPoint = await this.getUsbMountPoint();
        } catch (error) {
            this.log("Détection USB impossible :", error.message);
        }

        if (usbMountPoint) {
            this.log("Clé USB sélectionnée :", usbMountPoint);
            return usbMountPoint;
        }

        await fs.mkdir(CONFIG.homeRecordDir, {
            recursive: true
        });

        this.log(
            "Aucune clé USB accessible : utilisation de",
            CONFIG.homeRecordDir
        );

        return CONFIG.homeRecordDir;
    }

    async createFilePath(directory) {
        const now = new Date();
        const pad = (n, width = 2) =>
            String(n).padStart(width, "0");

        const stamp =
            `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_` +
            `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

        let filename = `record_${stamp}.wav`;
        let filepath = path.join(directory, filename);
        let suffix = 1;

        while (true) {
            try {
                await fs.access(filepath);
                filename = `record_${stamp}_${pad(suffix)}.wav`;
                filepath = path.join(directory, filename);
                suffix++;
            } catch {
                return filepath;
            }
        }
    }

    async startRecord() {
        if (this.shuttingDown || this.powerRequestPending || this.recordProcess || this.isStarting) {
            return;
        }

        this.isStarting = true;
        this.updateStatus();
        let stage = 'audio';

        try {
            await this.checkAudioCard();
            await this.applyCaptureVolume();

            stage = 'storage';
            const directory = await this.getRecordDirectory();
            const filepath = await this.createFilePath(directory);
            if (this.shuttingDown || this.powerRequestPending) return;

            const device =
                `plughw:${this.audioDevice.card},${this.audioDevice.device}`;

            this.log("Démarrage de l'enregistrement.");
            this.log("Entrée audio :", device);
            this.log("Fichier :", filepath);

            stage = 'audio';
            const child = spawn("arecord", [
                "-q",
                "-f", "S16_LE",
                "-c", String(CONFIG.channels),
                "-r", String(CONFIG.sampleRate),
                "-D", device,
                filepath
            ], {
                stdio: ["ignore", "ignore", "pipe"]
            });

            this.recordProcess = child;
            child.stderrOutput = "";

            child.stderr.on("data", chunk => {
                child.stderrOutput += chunk.toString();
            });

            const closed = new Promise(resolve => {
                child.once("close", (code, signal) => {
                    this.recordingActive = false;
                    if (!this.isStopping && !this.shuttingDown && !this.isStarting) {
                        this.fault = 'audio';
                    }
                    this.updateStatus();
                    if (this.recordProcess === child) {
                        this.recordProcess = null;
                    }

                    if (code === 0 || signal === "SIGINT") {
                        this.log("Enregistrement terminé :", filepath);
                    } else {
                        this.log(
                            "arecord s'est arrêté avec une erreur.",
                            child.stderrOutput.trim() ||
                            `code=${code}, signal=${signal}`
                        );
                    }

                    resolve({ code, signal });
                });
            });

            child.once("error", error => {
                this.log("Erreur de lancement de arecord :", error.message);
            });

            await new Promise((resolve, reject) => {
                const onSpawn = () => {
                    cleanup();
                    resolve();
                };

                const onError = error => {
                    cleanup();
                    reject(error);
                };

                const cleanup = () => {
                    child.off("spawn", onSpawn);
                    child.off("error", onError);
                };

                child.once("spawn", onSpawn);
                child.once("error", onError);
            });

            await new Promise(resolve => setTimeout(resolve, 300));

            if (child.exitCode !== null || child.signalCode !== null) {
                const result = await closed;

                throw new Error(
                    child.stderrOutput.trim() ||
                    `arecord s'est arrêté immédiatement (${JSON.stringify(result)})`
                );
            }

            this.log("ENREGISTREMENT EN COURS — touche 0 pour arrêter.");
            this.recordingActive = true;
            this.fault = null;

        } catch (error) {
            this.fault = stage === 'audio' ? 'audio' : 'error';
            this.log("Impossible de démarrer :", error.message);

            if (this.recordProcess && this.recordProcess.exitCode !== null) {
                this.recordProcess = null;
            }

        } finally {
            this.isStarting = false;
            this.updateStatus();
        }
    }

    async stopRecord() {
        const child = this.recordProcess;

        if (!child || this.isStopping) return;

        this.isStopping = true;

        this.log("Arrêt demandé : finalisation du fichier WAV...");

        try {
            const closed = new Promise(resolve => {
                child.once("close", resolve);
            });

            child.kill("SIGINT");

            const timeout = new Promise(resolve => {
                const timer = setTimeout(
                    () => resolve("timeout"),
                    5000
                );
                timer.unref();
            });

            const result = await Promise.race([closed, timeout]);

            if (
                result === "timeout" &&
                child.exitCode === null &&
                child.signalCode === null
            ) {
                this.log("arecord ne répond pas à SIGINT, envoi de SIGTERM.");

                child.kill("SIGTERM");
                await closed;
            }

        } finally {
            this.isStopping = false;
        }
    }

    async handleKey(keyCode) {
        // Touche 1 : démarrer
        if (keyCode === "KEY_KP1" || keyCode === "KEY_END") {
            if (this.recordProcess || this.isStarting) {
                this.log("Touche 1 ignorée : enregistrement déjà en cours.");
            } else {
                await this.startRecord();
            }
        }

        // Touche 0 : arrêter
        else if (keyCode === "KEY_KP0" || keyCode === "KEY_INSERT") {
            if (!this.recordProcess) {
                this.log("Touche 0 ignorée : aucun enregistrement en cours.");
            } else {
                await this.stopRecord();
            }
        }
    }

    async finishRecording() {
        const child = this.recordProcess;
        if (!child) return;
        await this.stopRecord();
        // Another stop may already be finalizing the WAV.
        if (child.exitCode === null && child.signalCode === null) {
            await new Promise(resolve => child.once('close', resolve));
        }
    }

    async requestPowerAction(action) {
        if (!['reboot', 'poweroff'].includes(action) || this.shuttingDown || this.powerRequestPending) return;
        this.powerRequestPending = true;
        this.log(action === 'reboot' ? 'Redémarrage demandé au pavé.' : 'Extinction demandée au pavé.');
        try {
            await this.finishRecording();
            await execFileAsync('systemctl', ['--no-ask-password', '--no-block', action], { timeout: 10000 });
        } catch (error) {
            this.fault = 'error';
            this.log('Commande d’alimentation refusée ou en échec :', error.stderr?.trim() || error.message);
            this.updateStatus();
        } finally {
            this.powerRequestPending = false;
        }
    }

    startKeyboardListener() {
        if (this.shuttingDown) return;

        const helper = path.join(APP_DIR, "helpers", "keyboard.py");

        this.log("Démarrage de l'écoute du pavé numérique...");

        const child = spawn(
            CONFIG.python,
            [helper, CONFIG.keyboardName],
            {
                stdio: ["ignore", "pipe", "pipe"]
            }
        );

        this.keyboardProcess = child;

        let buffer = "";

        child.stdout.setEncoding("utf8");

        child.stdout.on("data", chunk => {
            buffer += chunk;

            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || "";

            for (const line of lines) {
                if (!line.trim()) continue;

                try {
                    const event = JSON.parse(line);

                    if (event.type === "key") {
                        this.handleKey(event.code).catch(error =>
                            this.log("Erreur traitement clavier :", error.message)
                        );
                    } else if (event.type === 'power') {
                        void this.requestPowerAction(event.action);
                    } else if (event.type === "status") {
                        this.log(event.message);
                    } else if (event.type === 'keyboard') {
                        this.keyboardChecked = true;
                        this.keyboardReady = event.ready === true;
                        this.updateStatus();
                    }

                } catch {
                    this.log("Message clavier illisible :", line);
                }
            }
        });

        child.stderr.setEncoding("utf8");

        child.stderr.on("data", data => {
            this.log("Clavier :", data.trim());
        });

        child.once("error", error => {
            this.log(
                "Impossible de lancer le lecteur clavier :",
                error.message
            );
        });

        child.once("close", code => {
            this.keyboardChecked = true;
            this.keyboardReady = false;
            this.updateStatus();
            if (this.keyboardProcess === child) {
                this.keyboardProcess = null;
            }

            if (this.shuttingDown) return;

            this.log(
                `Lecteur clavier arrêté (code ${code}). ` +
                "Nouvelle tentative dans 3 secondes."
            );

            this.keyboardRestartTimer = setTimeout(
                () => this.startKeyboardListener(),
                3000
            );
        });
    }

    async shutdown(signal = "arrêt") {
        if (this.shuttingDown) return;

        this.shuttingDown = true;
        this.updateStatus();
        clearInterval(this.audioMonitor);

        this.log(`Arrêt du service (${signal}).`);

        if (this.keyboardRestartTimer) {
            clearTimeout(this.keyboardRestartTimer);
        }

        if (this.recordProcess) {
            await this.finishRecording();
        }

        if (this.keyboardProcess) {
            this.keyboardProcess.kill("SIGTERM");
        }

        await this.led.close();
        process.exit(0);
    }
}


// ----------------------------------------
// Démarrage de l'application
// ----------------------------------------

const recorder = new AudioRecorder();

console.log("========================================");
console.log(" Raspberry Pi - Enregistreur audio USB");
console.log(" Touche 1 : démarrer | Touche 0 : arrêter");
console.log("========================================");

recorder.startStatusMonitor();
recorder.startKeyboardListener();

process.on("SIGTERM", () => recorder.shutdown("SIGTERM"));
process.on("SIGINT", () => recorder.shutdown("SIGINT"));

process.on("uncaughtException", error => {
    console.error("Erreur non interceptée :", error);
    recorder.shutdown("exception");
});

process.on("unhandledRejection", error => {
    console.error("Promesse rejetée :", error);
    recorder.shutdown("rejection");
});
