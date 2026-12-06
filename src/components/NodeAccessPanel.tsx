import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyRound } from "lucide-react";
import OperatorCommand from "./OperatorCommand";
import { useDaemon } from "../context/useDaemon";
import type { NodeAccess } from "../types/node";

interface Props {
  /** The wallet's network: the key is this account's for it. */
  network: string;
}

/**
 * This account's key for the network, as a node's operator lets it in: its
 * fingerprint, and the command the operator runs on the node's computer.
 * A node on another computer, and this computer's node when it runs as a
 * service, read the wallet only once that command has run. Every Shekyl
 * program of this account presents the same key.
 *
 * The wallet asks a node that refused it nothing more on its own:
 * "Connect again" is how an enrollment, or a grant the operator added, is
 * taken up, by every read of the wallet, its open engine's included.
 */
export default function NodeAccessPanel({ network }: Props) {
  const [access, setAccess] = useState<NodeAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnected, setReconnected] = useState(false);
  const { refresh } = useDaemon();

  useEffect(() => {
    let current = true;
    invoke<NodeAccess>("node_access", { network })
      .then((read) => {
        if (!current) return;
        setAccess(read);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!current) return;
        setAccess(null);
        setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [network]);

  // Connecting again reads the key again too: a key that could not be read
  // before (its file briefly unreadable) is shown once it reads, with its
  // command, without leaving the page. The wallet's status is read again
  // as well, so a refusal the reconnect answered does not stay on the
  // banner until the next poll.
  async function reconnect() {
    setReconnecting(true);
    setReconnected(false);
    setError(null);
    try {
      await invoke("reconnect_node");
      setReconnected(true);
      refresh();
      setAccess(await invoke<NodeAccess>("node_access", { network }));
    } catch (e) {
      setError(String(e));
    } finally {
      setReconnecting(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-purple-700/50 p-3">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-gold-400" />
        <p className="text-xs font-semibold text-purple-200">This wallet’s key on {network}</p>
      </div>
      {access && (
        <>
          <p className="break-all font-mono text-[11px] text-purple-100" title="Fingerprint">
            {access.fingerprint}
          </p>
          <p className="text-[11px] text-purple-400">
            A node on another computer, or this computer’s node run as a service, lets this
            wallet in once its operator runs this on the node’s computer:
          </p>
          <OperatorCommand command={access.command} />
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-amber-200">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void reconnect()}
        disabled={reconnecting}
        className="btn btn-ghost w-full text-xs"
      >
        {reconnecting ? "Connecting..." : "Connect again"}
      </button>
      {reconnected && (
        <p role="status" className="text-[11px] text-purple-400">
          The wallet asks the node again on its next read.
        </p>
      )}
    </div>
  );
}
