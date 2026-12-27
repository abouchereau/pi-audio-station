import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCaptureDevices, selectCaptureDevice } from '../src/audio-devices.js';

const output = `**** List of CAPTURE Hardware Devices ****
card 2: USB [USB Audio], device 0: USB Audio [USB Audio]
  Subdevices: 1/1
card 4: Mic [Desk Microphone], device 1: USB Audio [USB Audio #1]
  Subdevice #0: subdevice #0
`;

test('liste uniquement les entrées de capture dans l’ordre ALSA', () => {
    const devices = parseCaptureDevices(output);
    assert.deepEqual(devices.map(({ card, device }) => [card, device]), [['2', '0'], ['4', '1']]);
    assert.equal(selectCaptureDevice(devices).card, '2');
});

test('le filtre facultatif est insensible à la casse et ne retombe pas sur une autre entrée', () => {
    const devices = parseCaptureDevices(output);
    assert.equal(selectCaptureDevice(devices, 'desk microphone').card, '4');
    assert.equal(selectCaptureDevice(devices, 'absent'), null);
    assert.equal(selectCaptureDevice(parseCaptureDevices('aucune carte')), null);
});
