import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, ArrowDownLeft, Tag } from "lucide-react";
import { statusClass, statusLabel, statusTitle } from "../../lib/transactionStatus";
import { atomicAmount, formatSkl } from "../../lib/format";
import { HELD_LABEL, HELD_TITLE, pendingIsHeld, sendsNow } from "../../lib/sendWords";
import { useTor } from "../../context/useTor";
import type {
  ReceiveAttribution,
  ReceiveAttributionKind,
  Transfer,
  TransferDirection,
  TransferState,
  Transfers,
} from "../../types/transfers";

/** Poll so pending → confirmed (and failed/dropped) updates without remount. */
const REFRESH_MS = 15_000;

/** The filters of one `get_transfers` call. `undefined` on a leg means any. */
export interface HistoryQuery {
  direction: TransferDirection | undefined;
  state: TransferState | undefined;
  /** Inclusion-height watermark: rows mined below it are left out; unmined sends stay. */
  sinceHeight: number | undefined;
  /** Receives by how they matched a payment request; any value excludes sends. */
  attribution: ReceiveAttributionKind | undefined;
}

/**
 * The list and the query that produced it are one value. A render whose
 * selected filters differ from `query` shows loading, so a new tab never
 * paints the previous call's rows.
 */
type HistoryView =
  | { kind: "loading"; query: HistoryQuery }
  | { kind: "ready"; query: HistoryQuery; transfers: Transfer[] }
  | { kind: "fault"; query: HistoryQuery; message: string }
  | { kind: "retrying"; query: HistoryQuery; message: string };

function sameQuery(left: HistoryQuery, right: HistoryQuery): boolean {
  return (
    left.direction === right.direction &&
    left.state === right.state &&
    left.sinceHeight === right.sinceHeight &&
    left.attribution === right.attribution
  );
}

/** How a receive's attribution reads on its row. `UNATTRIBUTED` shows nothing. */
function attributionLabel(attribution: ReceiveAttribution): string | null {
  switch (attribution.kind) {
    case "MATCHED":
      return `Request ${attribution.request_id}`;
    case "MANUAL_MATCH":
      return `Request ${attribution.request_id} (matched by you)`;
    case "LABEL_UNKNOWN":
      return "Unrecognised payment reference";
    case "DISPUTED":
      return "Disputed";
    case "UNATTRIBUTED":
      return null;
  }
}

/** An empty list under no filter is a wallet with no history; under any filter it is a miss. */
function emptyHistoryCopy(query: HistoryQuery): { title: string; detail: string } {
  const unfiltered =
    query.direction === undefined &&
    query.state === undefined &&
    query.sinceHeight === undefined &&
    query.attribution === undefined;
  if (unfiltered) {
    return {
      title: "No transactions yet",
      detail: "Send or receive SKL to see your transaction history.",
    };
  }
  return {
    title: "No matching transactions",
    detail: "Nothing in this wallet matches these filters.",
  };
}

function loadErrorMessage(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err;
  if (err instanceof Error && err.message.trim()) return err.message;
  return "Could not load transactions. Try again, or reopen the wallet if this keeps happening.";
}

/**
 * The transfer history for one query: owns the fetch (the contract's
 * `get_transfers` with the query's filters, sent to Rust — never a shown
 * list filtered locally), the poll, the retry, and every fail-closed state.
 * The page composes it beneath the filter controls (rule 227).
 */
