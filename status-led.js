import { writeColor } from './led.js';

const COLORS = {
    off: [0, 0, 0],
    initializing: [0, 0, 48],
    ready: [0, 48, 0],
    recording: [64, 0, 0],
    error: [64, 20, 0],
    audioError: [40, 0, 64],
};
const BLINKING = new Set(['initializing', 'recording', 'audioError']);

// A recording stays visible even if the keypad is unplugged.
export function selectStatus({ shuttingDown, recording, starting, audioChecked,
    keyboardChecked, audioAvailable, keyboardReady, fault }) {
    if (shuttingDown) return 'off';
    if (recording) return 'recording';
    if (starting || !audioChecked || !keyboardChecked) return 'initializing';
    if (fault === 'audio' || !audioAvailable) return 'audioError';
    if (fault || !keyboardReady) return 'error';
    return 'ready';
}

export class StatusLed {
    constructor({ enabled = true, order = 'GRB', python = 'python3', log = console.log,
        write = color => writeColor(color, order, python) } = {}) {
        this.enabled = enabled;
        this.write = write;
        this.log = log;
        this.state = null;
        this.timer = null;
        this.retry = null;
        this.pending = null;
        this.writing = null;
        this.failed = false;
        this.closed = false;
    }

    setState(state) {
        if (!this.enabled || this.closed || state === this.state) return;
        if (!(state in COLORS)) throw new Error(`État LED inconnu : ${state}`);
        this.state = state;
        clearInterval(this.timer);
        clearTimeout(this.retry);
        this.timer = null;
        this.retry = null;
        this.queue(COLORS[state]);
        if (BLINKING.has(state)) {
            let lit = true;
            this.timer = setInterval(() => {
                lit = !lit;
                this.queue(lit ? COLORS[state] : COLORS.off);
            }, 500);
            this.timer.unref();
        }
    }

    queue(color) {
        this.pending = color;
        if (!this.writing) {
            this.writing = this.drain().finally(() => {
                this.writing = null;
                if (this.pending) this.queue(this.pending);
            });
        }
    }

    async drain() {
        while (this.pending) {
            const color = this.pending;
            this.pending = null;
            try {
                await this.write(color);
                if (this.failed) this.log('Voyant LED de nouveau disponible.');
                this.failed = false;
                clearTimeout(this.retry);
                this.retry = null;
            } catch (error) {
                if (!this.failed) this.log('Voyant LED indisponible :', error.stderr?.trim() || error.message);
                this.failed = true;
                if (!this.closed && !BLINKING.has(this.state) && !this.retry) {
                    this.retry = setTimeout(() => {
                        this.retry = null;
                        if (!this.closed) this.queue(COLORS[this.state]);
                    }, 3000);
                    this.retry.unref();
                }
            }
        }
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.timer);
        clearTimeout(this.retry);
        if (!this.enabled) return;
        this.state = 'off';
        this.queue(COLORS.off);
        while (this.writing) await this.writing;
    }
}
