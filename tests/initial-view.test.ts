import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialLocationView } from '../src/initial-view.ts';

function visibleRadiusM(latitude: number, shorterSide: number, zoom: number): number {
  return shorterSide / 2 * 40075016.68557849 * Math.cos(latitude * Math.PI / 180) / (512 * 2 ** zoom);
}

test('centers at the reported position and fits a 5 km radius on phone and desktop', () => {
  for (const [width, height] of [[390, 844], [844, 390], [1920, 1080]]) {
    const view = initialLocationView(37.6173, 55.7558, width, height);
    assert.deepEqual(view.center, [37.6173, 55.7558]);
    assert.ok(Math.abs(visibleRadiusM(view.center[1], Math.min(width, height), view.zoom) - 5000) < 1);
  }
});

test('accounts for latitude when choosing zoom', () => {
  const equator = initialLocationView(0, 0, 390, 844);
  const north = initialLocationView(0, 60, 390, 844);
  assert.deepEqual(equator.center, [0, 0]);
  assert.ok(Math.abs(equator.zoom - north.zoom - 1) < 1e-10);
});

test('returns a finite view at the poles and when the viewport has no measured size', () => {
  for (const latitude of [-90, 90]) {
    const view = initialLocationView(0, latitude, 0, 0);
    assert.ok(Math.abs(view.center[1]) <= 85.051129);
    assert.ok(Number.isFinite(view.zoom));
  }
});
