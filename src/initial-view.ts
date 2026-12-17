const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137;
const TILE_SIZE = 512; // MapLibre's Web Mercator world size at zoom 0.
const MAX_MERCATOR_LATITUDE = 85.051129;
const INITIAL_RADIUS_M = 5000;

// Fit a roughly 10 km diameter into the shorter side of the viewport, while
// centering exactly on the reported coordinates (within Mercator's limits).
export function initialLocationView(
  longitude: number, latitude: number, width: number, height: number,
): { center: [number, number]; zoom: number } {
  const lat = Math.max(-MAX_MERCATOR_LATITUDE, Math.min(MAX_MERCATOR_LATITUDE, latitude));
  const metersPerPixelAtZoomZero = EARTH_CIRCUMFERENCE_M * Math.cos(lat * Math.PI / 180) / TILE_SIZE;
  const zoom = Math.log2(Math.max(1, Math.min(width, height)) * metersPerPixelAtZoomZero / (2 * INITIAL_RADIUS_M));
  return { center: [longitude, lat], zoom };
}
