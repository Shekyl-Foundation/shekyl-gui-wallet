/**
 * Where the wallet's own node stands (`daemon_status`, the app's command;
 * `src-tauri/src/daemon_manager.rs`).
 */
export type NodeState =
  | "idle"
  | "starting"
  | "running"
  | "stopping"
  | "waiting"
  | "found"
  | "service"
  | "refused"
  | "failed"
  | "unavailable";

/**
 * A node on another computer, as the person named it: its address, and
 * the SOCKS proxy that reaches it (an onion address needs one).
 */
export interface RemoteInput {
  endpoint: string;
  socks: string | null;
}

/**
 * The node the wallet is pointed at (`daemon_connection_disclosures`,
 * `set_daemon_connection`, `import_node_bundle`). `warnings` is empty for
 * this computer's node and never contains an assurance: the only thing the
 * wallet can establish about another computer's node is what reading it
 * discloses, never that it is safe.
 */
export interface DaemonConnection {
  /** The node on another computer; `null` is this computer's node. */
  remote: RemoteInput | null;
  warnings: string[];
  /** The network the wallet is on. */
  network: string;
  /** Whether the node's bundle is imported for this network. */
  bundle_imported: boolean;
  /** Which node the wallet reads, resolved as its reads resolve it: the one
   * it starts, a node on another computer, or this computer's node run as
   * a service. Only the wallet's own node has fixes in force here. */
  reads: NodeReads;
}

/** Which node the wallet reads (`DaemonConnection.reads`). */
export type NodeReads = "own" | "remote" | "service";

/**
 * This account's key, as a node's operator enrolls it (`node_access`):
 * its fingerprint, and the command the operator runs on the node's
 * computer.
 */
export interface NodeAccess {
  fingerprint: string;
  command: string;
}

export interface NodeStatus {
  state: NodeState;
  /** The state in words, where there is something to say. */
  message: string | null;
  /** The network the node runs, or is to run. */
  network: string;
  /** Whether a force stop has a node to act on: one this wallet started. */
  can_force_stop: boolean;
  /**
   * Whether the wallet is waiting on a node it did not start, a wait a
   * person can end. Ending it kills nothing.
   */
  can_stop_waiting: boolean;
  /**
   * The miner could not be moved to the open wallet's address: it was
   * stopped, or may still pay the wallet open before. Shown in any state.
   */
  payout_fault: string | null;
}
