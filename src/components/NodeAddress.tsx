import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import NodeAccessPanel from "./NodeAccessPanel";
import type { DaemonConnection, RemoteInput } from "../types/node";

interface Props {
  /** The connection in effect, as last read; `null` before the first read. */
  connection: DaemonConnection | null;
  /** The backend applied a change: the connection now in effect. */
  onApplied: (applied: DaemonConnection) => void;
}

/**
 * The hint under an empty address when this computer's node runs as a
 * service (`DaemonConnection.reads`): the wallet starts no node then, so
 * "the one the wallet starts" would be untrue.
 */
const SERVICE_HINT =
  "This computer’s node, which runs as a service: the wallet reads it and starts no node of its own.";

/**
 * Which node the wallet reads: this computer's, or a node on another
 * computer. One editor, shown in Settings and before a wallet is open,
 * since a wallet cannot be made or opened against a node that refuses it
 * and Settings is reached only with one open.
 *
 * A node on another computer is named by three things: the bundle its
 * operator exported (which proves the node is that node), its address,
 * and, for an onion address, the SOCKS proxy Tor listens on. The bundle
 * is imported first, for the wallet's network; then the address is saved.
 * An empty address is this computer's node. A node on another computer
 * stays named until "Use this computer's node". The backend's refusal is
 * shown in its own words: with a wallet open, the node it uses does not
 * change until the wallet is closed.
 *
 * Below the editor, this account's key: the node's operator lets the
 * wallet in with the command shown there.
 */
export default function NodeAddress({ connection, onApplied }: Props) {
  // The fields are the person's once they edit them; until then they show
  // the node in effect, so a later read never writes over what they type.
  const [typedEndpoint, setTypedEndpoint] = useState<string | null>(null);
  const [typedSocks, setTypedSocks] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endpoint = typedEndpoint ?? connection?.remote?.endpoint ?? "";
  const socks = typedSocks ?? connection?.remote?.socks ?? "";
  const remoteNode = connection !== null && connection.remote !== null;

  async function run(work: () => Promise<DaemonConnection>) {
    setSaving(true);
    setError(null);
    try {
      onApplied(await work());
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function apply(remote: RemoteInput | null) {
    if (!connection) return;
    void run(async () => {
      const applied = await invoke<DaemonConnection>("set_daemon_connection", {
        network: connection.network,
        ...(remote === null ? {} : { remote }),
      });
      setTypedEndpoint(null);
      setTypedSocks(null);
      return applied;
    });
  }

  const save = () =>
    apply(
      endpoint.trim() === ""
        ? null
        : { endpoint: endpoint.trim(), socks: socks.trim() === "" ? null : socks.trim() },
    );
  const takeThisComputer = () => apply(null);

  async function importBundle() {
    if (!connection) return;
    let picked: string | string[] | null;
    try {
      picked = await openDialog({ multiple: false, directory: false });
    } catch (e) {
      setError(String(e));
      return;
    }
    if (typeof picked !== "string" || picked.length === 0) return;
    const path = picked;
    void run(() =>
      invoke<DaemonConnection>("import_node_bundle", {
        network: connection.network,
        path,
      }),
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <p className="text-xs text-purple-300">Node’s bundle</p>
        <p className="text-[11px] text-purple-400">
          {connection?.bundle_imported
            ? `Imported for ${connection.network}. Import again to replace it.`
            : "A node on another computer is read only once its operator’s bundle is imported."}
        </p>
        <button
          type="button"
          onClick={() => void importBundle()}
          disabled={saving || !connection}
          className="btn btn-secondary w-full text-xs"
        >
          Import the node’s bundle…
        </button>
      </div>
      <div className="space-y-2">
        <label className="text-xs text-purple-300" htmlFor="node-address">
          Node address
        </label>
        <input
          id="node-address"
          type="text"
          className="input font-mono text-sm"
          placeholder="Empty: this computer’s node"
          value={endpoint}
          onChange={(e) => setTypedEndpoint(e.target.value)}
        />
        <label className="text-xs text-purple-300" htmlFor="node-socks">
          SOCKS proxy (for an onion address)
        </label>
        <input
          id="node-socks"
          type="text"
          className="input font-mono text-sm"
          placeholder="127.0.0.1:9050"
          value={socks}
          onChange={(e) => setTypedSocks(e.target.value)}
        />
        <p className="text-[11px] text-purple-400">
          {remoteNode
            ? "A node on another computer: the wallet reads it over its own encrypted connection."
            : connection?.reads === "service"
              ? SERVICE_HINT
              : "This computer’s node, the one the wallet starts."}
        </p>
      </div>
      <button
        onClick={save}
        disabled={saving || !connection}
        className="btn btn-secondary w-full text-xs"
      >
        {saving ? "Connecting..." : "Save & Reconnect"}
      </button>
      {remoteNode && (
        <button
          onClick={takeThisComputer}
          disabled={saving}
          className="btn btn-ghost w-full text-xs"
        >
          Use this computer’s node
        </button>
      )}
      {error && (
        <p role="alert" className="text-xs text-amber-200">
          {error}
        </p>
      )}
      {(connection?.warnings ?? []).map((warning) => (
        <p
          key={warning}
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200"
          role="status"
        >
          {warning}
        </p>
      ))}
      {/* Keyed by network: a switch discards the previous network's key at
          once, so its command is never shown under the new network's name. */}
      {connection && <NodeAccessPanel key={connection.network} network={connection.network} />}
    </div>
  );
}
