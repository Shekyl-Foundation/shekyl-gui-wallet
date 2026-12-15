import { useNavigate } from "react-router";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { useDaemon } from "../context/useDaemon";
import ThreeLayerNote from "./ThreeLayerNote";

function compactOutputs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export default function SecurityBadge() {
  const { security, pqc } = useDaemon();
  const navigate = useNavigate();

  const connected = security !== null || pqc !== null;
  if (!connected) return null;

  // `null` when the node could not say: not an empty tree.
  const anonymity = security?.anonymity_set_size ?? null;
  const hasTree = anonymity !== null && anonymity > 0;

  const badge = (describedBy?: string) => (
    <button
      onClick={() => void navigate("/settings")}
      aria-describedby={describedBy}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-colors hover:brightness-125 ${
        hasTree
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-amber-500/30 bg-amber-500/10 text-amber-300"
      }`}
      title={
        hasTree
          ? undefined
          : pqc
            ? "Post-quantum signatures are on. The chain's output set is not in yet."
            : "Connecting to daemon..."
      }
    >
      {hasTree ? (
        <ShieldCheck className="h-3 w-3" />
      ) : (
        <ShieldAlert className="h-3 w-3" />
      )}
      {hasTree
        ? `3-layer — ${compactOutputs(anonymity)} outputs`
        : pqc
          ? `${pqc.classical} + ${pqc.post_quantum.split(" ")[0]}`
          : "Connecting..."}
    </button>
  );

  // The count is the badge. The three layers are the note under the pointer.
  return hasTree ? <ThreeLayerNote className="inline-flex">{badge}</ThreeLayerNote> : badge();
}
