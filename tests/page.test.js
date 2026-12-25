import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('起動時に最新か確認するファイルの一覧に、漏れがない', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../js/', import.meta.url))) assert.ok(html.includes(`'js/${f}'`), f);
});

test('走行記録のページも、使うファイルをすべて最新か確認する', () => {
  const html = readFileSync(new URL('../replay.html', import.meta.url), 'utf8');
  const seen = new Set();
  const follow = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    assert.ok(html.includes(`'js/${f}'`), f);
    for (const m of readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8').matchAll(/from '\.\/(.+?)'/g)) follow(m[1]);
  };
  follow('replay.js');
});