export default function TransactionHistory({
  query,
  onLookup,
}: {
  query: HistoryQuery;
  /** Puts this row's id into the lookup field. A receive id includes its output. */
  onLookup: (id: string) => void;
}) {
  // Every pending send of this wallet's is shown as held for as long as
  // the node holds its own transactions, so a Tor that drops after the
  // send was accepted is still told (GS-F2).
  const { read: torRead } = useTor();
  const held = pendingIsHeld(sendsNow(torRead));
  const heldNow = (tx: Transfer) => held && tx.direction === "OUTGOING" && tx.state === "PENDING";
  const { direction, state, sinceHeight, attribution } = query;
  const [view, setView] = useState<HistoryView>({ kind: "loading", query });
  /** Monotonic generation so overlapping loads discard stale results. */
  const loadGen = useRef(0);

  /**
   * Reads the history for the current query, and sets state only when the
   * read answers. A new query needs no "loading" set here: `visible` below
   * shows a view of another query as loading until this one answers.
   */
  const fetchHistory = useCallback(() => {
    const gen = ++loadGen.current;
    const requested: HistoryQuery = { direction, state, sinceHeight, attribution };
    return invoke<Transfers>("get_transfers", {
      direction: requested.direction,
      state: requested.state,
      sinceHeight: requested.sinceHeight,
      attribution: requested.attribution,
    })
      .then(({ transfers }) => {
        if (gen !== loadGen.current) return;
        setView({ kind: "ready", query: requested, transfers });
      })
      .catch((err: unknown) => {
        if (gen !== loadGen.current) return;
        setView({ kind: "fault", query: requested, message: loadErrorMessage(err) });
      });
  }, [direction, state, sinceHeight, attribution]);

  /** A retry keeps the fault's sentence beside "Retrying…", then reads. */
  const retry = useCallback(() => {
    const requested: HistoryQuery = { direction, state, sinceHeight, attribution };
    setView((current) =>
      current.kind === "fault" || current.kind === "retrying"
        ? { kind: "retrying", query: requested, message: current.message }
        : { kind: "loading", query: requested },
    );
    void fetchHistory();
  }, [direction, state, sinceHeight, attribution, fetchHistory]);

  // The next read is asked for only once this one has answered: on a fixed
  // beat a read slower than the beat would be numbered out by the next, every
  // time, and no rows would ever be shown (as BalanceCard and TorContext).
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await fetchHistory();
      if (!closed) timer = setTimeout(poll, REFRESH_MS);
    };
    const onFocus = () => {
      void fetchHistory();
    };
    void poll();
    window.addEventListener("focus", onFocus);
    return () => {
      // Invalidate in-flight applies on unmount or query change so a late
      // response cannot paint rows under a different filter.
      closed = true;
      loadGen.current += 1;
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [fetchHistory]);

  const visible: HistoryView = sameQuery(view.query, query)
    ? view
    : { kind: "loading", query };
  const faultMessage =
    visible.kind === "fault" || visible.kind === "retrying" ? visible.message : null;
  const transfers = visible.kind === "ready" ? visible.transfers : [];
  const empty = emptyHistoryCopy(query);

  return (
    <>
      {faultMessage && (
        <div className="card border border-red-500/30 bg-red-500/10 py-4 text-center">
          <p className="text-sm text-red-300">{faultMessage}</p>
          <button
            type="button"
            className="mt-3 text-xs font-medium text-purple-200 underline underline-offset-2 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            disabled={visible.kind === "retrying"}
            onClick={retry}
          >
            {visible.kind === "retrying" ? "Retrying…" : "Try again"}
          </button>
        </div>
      )}

      {!faultMessage && visible.kind === "loading" ? (
        <div className="card py-12 text-center">
          <p className="text-purple-300">Loading transactions…</p>
        </div>
      ) : !faultMessage && visible.kind === "ready" && transfers.length === 0 ? (
        <div className="card py-12 text-center">
          <p className="text-purple-300">{empty.title}</p>
          <p className="mt-1 text-xs text-purple-400">{empty.detail}</p>
        </div>
      ) : !faultMessage ? (
        <div className="space-y-2" data-testid="transfers">
          {transfers.map((tx) => {
            const attribution =
              tx.direction === "INCOMING" ? attributionLabel(tx.attribution) : null;
            return (
              <div key={tx.id} className="card flex items-center gap-4 py-3">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full ${
                    tx.direction === "INCOMING"
                      ? "bg-emerald-500/20 text-emerald-400"
                      : "bg-red-500/20 text-red-400"
                  }`}
                >
                  {tx.direction === "INCOMING" ? (
                    <ArrowDownLeft className="h-4 w-4" />
                  ) : (
                    <ArrowUpRight className="h-4 w-4" />
                  )}
                </div>
                <div className="flex-1">
                  <p className="font-mono text-xs text-purple-300">
                    {tx.tx_hash.slice(0, 16)}...
                  </p>
                  <div className="flex items-center gap-2 text-xs text-purple-400">
                    {tx.block_height != null && (
                      <span>Block {tx.block_height.toLocaleString()}</span>
                    )}
                    {attribution && (
                      <span className="inline-flex items-center gap-1 text-purple-200" data-testid="attribution">
                        <Tag className="h-3 w-3" />
                        {attribution}
                      </span>
                    )}
                    {atomicAmount(tx.fee) > 0n && tx.direction === "OUTGOING" && (
                      <span className="text-purple-500">
                        Fee: {formatSkl(tx.fee)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <p
                    className={`text-sm font-semibold ${
                      tx.direction === "INCOMING" ? "text-emerald-400" : "text-red-400"
                    }`}
                  >
                    {tx.direction === "INCOMING" ? "+" : "-"}
                    {formatSkl(tx.amount)} SKL
                  </p>
                  <span
                    className={`text-[10px] ${statusClass(tx.state)}`}
                    title={
                      heldNow(tx)
                        ? HELD_TITLE
                        : statusTitle(
                            tx.state,
                            tx.state === "UNSPENDABLE" ? tx.unspendable_reason : undefined,
                          )
                    }
                  >
                    {heldNow(tx) ? HELD_LABEL : statusLabel(tx.state)}
                  </span>
                  <button
                    type="button"
                    className="mt-1 block text-[10px] font-medium text-purple-200 underline underline-offset-2 hover:text-white"
                    aria-label={`Look up ${tx.tx_hash.slice(0, 16)}`}
                    onClick={() => {
                      onLookup(tx.id);
                      document.getElementById("tx-lookup-id")?.focus();
                    }}
                  >
                    Look up
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
