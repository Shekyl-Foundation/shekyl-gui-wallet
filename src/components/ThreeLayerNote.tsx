import { useEffect, useId, useState, type ReactNode } from "react";
import { PROTECTION_LAYERS } from "../lib/protectionLayers";

/**
 * The three layers, shown while the pointer or focus is on the trigger.
 *
 * `children` renders the trigger and gives it `aria-describedby={noteId}`,
 * so a focused trigger is described by the note. The note is always in the
 * page, hidden while closed, so the description is there before it opens.
 * While it is open, Escape hides it wherever focus is (it may have opened
 * under the pointer with focus elsewhere), and focus does not move.
 */
export default function ThreeLayerNote({
  children,
  className = "",
}: {
  children: (noteId: string) => ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const noteId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <span
      className={`relative ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children(noteId)}
      {/* The space between the trigger and the card is the note's own
          padding, not a margin: the pointer crossing it stays inside the
          wrapper, so the note stays open while the pointer moves onto it. */}
      <span
        id={noteId}
        role="tooltip"
        hidden={!open}
        className="absolute left-0 top-full z-30 w-72 pt-2 text-left"
      >
        <span className="block rounded-lg border border-purple-600/60 bg-purple-950 p-3 shadow-lg">
          <span className="block text-[10px] font-semibold text-purple-100">
            Three protections on every spend
          </span>
          <ol className="mt-2 space-y-1.5">
            {PROTECTION_LAYERS.map((layer, index) => (
              <li key={layer.name} className="text-[10px] leading-snug text-purple-200">
                <span className="font-semibold text-purple-100">
                  {index + 1}. {layer.name}.
                </span>{" "}
                {layer.text}
              </li>
            ))}
          </ol>
        </span>
      </span>
    </span>
  );
}
