import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLatestRead } from "../../hooks/useLatestRead";
import { ArrowUpRight, ArrowDownLeft, Tag } from "lucide-react";
import { rowNotice, statusClass, statusLabel, statusTitle } from "../../lib/transactionStatus";
import { atomicAmount, formatSkl } from "../../lib/format";
import { HELD_LABEL, HELD_TITLE, pendingIsHeld, sendsNow } from "../../lib/sendWords";
import { STAKE_RETURNED_TITLE, stakeReturnedDetail } from "../../lib/stakeReturnedWords";
import { useTor } from "../../context/useTor";
import { catchingUp, catchingUpWords, type CatchingUp } from "../../lib/catchingUp";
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
  | { kind: "catching-up"; query: HistoryQuery; state: CatchingUp }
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

/** What a refused read says: its own sentence, with a contract code or without. */
function loadErrorMessage(err: unknown): string {
  const sentence = typeof err === "string" ? err : (err as { message?: unknown } | null | undefined)?.message;
  return typeof sentence === "string" && sentence.trim()
    ? sentence
    : "Could not load transactions. Try again, or reopen the wallet if this keeps happening.";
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
  // Every pending send of this wallet's, a returned stake's included, is
  // shown as held for as long as the node holds its own transactions, so a
  // Tor that drops after the send was accepted is still told (GS-F2).
  const { read: torRead } = useTor();
  const held = pendingIsHeld(sendsNow(torRead));
  const heldNow = (tx: Transfer) => held && tx.direction !== "INCOMING" && tx.state === "PENDING";
  const { direction, state, sinceHeight, attribution } = query;
  const [view, setView] = useState<HistoryView>({ kind: "loading", query });
  /**
   * Reads the history for the current query once, and shows the answer only
   * while it is the latest read. A new query is a new read: the old query's
   * answer stops counting, so a late one cannot paint rows under a different
   * filter. No "loading" is set here: `visible` below shows a view of another
   * query as loading until this one answers.
   */
  const readHistory = useCallback(
    async (current: () => boolean) => {
      const requested: HistoryQuery = { direction, state, sinceHeight, attribution };
      try {
        const { transfers } = await invoke<Transfers>("get_transfers", {
          direction: requested.direction,
          state: requested.state,
          sinceHeight: requested.sinceHeight,
          attribution: requested.attribution,
        });
        if (current()) setView({ kind: "ready", query: requested, transfers });
      } catch (err: unknown) {
        if (!current()) return;
        const waiting = catchingUp(err);
        setView(
          waiting
            ? { kind: "catching-up", query: requested, state: waiting }
            : { kind: "fault", query: requested, message: loadErrorMessage(err) },
        );
      }
    },
    [direction, state, sinceHeight, attribution],
  );
  const readNow = useLatestRead(readHistory, REFRESH_MS);

  /** A retry keeps the fault's sentence beside "Retrying…", then reads. */
  const retry = useCallback(() => {
    const requested: HistoryQuery = { direction, state, sinceHeight, attribution };
    setView((current) =>
      current.kind === "fault" || current.kind === "retrying"
        ? { kind: "retrying", query: requested, message: current.message }
        : { kind: "loading", query: requested },
    );
    readNow();
  }, [direction, state, sinceHeight, attribution, readNow]);

  useEffect(() => {
    window.addEventListener("focus", readNow);
    return () => window.removeEventListener("focus", readNow);
  }, [readNow]);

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

      {!faultMessage && visible.kind === "catching-up" ? (
        <div className="card py-12 text-center" role="status" data-testid="catching-up">
          <p className="text-purple-300">{catchingUpWords(visible.state)}</p>
        </div>
      ) : !faultMessage && visible.kind === "loading" ? (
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
            // A returned stake is money arriving: it reads as a receive, never as a send.
            const arriving = tx.direction !== "OUTGOING";
            const returned =
              tx.direction === "STAKE_RETURNED"
                ? stakeReturnedDetail(tx.state, `${formatSkl(tx.fee)} SKL`, heldNow(tx))
                : null;
            return (
              <div key={tx.id} className="card flex items-center gap-4 py-3">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full ${
                    arriving
                      ? "bg-emerald-500/20 text-emerald-400"
                      : "bg-red-500/20 text-red-400"
                  }`}
                >
                  {arriving ? (
                    <ArrowDownLeft className="h-4 w-4" />
                  ) : (
                    <ArrowUpRight className="h-4 w-4" />
                  )}
                </div>
                <div className="flex-1">
                  {returned && (
                    <p className="text-sm font-medium text-purple-100">{STAKE_RETURNED_TITLE}</p>
                  )}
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
                  {returned ? (
                    <p
                      className={`mt-1 text-xs ${rowNotice(tx.state) ? "text-orange-200" : "text-purple-300"}`}
                      data-testid="stake-returned-detail"
                    >
                      {returned}
                    </p>
                  ) : (
                    rowNotice(tx.state) && (
                      <p className="mt-1 text-xs text-orange-200" data-testid="row-notice">
                        {rowNotice(tx.state)}
                      </p>
                    )
                  )}
                </div>
                <div className="text-right">
                  <p
                    className={`text-sm font-semibold ${
                      arriving ? "text-emerald-400" : "text-red-400"
                    }`}
                  >
                    {arriving ? "+" : "-"}
                    {formatSkl(tx.amount)} SKL
                  </p>
                  <span
                    className={`text-[10px] ${statusClass(tx.state)}`}
                    title={
                      returned
                        ? undefined
                        : heldNow(tx)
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
