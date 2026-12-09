import { useState, type ReactNode } from "react";

/**
 * What "3-layer protection" is. Membership proof, spend authorization,
 * and amount privacy, in the words the Security panel uses.
 */
export const PROTECTION_LAYERS = [
  {
    name: "Membership proof",
    text: "The spend is hidden among every output on the chain.",
  },
  {
    name: "Spend authorization",
    text: "Two signatures have to be valid: one today's computers cannot forge, and one a quantum computer cannot forge.",
  },
  {
    name: "Amount privacy",
    text: "The amount is hidden.",
  },
] as const;

/** The three layers, shown while the pointer is on `children`. */
export default function ThreeLayerNote({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className={`relative ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && (
        <span
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-2 w-72 rounded-lg border border-purple-600/60 bg-purple-950 p-3 text-left shadow-lg"
        >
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
      )}
    </span>
  );
}
