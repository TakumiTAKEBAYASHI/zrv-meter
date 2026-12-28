import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, mapStyle } from '../js/map-style.js';

test('地図の配色は、どれも同じ層と項目を持つ（色だけを塗り替えられる）', () => {
  const shape = (t) => mapStyle(null, '', t).layers.map((l) => [l.id, Object.keys(l.paint)]);
  for (const t of Object.keys(THEMES)) {
    assert.deepEqual(shape(t), shape('dark'));
    assert.deepEqual(Object.keys(THEMES[t]), Object.keys(THEMES.dark));
    assert.ok(!JSON.stringify(mapStyle(null, '', t)).includes('undefined'));
    for (const l of mapStyle(null, '', t).layers) for (const v of Object.values(l.paint)) assert.notEqual(v, undefined);
  }
});
