import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, Loader2, ShieldAlert } from "lucide-react";
import type { NodeStatus } from "../types/node";

/** How often the wallet's own node is asked where it stands. */
const NODE_STATUS_POLL_MS = 2000;

/**
 * How long a plain start stays unsaid. A node says it is ready within a
 * few seconds; one still starting after this is said to be, with a force
 * stop, so a start that hangs is never a window with no way out.
 */
const STARTING_QUIET_MS = 10000;

/**
 * Where the wallet's own node stands, whenever that is something a person
 * must know or can act on. The words are the backend's; this component adds
 * only the acts.
 *
 * - `service`: this computer's node on the network runs as a service. The
 *   wallet starts no node beside it and reads the service over its own
 *   channel, with this account's key; Settings shows the command that
 *   enrolls the key. "Check again" is offered: it is a start, which checks
 *   the address again and starts the wallet's own node only if the service
 *   is no longer there.
 * - `found`: a node of this account already runs on the network. The wallet
 *   does not use it, and offers to stop it and start its own.
 * - `stopping`: a node is stopping; the wallet's own starts when it is gone.
 *   Force stop is offered throughout, for a node the wallet started, and is
 *   the only thing that kills one.
 * - `waiting`: the found node took its stop and something still holds the
 *   data directory. The directory is named, and the wait can be ended:
 *   "Stop waiting" kills nothing and leaves the node idle, with a retry.
 * - `idle` with words: a person ended such a wait. The words, and Retry.
 * - `failed`: the node did not start, or stopped. Its own words, and a start.
 * - `refused`: something that is not this account's node answers at the
 *   node's local address. A security failure, said whole. A start is
 *   offered: it checks the address once more, and starts nothing while the
 *   check still fails (Rick, 2026-12-10). Nothing checks again by itself.
 * - `unavailable`: this build carries no node.
 *
 * A latched refusal (`refused`, `service`) is said ahead of every state,
 * a start under way included: a person's Start may launch the node, or
 * wait out a held data directory, while the latch stands. That start keeps
 * its acts: "Stop waiting" while there is a wait to end, and Force stop
 * while the wallet's own node is held.
 *
 * - `starting`: said only where there is an act to offer. The start that
 *   follows a found node's stop can be ended ("Stop waiting", as while
 *   `stopping` and `waiting`), so it is said at once; any other start is
 *   said once it has run past `STARTING_QUIET_MS`, with Force stop.
 *
 * Nothing is shown while the node is running, during a start that is not
 * yet long, or idle with nothing to say.
 */
export default function NodeNotice() {
  const [status, setStatus] = useState<NodeStatus | null>(null);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // When the node was first seen starting, and whether that is long ago.
  const startingSince = useRef<number | null>(null);
  const [longStart, setLongStart] = useState(false);

  /** Monotonic generation: an answer is shown only if no read began after it. */
  const gen = useRef(0);

  const load = useCallback(() => {
    const mine = ++gen.current;
    return invoke<NodeStatus>("daemon_status")
      .then((now) => {
        if (mine !== gen.current) return;
        setStatus(now);
        if (now?.state === "starting") {
          startingSince.current ??= Date.now();
          setLongStart(Date.now() - startingSince.current >= STARTING_QUIET_MS);
        } else {
          startingSince.current = null;
          setLongStart(false);
        }
      })
      .catch(() => {
        // The command is the app's own; a failure here has nothing to say.
      });
  }, []);

  // The next read is asked for only once this one has answered. A read an
  // action asks for numbers out the poll's read in flight, so an older answer
  // never paints over a newer one.
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load();
      if (!closed) timer = setTimeout(poll, NODE_STATUS_POLL_MS);
    };
    void poll();
    return () => {
      closed = true;
      gen.current += 1;
      clearTimeout(timer);
    };
  }, [load]);

  // Each act names its command as a literal: the command-surface gate
  // reads the names from the source.
  async function act(run: () => Promise<unknown>) {
    setActing(true);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(String(e));
    } finally {
      setActing(false);
      void load();
    }
  }
  const replaceFound = () => act(() => invoke("replace_found_node"));
  const startNode = () => act(() => invoke("start_node"));
  const forceStop = () => act(() => invoke("force_stop_node"));
  const stopWaiting = () => act(() => invoke("stop_waiting_for_node"));

  if (!status) return null;
  const { state, message } = status;
  // A miner that could not follow the open wallet is said whatever the
  // node's state: its rewards may be going elsewhere.
  const payoutFault = status.payout_fault && (
    <div role="alert" className="flex items-center gap-3 bg-red-500/20 px-4 py-2 text-xs text-red-100">
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span className="flex-1">{status.payout_fault}</span>
    </div>
  );
  // A start is said when a person can act on it: a wait they can end, or
  // a start gone long.
  const startSaid = state === "starting" && (status.can_stop_waiting || longStart);
  if (
    (state === "starting" && !startSaid) ||
    state === "running" ||
    (state === "idle" && !message)
  ) {
    return payoutFault || null;
  }
  const busy = state === "stopping" || state === "waiting" || state === "starting";

  const security = state === "refused";
  const latched = security || state === "service";
  const Icon = security ? ShieldAlert : busy ? Loader2 : AlertTriangle;

  return (
    <>
      {payoutFault}
      <div
        role={security ? "alert" : "status"}
        className={`flex flex-wrap items-center gap-3 px-4 py-2 text-xs ${
          security ? "bg-red-500/25 text-red-100" : "bg-amber-500/15 text-amber-100"
        }`}
      >
        <Icon className={`h-4 w-4 shrink-0 ${busy ? "animate-spin" : ""}`} />
        <span className="flex-1">
          {state === "stopping"
            ? "Stopping the node…"
            : state === "starting"
              ? "Starting the wallet’s node…"
              : message}
          {error && <span className="ml-2 text-red-200">{error}</span>}
        </span>
        {state === "found" && (
          <button
            className="rounded bg-amber-500/30 px-3 py-1 font-semibold hover:bg-amber-500/40 disabled:opacity-50"
            disabled={acting}
            onClick={() => void replaceFound()}
          >
            Stop it and start the wallet’s own
          </button>
        )}
        {state === "service" && (
          <button
            className="rounded bg-amber-500/30 px-3 py-1 font-semibold hover:bg-amber-500/40 disabled:opacity-50"
            disabled={acting}
            onClick={() => void startNode()}
          >
            Check again
          </button>
        )}
        {(state === "failed" || state === "refused") && (
          <button
            className="rounded bg-amber-500/30 px-3 py-1 font-semibold hover:bg-amber-500/40 disabled:opacity-50"
            disabled={acting}
            onClick={() => void startNode()}
          >
            Start the node
          </button>
        )}
        {state === "idle" && (
          <button
            className="rounded bg-amber-500/30 px-3 py-1 font-semibold hover:bg-amber-500/40 disabled:opacity-50"
            disabled={acting}
            onClick={() => void startNode()}
          >
            Retry
          </button>
        )}
        {(busy || latched) && status.can_stop_waiting && (
          // Never disabled: the act it ends is the one that is running.
          <button
            className="rounded bg-amber-500/30 px-3 py-1 font-semibold hover:bg-amber-500/40"
            onClick={() => void stopWaiting()}
          >
            Stop waiting
          </button>
        )}
        {(state === "stopping" || state === "starting" || latched) && status.can_force_stop && (
          <button
            className="rounded bg-red-500/30 px-3 py-1 font-semibold text-red-100 hover:bg-red-500/40"
            onClick={() => void forceStop()}
          >
            Force stop
          </button>
        )}
      </div>
    </>
  );
}
