import { useState } from "react";
import { abbreviatedAddress } from "../lib/addressDisplay";
import { useCopyFeedback } from "../lib/useCopyFeedback";

/**
 * An address a person can use without the whole string sitting on the page.
 * Pointing at it shows the whole address. Right-click copies that whole
 * address, not the short reading.
 */
export default function AddressText({
  address,
  className = "",
}: {
  address: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { state, held, copy } = useCopyFeedback();
  // A failed copy leaves the whole address on screen so it can be selected,
  // including after the button's "failed" state has cleared.
  const expanded = open || held;
  const shown = expanded ? address : abbreviatedAddress(address);

  return (
    <span className="inline-block max-w-full align-top">
      <code
        data-testid="address-text"
        title="Point to see the whole address. Right-click to copy it."
        tabIndex={0}
        className={`font-mono ${
          expanded ? "block max-h-40 overflow-auto break-all text-left" : "whitespace-nowrap"
        } ${className}`}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onContextMenu={(event) => {
          event.preventDefault();
          copy(address);
        }}
      >
        {shown}
      </code>
      {state === "copied" && (
        <span className="mt-1 block text-[10px] text-emerald-300" role="status">
          Copied
        </span>
      )}
      {held && (
        <span className="mt-1 block text-[10px] text-red-300" role="alert">
          Copy failed. Select the address and copy it by hand.
        </span>
      )}
    </span>
  );
}
