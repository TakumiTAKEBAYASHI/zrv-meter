import test from 'node:test';
import assert from 'node:assert/strict';
import { Ear, micReason, record, toWav } from '../js/mic.js';

test('WAVの見出しと値', () => {
  const b = Buffer.from(toWav(Float32Array.from([0, 1, -1, 2]), 16000));
  assert.deepEqual([b.toString('latin1', 0, 4), b.readUInt32LE(4), b.toString('latin1', 8, 16), b.readUInt32LE(24), b.readUInt32LE(40), b.length], ['RIFF', 44, 'WAVEfmt ', 16000, 8, 52]);
  assert.deepEqual([44, 46, 48, 50].map((i) => b.readInt16LE(i)), [0, 32767, -32767, 32767]);
});

test('使えない・断られたときは、理由が分かる', async () => {
  await assert.rejects(record(10, () => {}, { devices: null }), (e) => /対応していません/.test(micReason(e)));
  globalThis.MediaRecorder = class {};
  await assert.rejects(record(10, () => {}, { devices: { getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } } }), (e) => /許可されていません/.test(micReason(e)));
  delete globalThis.MediaRecorder;
  assert.match(micReason(new Error('変な失敗')), /変な失敗/);
});

test('話し終わってから止める。黙っている間や、一瞬の物音では止めない', () => {
  const run = (levels) => { const ear = new Ear(); return levels.findIndex((v, i) => ear.put(v, i * 80)); };
  const quiet = (n) => Array(n).fill(0.004), speech = (n) => Array.from({ length: n }, (_, i) => (i % 7 === 6 ? 0.01 : 0.1));
  assert.equal(run(quiet(120)), -1);
  assert.equal(run([...quiet(20), 0.3, ...quiet(100)]), -1);
  const at = run([...quiet(10), ...speech(30), ...quiet(60)]);
  assert.ok(at > 40 + 11 && at < 40 + 22, `${at}`);
  assert.equal(run([...quiet(10), ...speech(20), ...quiet(8), ...speech(20)]), -1); // 言葉の間
  assert.ok(run([...Array(20).fill(0.02), ...speech(20), ...Array(40).fill(0.02)]) > 40); // エンジンのかかった車内
});
