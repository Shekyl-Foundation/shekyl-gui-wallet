import { useDaemon } from "../context/useDaemon";
import { AlertTriangle, FlaskConical } from "lucide-react";

export default function TestnetBanner() {
  // The wallet's own network, so the banner stays up while the node is away.
  const network = useDaemon().status?.network;

  if (!network || network === "mainnet") return null;

  const isTestnet = network === "testnet";

  return (
    <div
      className={`flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-semibold ${
        isTestnet
          ? "bg-amber-500/20 text-amber-300"
          : "bg-blue-500/20 text-blue-300"
      }`}
    >
      {isTestnet ? (
        <>
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>TestNet Active</span>
        </>
      ) : (
        <>
          <FlaskConical className="h-3.5 w-3.5" />
          <span>StageNet — For integration testing</span>
        </>
      )}
    </div>
  );
}
