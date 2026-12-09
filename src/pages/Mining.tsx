import { useEffect, useRef, useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Pickaxe,
  Play,
  Square,
  Cpu,
  Gauge,
  ShieldCheck,
  Info,
} from "lucide-react";
import { useDaemon } from "../context/useDaemon";
import AddressText from "../components/AddressText";
import { coinbaseLockText, formatSkl, formatHashRate } from "../lib/format";
import { useChainConstants } from "../hooks/useChainConstants";
import EmissionGauge from "../components/EmissionGauge";
import OperatorCommand from "../components/OperatorCommand";
import type { MiningRead, MiningStatus, MissingGrant } from "../types/daemon";

/** Whose address the miner pays, under the address itself. */
const PAYOUT_WORDS: Record<MiningStatus["payout"], string> = {
  "open-wallet": "The open wallet’s address.",
  "another-wallet":
    "Not the open wallet’s address: starting mining moves the node to the open wallet.",
  "set-by-the-node": "The address this node’s operator set. The wallet does not change it.",
  nothing: "No address is set. Use this wallet’s, and the node restarts so it can prepare a block.",
  "none-on-the-node":
    "This node’s operator sets its mining address. The wallet does not set one on it.",
};

export default function Mining() {
  const { health, refresh } = useDaemon();
  const constants = useChainConstants();
  const lockWindow = coinbaseLockText(constants);
  const [status, setStatus] = useState<MiningStatus | null>(null);
  const [threads, setThreads] = useState(2);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Why the node's miner could not be read: the node's own sentence, such
  // as a node that does not let this wallet see or change mining.
  const [statusError, setStatusError] = useState<string | null>(null);
  // The grant the node did not give this wallet. While it is missing the
  // page asks the node nothing: it would only refuse again. The person
  // connects again once the node's operator has run the command.
  const [missing, setMissing] = useState<MissingGrant | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  const maxThreads =
    typeof navigator !== "undefined" && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 8;

  // Each read takes the next number, and only the newest read's answer is
  // applied. A read overtaken by a newer one changes nothing: clearing the
  // poll does not cancel a read already sent, and its late answer would
  // otherwise undo a newer one, such as a grant found missing. "Connect
  // again" is offered only once the newest read has found the grant
  // missing, so no read is out when it is pressed; leaving the page ends
  // the poll through the poll's own flag, and an answer after that sets
  // nothing.
  const lastRead = useRef(0);
  // The latest read sent, the poll's or an action's. It resolves, once
  // that read has answered or failed, to whether the poll goes on: the
  // poll decides from the answer itself, never from state read at a
  // render, which lags the answer.
  const lastAnswer = useRef<Promise<boolean>>(Promise.resolve(true));

  // A chain, not awaits: state is set only after the read answers. The
  // actions await it so their own state follows the fresh status. The
  // poll goes on after a status and after a failure, and stops once the
  // grant is found missing. A read overtaken by a newer one defers to it.
  const fetchStatus = useCallback((): Promise<boolean> => {
    const read = ++lastRead.current;
    const newest = () => read === lastRead.current;
    // Only a newer read overtakes one, and it is the latest answer by then.
    const overtaken = (): Promise<boolean> => lastAnswer.current;
    const answered: Promise<boolean> = invoke<MiningRead>("get_mining_status")
      .then((answer) => {
        if (!newest()) return overtaken();
        setStatusError(null);
        if (answer.kind === "grant-missing") {
          setStatus(null);
          setMissing({ grant: answer.grant, command: answer.command });
          return false;
        }
        setStatus(answer);
        setMissing(null);
        return true;
      })
      .catch((e: unknown) => {
        if (!newest()) return overtaken();
        // A read that failed says nothing about the grant: the failure
        // replaces a grant shown before, and the page polls as it does
        // for any failed read, so it finds the grant again if it is
        // still missing.
        setStatus(null);
        setMissing(null);
        setStatusError(String(e));
        return true;
      });
    lastAnswer.current = answered;
    return answered;
  }, []);

  // The first read, sent before the poll starts so the poll waits for it.
  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Polled while the node answers; started again once "Connect again"
  // finds the grant. Each read is sent 5 s after the latest read has
  // answered, the poll's or an action's, and only if that answer says the
  // poll goes on; never on a fixed beat: a node slower than the beat would
  // have every read overtaken by the next one, and no answer would ever be
  // shown.
  //
  // `ended` only ever stops a loop: this effect was cleaned up (the page
  // left, or the effect run again), and an answer it was waiting for must
  // not start a second loop beside the new one.
  useEffect(() => {
    if (missing) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const after = (goesOn: boolean) => {
      if (goesOn && !ended) timer = setTimeout(tick, 5_000);
    };
    const tick = () => {
      void lastAnswer.current.then((goesOn) =>
        goesOn && !ended ? fetchStatus().then(after) : undefined,
      );
    };
    void lastAnswer.current.then(after);
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [fetchStatus, missing]);

  // The held connection is dropped, so the node's grants are read anew,
  // and the miner is read once: polling resumes unless the grant is still
  // missing. The wallet's status is read again too, so a refusal the
  // reconnect answered does not stay on the banner until the next poll.
  async function handleReconnect() {
    setReconnecting(true);
    setError(null);
    try {
      await invoke("reconnect_node");
      refresh();
      await fetchStatus();
    } catch (e) {
      setError(String(e));
    } finally {
      setReconnecting(false);
    }
  }

  async function handleSetAddress() {
    setLoading(true);
    setError(null);
    try {
      await invoke("set_mining_address");
      await fetchStatus();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleStart() {
    setLoading(true);
    setError(null);
    try {
      await invoke("start_mining_cmd", { threads });
      await fetchStatus();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleStop() {
    setLoading(true);
    setError(null);
    try {
      await invoke("stop_mining_cmd");
      await fetchStatus();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  // This miner's share of the network's hash rate, estimated from the
  // posted job's difficulty over the block spacing.
  const networkRate =
    status?.difficulty && status.block_spacing > 0
      ? Number(status.difficulty) / status.block_spacing
      : null;
  const hashRatePct =
    status?.active && status.hash_rate !== null && networkRate
      ? Math.min((status.hash_rate / Math.max(networkRate, 1)) * 100, 100)
      : 0;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-xl font-bold text-white">Mining</h1>

      {/* Privacy note */}
      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          <div>
            <p className="text-sm font-semibold text-emerald-300">
              Mining and Privacy
            </p>
            <p className="mt-1 text-xs leading-relaxed text-emerald-200/80">
              {lockWindow === null
                ? "Mining rewards wait a fixed number of blocks before they can be spent."
                : `Mining rewards can be spent after ${lockWindow}.`}{" "}
              Shekyl has no rings: every output, a mined one included, is in
              the full-chain set each spend proves membership in, so spending
              a reward looks like any other spend.
            </p>
          </div>
        </div>
      </div>

      {/* Status */}
      <div className="card">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Pickaxe className="h-4 w-4 text-gold-400" />
            <h2 className="text-sm font-semibold text-purple-200">
              Mining Status
            </h2>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
              status?.active
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-purple-700/50 text-purple-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status?.active ? "bg-emerald-400 animate-pulse" : "bg-purple-400"
              }`}
            />
            {status?.active ? "Mining" : "Idle"}
          </span>
        </div>

        {statusError && (
          <p className="mb-4 rounded-lg bg-purple-700/30 p-2 text-xs text-purple-200">
            {statusError}
          </p>
        )}
        {status?.cause && status.cause !== "no template: no mine-address is set" && (
          <p className="mb-4 rounded-lg bg-purple-700/30 p-2 text-xs text-purple-200">
            {status.cause}
          </p>
        )}

        <div className="grid grid-cols-4 gap-4">
          <EmissionGauge
            value={hashRatePct}
            label="Hash Rate"
            display={
              status === null
                ? "—"
                : !status.active
                  ? "0 H/s"
                  : status.hash_rate === null
                    ? "—"
                    : formatHashRate(status.hash_rate)
            }
            size={70}
          />
          <div className="flex flex-col items-center justify-center gap-1">
            <Cpu className="h-5 w-5 text-gold-400" />
            <span className="text-sm font-bold text-white">
              {status?.threads ?? "—"}
            </span>
            <span className="text-[10px] text-purple-300">Threads</span>
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <Gauge className="h-5 w-5 text-gold-400" />
            <span className="text-sm font-bold text-white">
              {status?.active && status.hash_rate !== null
                ? formatHashRate(status.hash_rate)
                : "—"}
            </span>
            <span className="text-[10px] text-purple-300">
              Speed
              <span
                className="ml-1 cursor-help text-purple-400"
                title="Hashes per second your CPU computes using the RandomX algorithm"
              >
                <Info className="inline h-2.5 w-2.5" />
              </span>
            </span>
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <Pickaxe className="h-5 w-5 text-gold-400" />
            <span className="text-sm font-bold text-white">
              RandomX
            </span>
            <span className="text-[10px] text-purple-300">Algorithm</span>
          </div>
        </div>
      </div>

      {/* Network context */}
      {health && (
        <div className="card">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-purple-300">
            Network Mining
          </h3>
          <div className="grid grid-cols-3 gap-4 text-center text-xs">
            <div>
              <p className="text-purple-300">Difficulty</p>
              <p className="font-mono font-bold text-white">
                {BigInt(health.difficulty).toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-purple-300">Block Reward</p>
              <p className="font-mono font-bold text-white">
                {health.last_block ? `${formatSkl(health.last_block.reward)} SKL` : "—"}
              </p>
            </div>
            <div>
              <p className="text-purple-300">Block Time</p>
              <p className="font-mono font-bold text-white">{health.block_spacing}s target</p>
            </div>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="card space-y-4">
        <h2 className="text-sm font-semibold text-purple-200">
          Mining Controls
        </h2>

        <div className="space-y-1">
          <p className="text-xs text-purple-300">Pays to</p>
          <p className="font-mono text-sm text-white">
            {status === null ? (
              "—"
            ) : status.address ? (
              <AddressText address={status.address} className="text-sm text-white" />
            ) : (
              "No mining address is set on this node."
            )}
          </p>
          {status && (
            <p className="text-[10px] text-purple-400">{PAYOUT_WORDS[status.payout]}</p>
          )}
        </div>

        <div className="space-y-2">
          <label className="text-xs text-purple-300">
            Threads (1–{maxThreads})
          </label>
          <input
            type="range"
            min={1}
            max={maxThreads}
            value={threads}
            onChange={(e) => setThreads(Number(e.target.value))}
            className="w-full accent-gold-400"
            disabled={status?.active}
          />
          <p className="text-center text-xs font-semibold text-white">
            {threads}
          </p>
        </div>

        {error && (
          <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-400">
            {error}
          </p>
        )}

        {missing ? (
          <div role="alert" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
            <p>
              This node has not given this wallet the{" "}
              <span className="font-mono font-semibold">{missing.grant}</span>{" "}
              grant, which mining needs. On the node’s computer, its operator
              runs:
            </p>
            <OperatorCommand command={missing.command} />
            <p className="text-amber-200/80">
              The wallet does not ask the node again until you connect again.
            </p>
            <button
              onClick={() => void handleReconnect()}
              disabled={reconnecting}
              className="btn btn-secondary w-full text-xs"
            >
              {reconnecting ? "Connecting..." : "Connect again"}
            </button>
          </div>
        ) : status &&
          !status.active &&
          status.start_pays_the_open_wallet &&
          (status.payout === "nothing" || status.payout === "another-wallet") ? (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void handleSetAddress()}
              disabled={loading}
              className="btn btn-secondary flex w-full items-center justify-center gap-2"
            >
              {loading ? "Setting the address..." : "Use this wallet's address"}
            </button>
            <p className="text-xs text-purple-400">
              The node restarts with this wallet as the one it pays. Mining
              stays off until you start it.
            </p>
            <button
              onClick={() => void handleStart()}
              disabled={loading}
              className="btn btn-primary flex w-full items-center justify-center gap-2"
            >
              <Play className="h-4 w-4" />
              {loading ? "Starting..." : "Start Mining"}
            </button>
          </div>
        ) : status?.active ? (
          <button
            onClick={() => void handleStop()}
            disabled={loading}
            className="btn btn-danger flex w-full items-center justify-center gap-2"
          >
            <Square className="h-4 w-4" />
            {loading ? "Stopping..." : "Stop Mining"}
          </button>
        ) : (
          <button
            onClick={() => void handleStart()}
            disabled={loading}
            className="btn btn-primary flex w-full items-center justify-center gap-2"
          >
            <Play className="h-4 w-4" />
            {loading ? "Starting..." : "Start Mining"}
          </button>
        )}
        {status && !status.active && status.start_pays_the_open_wallet && (
          <p className="mt-2 text-xs text-purple-400">
            Mining pays the open wallet’s address. If the wallet’s node is not
            already set to pay it, the node restarts first, which can take a
            while.
          </p>
        )}
        {status && !status.active && !status.start_pays_the_open_wallet && (
          <p className="mt-2 text-xs text-purple-400">
            {status.address
              ? "This node pays the address its operator set, shown above, not the open wallet’s. Starting mining does not change it."
              : "This node pays the address its operator sets, and none is set on it. Starting mining does not give it the open wallet’s."}
          </p>
        )}
      </div>
    </div>
  );
}
