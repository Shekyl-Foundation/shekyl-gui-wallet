import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, Boxes, ChevronDown, RefreshCw } from "lucide-react";
import ShardCard from "./ShardCard";
import { useDaemon } from "../../context/useDaemon";
import { useShardPicker } from "../../context/useShardPicker";
import { useChainConstants } from "../../hooks/useChainConstants";
import { blocksAsTime, formatSklCompact } from "../../lib/format";
import { shuffleEqualScarcityBands } from "../../lib/shardCoverage";
import type { ShardCoverageList, ShardCoverageRow, UnfinalShardRow } from "../../types/shards";
import { GALLERY_PAGE_SIZE, MAX_HOLDINGS_SHARDS } from "../../types/shards";

type Load<T> =
  | { kind: "loading" }
  | { kind: "ready"; value: T }
  | { kind: "fault"; message: string };

/**
 * Operator gallery panel: fetch + fail-closed render for daemon coverage.
 * The Shards page composes this as its page, and the Staking page composes
 * the same list under its own heading. Selection stays in
 * `ShardPickerProvider`.
 */
export default function ShardCoverageGallery({
  asSection = false,
}: {
  /** A section of another page, not the Shards page's own heading. */
  asSection?: boolean;
}) {
  const {
    selectedCount,
    expectedProfitSumAtomic,
    atCap,
    isSelected,
    toggle,
    registerCoverage,
  } = useShardPicker();
  const [load, setLoad] = useState<Load<ShardCoverageList>>({
    kind: "loading",
  });
  const [capNotice, setCapNotice] = useState(false);
  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);

  const { health, status } = useDaemon();
  // Both, as `health` outlives the node that gave it and `status` does not.
  const synced = status?.synced === true && health?.synchronized === true;
  const latestRead = useRef(0);

  /** Reads, and sets state only when the latest read answers. */
  const fetchList = useCallback(() => {
    const mine = ++latestRead.current;
    invoke<ShardCoverageList>("list_shards")
      .then((list) => {
        if (mine !== latestRead.current) return;
        setLoad({ kind: "ready", value: list });
        setVisibleCount(GALLERY_PAGE_SIZE);
      })
      .catch((e: unknown) => {
        if (mine !== latestRead.current) return;
        setLoad({ kind: "fault", message: String(e) });
      });
  }, []);

  /** A retry says it is reading again, then reads. */
  const retryList = useCallback(() => {
    setLoad({ kind: "loading" });
    fetchList();
  }, [fetchList]);

  // Once on arrival, and again when the node finishes syncing: a list read
  // before that is of a much shorter chain.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current && !synced) return;
    arrived.current = true;
    fetchList();
  }, [synced, fetchList]);

  useEffect(() => {
    if (load.kind === "ready") {
      registerCoverage(load.value.shards);
    }
  }, [load, registerCoverage]);

  const displayRows = useMemo(() => {
    if (load.kind !== "ready") return [];
    return shuffleEqualScarcityBands(load.value.shards);
  }, [load]);

  const visibleRows = displayRows.slice(0, visibleCount);
  const remaining = displayRows.length - visibleRows.length;

  const onToggle = (row: ShardCoverageRow) => {
    const ok = toggle(row.shard_id, row.expected_profit_atomic);
    setCapNotice(!ok);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Boxes className="h-5 w-5 text-gold-400" />
            {asSection ? (
              <h2 className="text-sm font-semibold text-purple-200">
                Shards on the chain
              </h2>
            ) : (
              <h1 className="text-xl font-bold text-purple-100">Shards</h1>
            )}
          </div>
          <p className="mt-1 text-sm text-purple-300">
            {asSection
              ? "The chain's frozen shards, from this node. A picture is that shard after the node fetches it."
              : "Expected SKL per epoch is a ranking hint for the shards you pick — the network does not assign them, and the figure is not a payout. Click a card to toggle it for this session."}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary shrink-0 gap-2 px-3 py-2 text-xs"
          onClick={retryList}
          disabled={load.kind === "loading"}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${load.kind === "loading" ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {selectedCount > 0 && (
        <p className="text-sm text-purple-200">
          {selectedCount} of {MAX_HOLDINGS_SHARDS} shards selected
          {load.kind === "ready" && expectedProfitSumAtomic !== null
            ? ` · about ${formatSklCompact(expectedProfitSumAtomic)} SKL / epoch (hint, not a payout)`
            : ""}
        </p>
      )}

      {capNotice && atCap && (
        <p className="text-xs text-amber-200">
          A bond can hold at most {MAX_HOLDINGS_SHARDS} shards. Deselect
          one before adding another.
        </p>
      )}

      {load.kind === "fault" && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            Could not load shard coverage. {load.message}
          </span>
          <button
            type="button"
            className="btn btn-secondary px-2 py-1 text-xs"
            onClick={retryList}
          >
            Retry
          </button>
        </div>
      )}

      {load.kind === "loading" && (
        <div className="flex items-center justify-center py-16 text-purple-300">
          <RefreshCw className="mr-2 h-5 w-5 animate-spin" /> Loading
          coverage…
        </div>
      )}

      {load.kind === "ready" && load.value.frozen_count === 0 && (
        <p className="rounded-lg border border-purple-700/40 bg-purple-950/40 px-4 py-6 text-sm text-purple-200">
          {load.value.unfinal_shards.length > 0
            ? "No frozen shards yet. The chain has closed its first, and it can be kept once it is final."
            : "No frozen shards yet. Coverage is empty until the chain has frozen segments; this is not a preview of sample data."}
        </p>
      )}

      {load.kind === "ready" && load.value.unfinal_shards.length > 0 && (
        <UnfinalShards rows={load.value.unfinal_shards} height={synced ? health.height : null} />
      )}

      {load.kind === "ready" && load.value.frozen_count > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleRows.map((row) => (
              <ShardCard
                key={row.shard_id}
                row={row}
                selected={isSelected(row.shard_id)}
                onToggle={() => onToggle(row)}
              />
            ))}
          </div>
          {remaining > 0 && (
            <button
              type="button"
              className="btn btn-secondary w-full py-2 text-xs"
              onClick={() =>
                setVisibleCount((n) => n + GALLERY_PAGE_SIZE)
              }
            >
              Show more ({remaining} remaining)
            </button>
          )}
        </>
      )}

      {atCap && (
        <p className="text-xs text-purple-400">
          Selection is at the bond holdings cap ({MAX_HOLDINGS_SHARDS}).
        </p>
      )}
    </div>
  );
}

