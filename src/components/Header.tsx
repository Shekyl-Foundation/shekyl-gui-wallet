import { useDaemon } from "../context/useDaemon";
import NetworkBadge from "./NetworkBadge";
import SecurityBadge from "./SecurityBadge";
import { BLOCK_NUMBER_TIP } from "../lib/format";

export default function Header() {
  const { health, loading, status } = useDaemon();

  // The wallet's own network, known with or without a node. Until the
  // first status read there is none to name.
  const network = status?.network;
  const connected = !!health;
  // The node can be caught up while this wallet is still scanning. Both
  // have to be done before the header says so.
  const synced = (health?.synchronized ?? false) && status?.catching_up !== true;
  // With its clock behind, the node takes no new block and still calls
  // itself synchronized. The label says so; nothing else follows it.
  const clockBehind = health !== null && health.clock_behind !== null;
  const label = clockBehind ? "Clock behind" : synced ? "Synced" : "Syncing...";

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
        ) : connected ? (
          <>
            <span className="flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  synced && !clockBehind ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {label}
            </span>
            <span title={BLOCK_NUMBER_TIP}>Block {health.height.toLocaleString()}</span>
          </>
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
