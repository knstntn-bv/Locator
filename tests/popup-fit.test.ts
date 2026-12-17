import { test } from 'node:test';
import assert from 'node:assert/strict';
import { popupFitBounds, popupPanOffset } from '../src/popup-fit.ts';

test('popup bounds exclude the toolbar and preserve the screen edge margins', () => {
  assert.deepEqual(popupFitBounds(
    { left: 0, top: 0, right: 390, bottom: 844 },
    { width: 390, height: 844 }, 64,
  ), { left: 12, top: 76, right: 378, bottom: 832 });
});

test('bounds use the visible portion of the map', () => {
  assert.deepEqual(popupFitBounds(
    { left: -20, top: 20, right: 500, bottom: 900 },
    { width: 390, height: 844 }, 82,
  ), { left: 12, top: 94, right: 378, bottom: 832 });
});

const bounds = { left: 12, top: 76, right: 378, bottom: 832 };

test('a preview overlapping the toolbar and left edge pans down and right', () => {
  assert.deepEqual(popupPanOffset({ left: 2, top: 45, right: 262, bottom: 210 }, bounds), [-10, -31]);
});

test('a preview overflowing the bottom and right edges pans up and left', () => {
  assert.deepEqual(popupPanOffset({ left: 130, top: 710, right: 390, bottom: 850 }, bounds), [12, 18]);
});

test('a fully visible preview does not move the map', () => {
  assert.deepEqual(popupPanOffset({ left: 30, top: 100, right: 290, bottom: 250 }, bounds), [0, 0]);
});
