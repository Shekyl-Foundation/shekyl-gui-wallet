import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import ScanCode, { TOO_LONG_FOR_A_CODE } from "../ScanCode";
import { SCAN_CODE_PX, wholePixelSize } from "../../lib/scanCode";

/** A full address's length: classical segment, then both ML-KEM segments. */
const FULL_ADDRESS_CHARS = 2144;
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
/** A lowercase string as long as a full address: the same byte-mode code. */
const ADDRESS = ("tshekyl1" + Array.from({ length: FULL_ADDRESS_CHARS }, (_, i) => BECH32[(i * 7) % 32]).join("")).slice(
  0,
  FULL_ADDRESS_CHARS,
);

/** The code's SVG (lucide's icons are 24-unit SVGs). */
function codes(container: HTMLElement): SVGSVGElement[] {
  return Array.from(container.querySelectorAll("svg")).filter((s) => s.getAttribute("viewBox") !== "0 0 24 24");
}

describe("ScanCode", () => {
  /**
   * **A full address is a code a phone can read off the screen.** At
   * error correction L it is version 34, 153 modules, plus the 4-module
   * quiet zone drawn inside the code: 161 cells. It is drawn at two whole
   * CSS pixels a module. Red edits: level M (173 modules), or the quiet
   * zone left out (153 cells).
   */
  it("draws a full address at L with its quiet zone, two whole pixels a module", () => {
    const { container } = render(<ScanCode value={ADDRESS} />);
    const [code] = codes(container);
    expect(code.getAttribute("viewBox")).toBe("0 0 161 161");
    expect(Number(code.getAttribute("width"))).toBe(2 * 161);
  });

  /**
   * **Every code is drawn at a whole number of pixels per module, as large
   * as its room allows, counted in the display's own pixels.** A fraction
   * draws uneven modules, and a rescaled screenshot of them does not read.
   * Red edits: return `room`; ignore `dpr`.
   */
  it.each([
    [161, SCAN_CODE_PX, 1, 322],
    [185, SCAN_CODE_PX, 1, 370],
    [29, SCAN_CODE_PX, 1, 348],
    [161, 700, 1, 644],
    [161, SCAN_CODE_PX, 2, 322],
    [161, SCAN_CODE_PX, 1.25, 257.6],
    [161, SCAN_CODE_PX, 1.5, 322],
  ])("%i cells in %i CSS pixels at %f display pixels each are drawn at %f", (cells, room, dpr, size) => {
    expect(wholePixelSize(cells, room, dpr)).toBeCloseTo(size, 9);
    const displayPixels = Math.round(size * dpr);
    expect(displayPixels % cells).toBe(0);
    expect(size).toBeLessThanOrEqual(room);
  });

  /**
   * **"Enlarge to scan" shows the code as large as the window allows, and
   * Escape or Close puts it away.** Red edit: draw the enlarged code at
   * the page's size.
   */
  it("enlarges the code over the window, and closes", async () => {
    const u = userEvent.setup();
    const { container } = render(<ScanCode value={ADDRESS} />);
    await u.click(screen.getByRole("button", { name: /enlarge to scan/i }));
    const dialog = screen.getByRole("dialog", { name: /enlarged to scan/i });
    const [big] = codes(dialog);
    const width = Number(big.getAttribute("width"));
    expect(width).toBeGreaterThan(SCAN_CODE_PX);
    expect(width % 161).toBe(0);
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await u.click(screen.getByRole("button", { name: /enlarge to scan/i }));
    await u.click(screen.getByRole("button", { name: /close the enlarged/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(codes(container)).toHaveLength(1);
  });

  /**
   * **A value longer than any QR code holds says so in place of the code;
   * the window does not go blank.** The encoder throws past version 40.
   * Red edit: drop the `FitsInACode` boundary.
   */
  it("says a value is too long for a code instead of throwing", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(<ScanCode value={"a".repeat(3000)} />);
    expect(screen.getByRole("status")).toHaveTextContent(TOO_LONG_FOR_A_CODE);
    expect(codes(container)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /enlarge/i })).toBeNull();
    quiet.mockRestore();
  });
});
