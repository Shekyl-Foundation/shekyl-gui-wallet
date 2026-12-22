import { useDaemon } from "../context/useDaemon";
import NetworkBadge from "./NetworkBadge";
import SecurityBadge from "./SecurityBadge";
import { syncLabel } from "../lib/clock";
import { BLOCK_NUMBER_TIP } from "../lib/format";
import type { ChainHealth } from "../types/daemon";

export default function Header() {
  const { health, loading, status } = useDaemon();

  // The wallet's own network, known with or without a node. Until the
  // first status read there is none to name.
  const network = status?.network;
  // The node can be caught up while this wallet is still scanning. Both
  // have to be done before the header says so.
  const synced = (health?.synchronized ?? false) && status?.catching_up !== true;

  return (
    <header className="flex items-center justify-between border-b border-purple-700/50 bg-purple-900/60 px-6 py-3">
      <div className="flex items-center gap-3">
        {network && <NetworkBadge network={network} />}
        <SecurityBadge />
      </div>

      <div className="flex items-center gap-4 text-xs text-purple-300">
        {loading ? (
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 animate-pulse rounded-full bg-purple-400" />
            Connecting...
          </span>
        ) : health ? (
          <ChainMark health={health} synced={synced} />
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-red-400" />
            Daemon unavailable
          </span>
        )}
      </div>
    </header>
  );
}

/** The chain word and the block number. Only a behind clock replaces "Synced". */
function ChainMark({ health, synced }: { health: ChainHealth; synced: boolean }) {
  const label = syncLabel(synced, health.clock);
  return (
    <>
      <span className="flex items-center gap-1.5">
        <span
          className={`h-2 w-2 rounded-full ${label === "Synced" ? "bg-emerald-400" : "bg-amber-400"}`}
        />
        {label}
      </span>
      <span title={BLOCK_NUMBER_TIP}>Block {health.height.toLocaleString()}</span>
    </>
  );
}
