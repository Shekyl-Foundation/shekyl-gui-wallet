import { WifiOff } from "lucide-react";
import { useDaemon } from "../context/useDaemon";
import NodeRefusal from "./NodeRefusal";

// Sticky banner shown after the wallet has connected at least once and then
// lost the daemon. Until the first connect, users see the full
// `DaemonConnectingScreen` instead. A node that is away is asked again at
// the next read, and is said as reconnecting. A node that refuses this
// wallet is never asked again on its own: it is said in its words, with
// what its operator or the person does, and "Connect again".
export default function DaemonOfflineBanner() {
  const { connected, hasEverConnected, status } = useDaemon();

  if (!hasEverConnected || connected) return null;

  const refusal = status?.refusal ?? null;
  if (refusal !== null) {
    return (
      <div className="flex items-start justify-center gap-2 bg-red-500/20 px-4 py-1.5 text-xs font-semibold text-red-200">
        <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <NodeRefusal refusal={refusal} />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center gap-2 bg-red-500/20 px-4 py-1.5 text-xs font-semibold text-red-200">
      <WifiOff className="h-3.5 w-3.5" />
      <span>
        Daemon unreachable — reconnecting
        {status?.remote_endpoint && (
          <span className="ml-1 font-mono text-red-100/80">
            ({status.remote_endpoint})
          </span>
        )}
      </span>
    </div>
  );
}
