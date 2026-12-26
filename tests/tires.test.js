import test from 'node:test';
import assert from 'node:assert/strict';
import { WHEELS, tireAlert } from '../js/tires.js';
import { demoTires } from '../js/demo.js';

const limit = { min: 190, max: 280, maxTemp: 65 };

test('空気圧と温度の警告: 範囲の端は正常、外れたら警告', () => {
  assert.deepEqual(tireAlert({ kPa: 190, temp: 65 }, limit), { pressure: false, temp: false });
  assert.deepEqual(tireAlert({ kPa: 280, temp: 20 }, limit), { pressure: false, temp: false });
  assert.deepEqual(tireAlert({ kPa: 187.5, temp: 66 }, limit), { pressure: true, temp: true });
  assert.equal(tireAlert({ kPa: 282.5, temp: 20 }, limit).pressure, true);
  assert.equal(tireAlert({ kPa: 0, temp: 20 }, limit).pressure, true);
});

test('受信していないタイヤは警告しない', () => {
  assert.deepEqual(tireAlert(null, limit), { pressure: false, temp: false });
});

test('デモの空気圧: 4輪そろい、右後だけが一時的に下がる', () => {
  const alerts = (s) => WHEELS.filter(([id]) => tireAlert(demoTires(s * 1000)[id], limit).pressure).map(([id]) => id);
  assert.deepEqual(alerts(20), []);
  assert.deepEqual(alerts(30), ['rr']);
});
