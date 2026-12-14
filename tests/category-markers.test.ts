import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryAppearance, categoryPinSvg } from '../src/category-markers.ts';
test('category lookup tolerates case and spaces, and missing category uses the default', () => {
  assert.deepEqual(categoryAppearance(' КОНЦЕРТ '), categoryAppearance('Концерт'));
  assert.deepEqual(categoryAppearance(null), categoryAppearance('Событие'));
});
test('custom category names produce stable safe markup, including prototype property names', () => {
  for (const name of ['Новая категория', 'constructor', '__proto__', '<script>alert(1)</script>']) {
    const appearance = categoryAppearance(name);
    assert.match(appearance.color, /^hsl\(\d+ 52% 43%\)$/);
    assert.equal(categoryAppearance(name).color, appearance.color);
    const svg = categoryPinSvg(name);
    assert.equal(svg.includes('<script>'), false);
    assert.equal(svg.includes('undefined'), false);
    assert.ok(svg.includes('viewBox="0 0 44 56"'));
  }
});
