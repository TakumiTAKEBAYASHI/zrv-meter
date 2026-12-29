import test from 'node:test';
import assert from 'node:assert/strict';
import { micReason, record, toWav } from '../js/mic.js';

test('WAVの見出しと値', () => {
  const b = Buffer.from(toWav(Float32Array.from([0, 1, -1, 2]), 16000));
  assert.deepEqual([b.toString('latin1', 0, 4), b.readUInt32LE(4), b.toString('latin1', 8, 16), b.readUInt32LE(24), b.readUInt32LE(40), b.length], ['RIFF', 44, 'WAVEfmt ', 16000, 8, 52]);
  assert.deepEqual([44, 46, 48, 50].map((i) => b.readInt16LE(i)), [0, 32767, -32767, 32767]);
});

test('使えない・断られたときは、理由が分かる', async () => {
  await assert.rejects(record(10, () => {}, undefined), (e) => /対応していません/.test(micReason(e)));
  globalThis.MediaRecorder = class {};
  await assert.rejects(record(10, () => {}, { getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } }), (e) => /許可されていません/.test(micReason(e)));
  delete globalThis.MediaRecorder;
  assert.match(micReason(new Error('変な失敗')), /変な失敗/);
});
