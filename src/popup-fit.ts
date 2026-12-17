// Screen-space bounds: the map underneath the toolbar, inset so the popup
// doesn't touch the viewport edges.
export interface ScreenRect { left: number; top: number; right: number; bottom: number }

export function popupFitBounds(map: ScreenRect, viewport: { width: number; height: number }, toolbarBottom: number, margin = 12): ScreenRect {
  return {
    left: Math.max(0, map.left) + margin,
    top: Math.max(0, map.top, toolbarBottom) + margin,
    right: Math.min(viewport.width, map.right) - margin,
    bottom: Math.min(viewport.height, map.bottom) - margin,
  };
}

// panBy moves the camera, so the popup moves in the opposite direction.
export function popupPanOffset(card: ScreenRect, bounds: ScreenRect): [number, number] {
  return [
    card.left < bounds.left ? card.left - bounds.left : card.right > bounds.right ? card.right - bounds.right : 0,
    card.top < bounds.top ? card.top - bounds.top : card.bottom > bounds.bottom ? card.bottom - bounds.bottom : 0,
  ];
}
