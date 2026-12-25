import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('起動時に最新か確認するファイルの一覧に、漏れがない', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../js/', import.meta.url))) assert.ok(html.includes(`'js/${f}'`), f);
});