/**
 * Shards that have closed and are not final yet. They can be neither picked
 * nor drawn, so they are not cards. There can be dozens, so one line says how
 * many and when the next is final, and opens the list.
 *
 * `height` is the chain's, or `null` while the node is away or syncing. Then
 * a wait is given no time: blocks a node is catching up on arrive much
 * faster than the chain makes them.
 */
function UnfinalShards({ rows, height }: { rows: UnfinalShardRow[]; height: number | null }) {
  const constants = useChainConstants();
  const [open, setOpen] = useState(false);
  const finalFrom = (finalHeight: number) => {
    const blocks = height === null ? 0 : finalHeight - height;
    const wait =
      constants !== null && blocks > 0 ? `, in about ${blocksAsTime(blocks, constants.block_spacing)}` : "";
    return `final from block ${finalHeight.toLocaleString("en-US")}${wait}`;
  };
  const next = Math.min(...rows.map((row) => row.final_height));
  return (
    <section aria-label="Closed, not final yet" className="rounded-lg border border-purple-700/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm text-purple-300"
      >
        <span>
          <span className="font-semibold text-purple-200">
            {rows.length.toLocaleString("en-US")} {rows.length === 1 ? "shard" : "shards"} closed, not final yet.
          </span>{" "}
          {rows.length === 1 ? "It is" : "The next is"} {finalFrom(next)}.
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="space-y-1 px-4 pb-3 text-sm text-purple-300">
          {rows.map((row) => (
            <li key={row.shard_id}>
              Shard #{row.shard_id} closed at block {row.closing_height.toLocaleString("en-US")} and is{" "}
              {finalFrom(row.final_height)}.
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
