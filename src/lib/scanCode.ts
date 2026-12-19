/** Sizing a QR code to be read off a screen (`components/ScanCode`). */

/**
 * The quiet zone the QR specification asks for, in modules. It is drawn
 * inside the code, so a cropped screenshot keeps it.
 */
export const QUIET_ZONE_MODULES = 4;

/** Modules a side of the largest QR code, version 40 (QR specification). */
const LARGEST_CODE_MODULES = 177;

/** Pixels per module the page gives the largest code: four on a 2x display. */
const MIN_PX_PER_MODULE = 2;

/**
 * The most room the code takes on the page, in CSS pixels: the largest
 * code, quiet zone included, at `MIN_PX_PER_MODULE`, so every code that
 * fits gets at least that. "Enlarge" shows it as large as the window
 * allows.
 */
export const SCAN_CODE_PX = (LARGEST_CODE_MODULES + 2 * QUIET_ZONE_MODULES) * MIN_PX_PER_MODULE;

/**
 * The size in CSS pixels, within `room`, that gives each of `cells` a
 * whole number of the display's own pixels (`dpr` of them per CSS pixel).
 * A fraction draws modules of uneven width (2.3 pixels is some of 2 and
 * some of 3), and a screenshot that is then rescaled does not read; on a
 * display scaled to 125%, whole CSS pixels are fractions of its own.
 */
export function wholePixelSize(cells: number, room: number, dpr = 1): number {
  return (cells * Math.max(1, Math.floor((room * dpr) / cells))) / dpr;
}
