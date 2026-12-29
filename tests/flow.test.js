import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_FLOW, flowOf } from '../js/flow.js';

const at = (speed, rpm, engine, battery, before) => flowOf({ speed, rpm, engine, battery }, before);
const pick = ({ battery, engine, wheels, label }) => [battery, engine, wheels, label];

test('走り方ごとに、流れの向きが決まる', () => {
  assert.deepEqual(pick(at(30, 0, 0, 12)), ['out', false, 'drive', 'EV走行']);
  assert.deepEqual(pick(at(80, 2100, 25, -6)), ['in', true, 'drive', '走りながら充電']);
  assert.deepEqual(pick(at(60, 3000, 35, 15)), ['out', true, 'drive', 'エンジン＋電池']);
  assert.deepEqual(pick(at(60, 5000, 60, 25)), ['out', true, 'drive', 'エンジン＋電池']);
  assert.deepEqual(pick(at(50, 0, 0, -20)), ['in', false, 'regen', '回生中']);
  assert.deepEqual(pick(at(50, 1500, 0, -20)), ['in', false, 'regen', '回生中']); // 燃料カット中
  assert.deepEqual(pick(at(0, 1300, 8, -6)), ['in', true, null, '停車中に充電']);
  assert.deepEqual(pick(at(0, 0, 0, 0.6)), [null, false, null, '停車中']);
  assert.deepEqual(pick(at(40, 0, 0, 0.3)), [null, false, null, '惰性走行']);
});

test('値がなければ何も流さない', () => {
  assert.equal(at(null, 0, 0, 5), NO_FLOW);
  assert.equal(at(30, 0, 0, null), NO_FLOW);
  assert.equal(at(30, null, null, 5).label, 'EV走行');
});

test('境目の値で、流れが付いたり消えたりしない', () => {
  assert.equal(at(30, 0, 0, 1).wheels, null);
  assert.equal(at(30, 0, 0, 1, at(30, 0, 0, 5)).wheels, 'drive');
});
