import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_FLOW, Steady, flowOf } from '../js/flow.js';

const at = (speed, rpm, engine, battery, before) => flowOf({ speed, rpm, engine, battery }, before);
const pick = ({ battery, engine, wheels, label, mood }) => [battery, engine, wheels, label, mood];

test('走り方ごとに、流れの向きと線の色が決まる', () => {
  assert.deepEqual(pick(at(30, 0, 0, 12)), ['out', false, 'drive', 'EV走行', 'ev']);
  assert.deepEqual(pick(at(80, 2100, 25, -6)), ['in', true, 'drive', '走りながら充電', '']);
  assert.deepEqual(pick(at(60, 3000, 35, 15)), ['out', true, 'drive', 'エンジン＋電池', '']);
  assert.deepEqual(pick(at(60, 5000, 60, 25)), ['out', true, 'drive', 'エンジン＋電池', 'strong']);
  assert.deepEqual(pick(at(50, 0, 0, -20)), ['in', false, 'regen', '回生中', 'regen']);
  assert.deepEqual(pick(at(50, 1500, 0, -20)), ['in', false, 'regen', '回生中', 'regen']); // 燃料カット中
  assert.deepEqual(pick(at(0, 1300, 8, -6)), ['in', true, null, '停車中に充電', '']);
  assert.deepEqual(pick(at(0, 0, 0, 0.6)), [null, false, null, '停車中', '']);
  assert.deepEqual(pick(at(40, 0, 0, 0.3)), [null, false, null, '惰性走行', 'ev']);
});

test('値がなければ何も流さない', () => {
  assert.equal(at(null, 0, 0, 5), NO_FLOW);
  assert.equal(at(30, 0, 0, null), NO_FLOW);
  assert.equal(at(30, null, null, 5).label, 'EV走行');
});

test('境目の値で、流れが付いたり消えたりしない', () => {
  assert.equal(at(30, 0, 0, 1).wheels, null);
  assert.equal(at(30, 0, 0, 1, at(30, 0, 0, 5)).wheels, 'drive');
  assert.equal(at(80, 5000, 55, 0).mood, '');
  assert.equal(at(80, 5000, 55, 0, at(80, 5000, 65, 0)).mood, 'strong');
});

test('一瞬だけの変化では、線の色を変えない', () => {
  const s = new Steady('');
  assert.equal(s.put('ev', 1000), '');
  assert.equal(s.put('', 1200), '');
  assert.equal(s.put('ev', 1300), '');
  assert.equal(s.put('ev', 1700), 'ev');
});
