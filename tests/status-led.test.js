import test from 'node:test';
import assert from 'node:assert/strict';
import { StatusLed, selectStatus } from '../src/status-led.js';
import { encodeColor } from '../src/led.js';

const ready = { audioChecked: true, keyboardChecked: true,
    audioAvailable: true, keyboardReady: true };

test('les états reflètent la disponibilité et l’enregistrement', () => {
    assert.equal(selectStatus({ ...ready, audioChecked: false }), 'initializing');
    assert.equal(selectStatus(ready), 'ready');
    assert.equal(selectStatus({ ...ready, keyboardReady: false }), 'error');
    assert.equal(selectStatus({ ...ready, audioAvailable: false }), 'audioError');
    assert.equal(selectStatus({ ...ready, fault: 'audio' }), 'audioError');
    assert.equal(selectStatus({ ...ready, fault: 'error' }), 'error');
    assert.equal(selectStatus({ ...ready, recording: true, keyboardReady: false }), 'recording');
    assert.equal(selectStatus({ ...ready, recording: true, shuttingDown: true }), 'off');
});

test('les écritures sont sérialisées et la fermeture éteint le voyant', async () => {
    const writes = [];
    let release;
    const led = new StatusLed({ write: color => {
        writes.push(color);
        if (writes.length === 1) return new Promise(resolve => { release = resolve; });
        return Promise.resolve();
    } });
    led.setState('initializing');
    led.setState('ready');
    led.setState('recording');
    const closing = led.close();
    release();
    await closing;
    assert.deepEqual(writes, [[0, 0, 48], [0, 0, 0]]);
});

test('une panne SPI ne rejette pas les changements d’état', async () => {
    const led = new StatusLed({ write: async () => { throw new Error('SPI absent'); }, log: () => {} });
    led.setState('ready');
    await led.close();
    assert.equal(led.failed, true);
});

test('l’encodage conserve les canaux et le signal de reset', () => {
    assert.deepEqual(encodeColor(1, 2, 3), encodeColor(1, 2, 3, 'RGB'));
    assert.deepEqual(encodeColor(1, 2, 3, 'RGB'), encodeColor(2, 1, 3, 'GRB'));
    const frame = encodeColor(0, 0, 0);
    assert.equal(frame.length, 249);
    assert.equal(frame.subarray(120, 129).toString('hex'), '924924924924924924');
});
