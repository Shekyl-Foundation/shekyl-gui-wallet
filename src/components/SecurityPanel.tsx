import { useDaemon } from "../context/useDaemon";
import { PROTECTION_LAYERS } from "../lib/protectionLayers";

export default function SecurityPanel() {
  const { security } = useDaemon();

  if (!security) {
    return (
      <div className="card text-center text-sm text-purple-300">
        Connect to daemon to view security status
      </div>
    );
  }

  const anonymity = security.anonymity_set_size;
  const values = [
    anonymity !== null && anonymity > 0
      ? `FCMP++ (${anonymity.toLocaleString()} outputs)`
      : "FCMP++",
    `${security.classical} + ${security.post_quantum.split(" ")[0]}`,
    "Bulletproofs+",
  ];
  const layers = PROTECTION_LAYERS.map((layer, index) => ({
    ...layer,
    index: index + 1,
    value: values[index],
  }));

  const pathsLabel = security.paths_precomputed
    ? "paths ready"
    : "paths warming up";

  return (
    <div className="card space-y-3">
      {layers.map(({ index, name, text, value }) => (
        <div key={index} className="text-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-purple-300">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-purple-700/60 text-[9px] font-bold text-purple-200">
                {index}
              </span>
              {name}
            </span>
            <span className="font-mono text-white">{value}</span>
          </div>
          <p className="mt-1 pl-6 text-[10px] leading-snug text-purple-400">{text}</p>
        </div>
      ))}
      {security.tree_depth !== null && security.tree_depth > 0 && (
        <p className="text-[10px] text-purple-400">
          Tree depth {security.tree_depth} — root{" "}
          <span className="font-mono">{security.tree_root_short}</span> —{" "}
          {pathsLabel}
        </p>
      )}
    </div>
  );
}
