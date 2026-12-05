export const DEFAULT_ZOOM_PERCENT = 100;
export const DISPLAY_ZOOM_OPTIONS = [70, 80, 90, DEFAULT_ZOOM_PERCENT, 110, 125, 150];

export function normalizeZoomPercent(value: number): number {
  return DISPLAY_ZOOM_OPTIONS.includes(value) ? value : DEFAULT_ZOOM_PERCENT;
}
