import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Maximize2, X } from "lucide-react";
import { QUIET_ZONE_MODULES, SCAN_CODE_PX, wholePixelSize } from "../lib/scanCode";

/**
 * Error correction for a code read off a screen. A full address is 2,144
 * characters: at L it is a version-34 code, 153 modules a side, where M's
 * damage tolerance (for print) makes it version 39, 173 modules. A screen
 * does not smudge, so the smaller modules L allows read better.
 */
const SCREEN_LEVEL = "L";

/** The space the enlarged code leaves around itself, in CSS pixels. */
const ENLARGED_MARGIN_PX = 48;

const DARK = "#1a1025";
const LIGHT = "#ffffff";

/** What is shown when the value is longer than any QR code holds. */
export const TOO_LONG_FOR_A_CODE =
  "This is too long to show as a QR code. Copy it and send it as text instead.";

/**
 * One code, drawn with the screen settings above, as large as fits in
 * `room` at a whole number of pixels per module. The encoder alone knows
 * the code's cell count; it is read from the drawn code's `viewBox`
 * before the first paint, and the code is resized to it.
 */
function Code({ value, room }: { value: string; room: number }) {
  const drawn = useRef<SVGSVGElement>(null);
  const [cells, setCells] = useState<number | null>(null);
  useLayoutEffect(() => {
    const viewBox = drawn.current?.getAttribute("viewBox")?.split(" ");
    const counted = Number(viewBox?.[2]);
    setCells(Number.isInteger(counted) && counted > 0 ? counted : null);
  }, [value]);
  return (
    <QRCodeSVG
      ref={drawn}
      value={value}
      size={cells === null ? room : wholePixelSize(cells, room, window.devicePixelRatio || 1)}
      level={SCREEN_LEVEL}
      marginSize={QUIET_ZONE_MODULES}
      bgColor={LIGHT}
      fgColor={DARK}
      role="img"
      aria-label="QR code"
    />
  );
}

interface FitsState {
  /** What the encoder threw, if it did. */
  failure: unknown;
}

/**
 * The QR encoder throws when a value is longer than version 40 holds (a
 * payment link with a long label can be). Caught here, so the person reads
 * why there is no code instead of the window going blank.
 */
class FitsInACode extends Component<{ children: ReactNode }, FitsState> {
  state: FitsState = { failure: null };

  static getDerivedStateFromError(failure: unknown): FitsState {
    return { failure };
  }

  render() {
    const { failure } = this.state;
    // Only the encoder's "Data too long" is this boundary's to say; any
    // other fault goes on up, as if the boundary were not here.
    if (failure !== null && !(failure instanceof RangeError)) {
      throw failure instanceof Error ? failure : new Error("the QR code could not be drawn", { cause: failure });
    }
    if (failure !== null) {
      return (
        <p className="max-w-xs p-3 text-xs text-purple-200" role="status">
          {TOO_LONG_FOR_A_CODE}
        </p>
      );
    }
    return this.props.children;
  }
}

/** The enlarged code, over the whole window until closed. */
function Enlarged({ value, onClose }: { value: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const [room, setRoom] = useState(() => enlargedRoom());

  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onResize = () => setRoom(enlargedRoom());
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85"
      role="dialog"
      aria-modal="true"
      aria-label="QR code, enlarged to scan"
      onClick={onClose}
    >
      <button
        ref={close}
        type="button"
        className="btn-ghost absolute right-4 top-4 rounded-md p-2 text-white"
        aria-label="Close the enlarged QR code"
        onClick={onClose}
      >
        <X className="h-5 w-5" />
      </button>
      <div className="bg-white" onClick={(e) => e.stopPropagation()}>
        <Code value={value} room={room} />
      </div>
    </div>
  );
}

/** The room the enlarged code has: the window's shorter side, less a margin. */
function enlargedRoom(): number {
  return Math.max(SCAN_CODE_PX, Math.min(window.innerWidth, window.innerHeight) - 2 * ENLARGED_MARGIN_PX);
}

/** The code on the page, and the way to enlarge it. */
function Scannable({ value }: { value: string }) {
  const [enlarged, setEnlarged] = useState(false);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="bg-white">
        <Code value={value} room={SCAN_CODE_PX} />
      </div>
      <button type="button" className="btn btn-ghost text-xs" onClick={() => setEnlarged(true)}>
        <Maximize2 className="h-3.5 w-3.5" />
        Enlarge to scan
      </button>
      {enlarged && <Enlarged value={value} onClose={() => setEnlarged(false)} />}
    </div>
  );
}

/**
 * A value as a QR code a phone can read off the screen, with a way to show
 * it larger. A value too long for any code says so in place of the code;
 * a new value is tried afresh.
 */
export default function ScanCode({ value }: { value: string }) {
  return (
    <FitsInACode key={value}>
      <Scannable value={value} />
    </FitsInACode>
  );
}
