/** A proof panel's one outcome. Ready and fault cannot both be showing. */
export type ProofNotice = { kind: "ready" | "fault"; text: string };

export function ProofNoticeLine({ notice }: { notice: ProofNotice | null }) {
  if (!notice) return null;
  const tone = notice.kind === "ready" ? "text-emerald-200" : "text-red-300";
  // A saved proof's notice names its file, which may be one long word.
  return <p className={`break-words text-xs ${tone}`}>{notice.text}</p>;
}

/** Where a proof goes and comes from, under each panel's buttons. */
export function ProofFileHint() {
  return (
    <p className="text-xs text-purple-400">
      A proof is saved to a new file that only your account on this computer can
      read. To check one, choose its file.
    </p>
  );
}
