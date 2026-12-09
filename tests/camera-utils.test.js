import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConstraints, describeCameraError, formatResolution, isIpevo,
  normaliseDevices, pickPreferredDevice, presetLadder,
} from '../public/js/camera-utils.js';

const devices = normaliseDevices([
  { kind: 'audioinput', deviceId: 'mic', label: 'MacBook Mic' },
  { kind: 'videoinput', deviceId: 'cam-a', label: 'FaceTime HD Camera' },
  { kind: 'videoinput', deviceId: 'cam-b', label: 'IPEVO V4K (1778:d009)' },
]);

test('normaliseDevices keeps video inputs and strips USB ids', () => {
  assert.equal(devices.length, 2);
  assert.equal(devices[1].label, 'IPEVO V4K');
  assert.equal(devices[1].isIpevo, true);
});

test('normaliseDevices labels unnamed devices (pre-permission)', () => {
  const [d] = normaliseDevices([{ kind: 'videoinput', deviceId: '', label: '' }]);
  assert.equal(d.label, 'Camera 1');
});

test('pickPreferredDevice: saved → IPEVO → first', () => {
  assert.equal(pickPreferredDevice(devices, 'cam-a').deviceId, 'cam-a');
  assert.equal(pickPreferredDevice(devices, 'missing').deviceId, 'cam-b');
  assert.equal(pickPreferredDevice([devices[0]]).deviceId, 'cam-a');
  assert.equal(pickPreferredDevice([]), null);
});

test('isIpevo matches common labels', () => {
  assert.ok(isIpevo('IPEVO V4K'));
  assert.ok(isIpevo('ipevo v4k ultra'));
  assert.ok(!isIpevo('FaceTime HD Camera'));
});

test('buildConstraints uses ideal resolution and exact device', () => {
  const c = buildConstraints('cam-b', 'max');
  assert.equal(c.audio, false);
  assert.deepEqual(c.video.deviceId, { exact: 'cam-b' });
  assert.deepEqual(c.video.width, { ideal: 3264 });
  const any = buildConstraints(null, 'any');
  assert.equal(any.video.width, undefined);
  assert.equal(any.video.deviceId, undefined);
});

test('presetLadder degrades from the chosen preset', () => {
  assert.deepEqual(presetLadder('hd'), ['hd', 'sd', 'any']);
  assert.deepEqual(presetLadder('bogus'), ['max', 'hd', 'sd', 'any']);
});

test('describeCameraError maps known errors', () => {
  assert.equal(describeCameraError({ name: 'NotAllowedError' }).code, 'permission');
  assert.equal(describeCameraError({ name: 'NotFoundError' }).code, 'not-found');
  assert.equal(describeCameraError({ name: 'NotReadableError' }).code, 'busy');
  assert.equal(describeCameraError(new Error('x')).code, 'unknown');
});

test('formatResolution', () => {
  assert.equal(formatResolution({ width: 3264, height: 2448, frameRate: 30 }), '3264×2448 · 8.0MP · 30 fps');
  assert.equal(formatResolution({}), '');
});
