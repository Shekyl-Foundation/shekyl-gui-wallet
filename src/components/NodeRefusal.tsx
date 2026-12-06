import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useDaemon } from "../context/useDaemon";

interface Props {
  /** Why the node refuses this wallet, in the backend's words, with what
   * its operator or the person does (`WalletStatus.refusal`). */
  words: string;
  className?: string;
}

/**
 * A node that refuses this wallet at every read: its words, and "Connect
 * again", which asks it anew once its operator, or the person, has acted.
 * The wallet never asks such a node again on its own, so this is never said
 * as a wait or a reconnection.
 */
export default function NodeRefusal({ words, className = "" }: Props) {
  const { refresh } = useDaemon();
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function connectAgain() {
    setConnecting(true);
    setFailed(null);
    try {
      await invoke("reconnect_node");
      refresh();
    } catch (e) {
      setFailed(String(e));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <p role="alert" className="break-words">
        {words}
      </p>
      {failed && <p className="text-amber-200">{failed}</p>}
      <button
        type="button"
        onClick={() => void connectAgain()}
        disabled={connecting}
        className="btn btn-secondary"
      >
        {connecting ? "Connecting..." : "Connect again"}
      </button>
    </div>
  );
}
