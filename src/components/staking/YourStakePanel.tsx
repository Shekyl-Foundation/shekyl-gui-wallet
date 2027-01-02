import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lock } from "lucide-react";
import {
  BLOCK_NUMBER_TIP,
  atomicAmount,
  blockNumberOfCount,
  formatSklCompact,
} from "../../lib/format";
import { catchingUp, catchingUpWords, type CatchingUp } from "../../lib/catchingUp";
import { contractSentence, describeError } from "../../lib/errors";
import { refusalCode } from "../../lib/stakeRefusal";
import CancelStake from "./CancelStake";
import OpenStake from "./OpenStake";
import type { InFlightView, StakingView } from "../../types/daemon";
import { GATHERING, READY, STAKE_RECORDS_UNLOADED } from "../../types/staking";

/**
 * Load state for the WI-RPC-1 staking read (GUI-PR3b).
 *
 * One discriminant, not two booleans: loading / ready / fault stay mutually
 * exclusive by construction. Fail-closed (rule 82): a read fault is never
 * rendered as an empty or zero stake panel.
 */
type StakeViewLoad =
  | { kind: "loading" }
  | { kind: "ready"; view: StakingView }
  | { kind: "catching-up"; state: CatchingUp }
  | { kind: "fault"; refused: string | null }
  // The wallet's staking records did not load at its open. Not a read that
  // the next refresh retries, and no staking action is taken: the
  // contract's sentence says what to do.
  | { kind: "unloaded"; refused: string };

export interface YourStakePanelProps {
  /**
   * Bumps when chain/daemon health refreshes so the panel re-polls.
   * The parent mounts the panel for any open wallet; whether the wallet
   * stakes comes from this panel's own read (`view.staking_enabled`).
   */
  refreshKey?: unknown;
  /**
   * Stakes made on this page since it mounted. A new one re-reads in place,
   * keeping the view on screen until the read answers.
   */
  stakesMade?: number;
  /**
   * This wallet has a stake engine. The status read knows that without the
   * node. Until a staking read answers, an unpaid stake may be sitting
   * there, and cancel does not need the node. A read that has answered is
   * what says a stake is waiting.
   */
  hasStakeEngine?: boolean;
}

/**
 * "Your stake" panel: bonded principal legs, unspent rewards, staked outputs,
 * and persona-scan frontier for a staker; outstanding staking work and how it
 * last ended for any open wallet. Owns its own fetch.
 *
 * A wallet that is not staking still reads its outstanding work and endings:
 * a first stake is in flight before `staking_enabled` is set, and a first
 * stake that never landed leaves its ending behind after the reopen that
 * clears the slot. Hiding the panel there would hide why the stake failed.
 * A wallet with nothing to show renders nothing, and so does the first read
 * until it lands.
 *
 * Fetch shape matches ShardCoverageGallery: the effect only schedules the external
 * invoke; setState runs in the promise callbacks (not synchronously in the
 * effect body — `react-hooks/set-state-in-effect`). Initial `loading` is the
 * useState default; re-polls keep the previous ready view until the new
 * result lands (or a fault replaces it, fail-closed).
 */
export default function YourStakePanel({
  refreshKey,
  stakesMade = 0,
  hasStakeEngine = false,
}: YourStakePanelProps) {
  const [load, setLoad] = useState<StakeViewLoad>({ kind: "loading" });
  // Whether a stake waits to be funded, by the last read that answered.
  const [waits, setWaits] = useState<boolean | null>(null);
  const [changes, setChanges] = useState(0);
  const changed = () => setChanges((n) => n + 1);
  // Cancelled here, and no read has answered since. The last ready view
  // still lists that stake until the read lands, so the view on screen
  // leaves it out: the row would offer cancel again while saying it waits.
  const [cancelledHere, setCancelledHere] = useState(false);
  // Cancels made here. A read that began before the last one answers for a
  // wallet that still had the stake, and is dropped: its effect is cleaned
  // up only at the next render, and it can land before then.
  const cancels = useRef(0);
  const onCancelled = () => {
    cancels.current += 1;
    setCancelledHere(true);
    setWaits(false);
    changed();
  };

  useEffect(() => {
    let cancelled = false;
    const since = cancels.current;
    const stale = () => cancelled || cancels.current !== since;
    invoke<StakingView>("get_staking_view")
      .then((view) => {
        if (stale()) return;
        // A nullish fulfill is not a valid WI-RPC-1 view (wire is always an
        // object). Treat as fault so we never render legs off a non-value.
        if (view == null) {
          console.error(
            "get_staking_view: null/undefined response (not a valid wire view)",
          );
          setLoad({ kind: "fault", refused: null });
          return;
        }
        setLoad({ kind: "ready", view });
        setWaits(view.in_flight.some(waitsForFunds));
        setCancelledHere(false);
      })
      .catch((err: unknown) => {
        if (stale()) return;
        // The wallet catching up is a state, not a fault: say so, and the
        // next refresh reads again.
        const waiting = catchingUp(err);
        if (waiting) {
          setLoad({ kind: "catching-up", state: waiting });
          return;
        }
        // Operator diagnostics: seal/version/open faults arrive as a
        // sentence with no contract code; keep them in the webview console so a
        // support session can see *why* the panel is fail-closed without
        // putting protocol detail into the user-facing copy (rule 81/82). The
        // contract's own refusal is written for the person: that one is shown.
        console.error("get_staking_view failed:", err);
        if (refusalCode(err) === STAKE_RECORDS_UNLOADED) {
          setLoad({ kind: "unloaded", refused: contractSentence(err) ?? describeError(err) });
          return;
        }
        setLoad({ kind: "fault", refused: contractSentence(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, stakesMade, changes]);

  if (load.kind === "loading") return null;
  if (load.kind === "ready" && !hasAnythingToShow(load.view)) return null;

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-2">
        <Lock className="h-4 w-4 text-gold-400" />
        <h2 className="text-sm font-semibold text-purple-200">Your stake</h2>
      </div>

      {load.kind === "catching-up" ? (
        <p className="text-xs text-purple-200" role="status" data-testid="catching-up">
          {catchingUpWords(load.state)}
        </p>
      ) : load.kind === "fault" ? (
        <div className="space-y-1 text-xs text-red-300">
          <p>
            Staking state could not be read. This is a read fault, not an empty
            stake — retrying on the next refresh.
          </p>
          {load.refused && <p>{load.refused}</p>}
        </div>
      ) : load.kind === "unloaded" ? (
        <p className="text-xs text-red-300" role="alert">
          {load.refused}
        </p>
      ) : (
        <StakeViewBody
          view={cancelledHere ? withoutStakeWaiting(load.view) : load.view}
          onChanged={changed}
          onCancelled={onCancelled}
        />
      )}
      {/* Every staking ask is refused while the records are not loaded, a
          cancel too: it is not offered. */}
      {load.kind !== "ready" && load.kind !== "unloaded" && (
        <OfflineCancel waits={waits} hasStakeEngine={hasStakeEngine} onCancelled={onCancelled} />
      )}
      {cancelledHere && (
        <p className="text-xs text-emerald-200" role="status">
          The stake was cancelled. Nothing was sent.
        </p>
      )}
    </div>
  );
}

/** A stake saved and not paid for yet: its shards are being fetched, or it asks. */
function waitsForFunds(row: InFlightView): boolean {
  return row.kind === "stake" && (row.state === GATHERING || row.state === READY);
}

/**
 * Cancel while the staking read is down.
 *
 * `known` — the last read that answered showed a stake waiting for funds.
 * `possible` — no read has answered, and this wallet has a stake engine,
 * so an unpaid stake may be there. That one is an offer, not a report
 * that a stake is waiting.
 */
type OfflineCancelKind = "known" | "possible";

function offlineCancelKind(waits: boolean | null, hasStakeEngine: boolean): OfflineCancelKind | null {
  if (waits === true) return "known";
  if (waits === null && hasStakeEngine) return "possible";
  return null;
}

function offlineCancelWords(kind: OfflineCancelKind): string {
  switch (kind) {
    case "known":
      return "A stake that has not been paid for yet can be cancelled now.";
    case "possible":
      return "If a stake has not been paid for yet, it can be cancelled now.";
  }
}

function OfflineCancel({
  waits,
  hasStakeEngine,
  onCancelled,
}: {
  waits: boolean | null;
  hasStakeEngine: boolean;
  onCancelled: () => void;
}) {
  const kind = offlineCancelKind(waits, hasStakeEngine);
  if (kind === null) return null;
  return (
    <div className="text-xs text-purple-200">
      <p>{offlineCancelWords(kind)}</p>
      <CancelStake onCancelled={onCancelled} />
    </div>
  );
}

/**
 * The last ready view, without the stake a cancel here already ended.
 * Other work stays: the read has not said it ended.
 */
function withoutStakeWaiting(view: StakingView): StakingView {
  if (!view.in_flight.some(waitsForFunds)) return view;
  return { ...view, in_flight: view.in_flight.filter((row) => !waitsForFunds(row)) };
}

/** A staker always has its holdings to show; anyone else, only its work. */
function hasAnythingToShow(view: StakingView): boolean {
  return (
    view.staking_enabled ||
    view.in_flight.length > 0 ||
    view.outcomes.length > 0 ||
    view.recovery_pending_reopen
  );
}

/**
 * `pscan_synced_height` is the scan's exclusive frontier: the first block it
 * has not covered (`wallet_rpc.yaml`), so it has scanned through the block
 * before it.
 */
function pscanSentence(frontier: number | null): string {
  if (frontier === null) return "Persona scan has not sealed a frontier yet.";
  const block = blockNumberOfCount(frontier);
  return block === null
    ? "Persona scan has scanned nothing yet."
    : `Persona scan scanned through block ${block.toLocaleString()}.`;
}

/** What a waiting stake's buttons tell the panel. */
interface StakeChanges {
  onChanged: () => void;
  onCancelled: () => void;
}

function StakeViewBody({ view, ...changes }: { view: StakingView } & StakeChanges) {
  return (
    <>
      {view.staking_enabled && <StakeHoldings view={view} />}
      <StakeWork view={view} {...changes} />
      {view.staking_enabled && (
        <p className="text-[10px] text-purple-300/80">
          {pscanSentence(view.pscan_synced_height)}
        </p>
      )}
    </>
  );
}

/** The bonded legs, unspent rewards and staked outputs: a staker's only. */
function StakeHoldings({ view }: { view: StakingView }) {
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        <Leg
          amount={view.bonded_principal_confirmed}
          label="Bonded (confirmed)"
          title="Bond principal locked under confirmed live bonds."
        />
        <Leg
          amount={view.bonded_principal_pending}
          label="Bonded (pending)"
          title="Bond principal committed by sealed posts not yet confirmed on chain."
        />
        <Leg
          amount={view.rewards_received_unspent}
          label="Rewards (unspent)"
          title="Emission rewards received to your staker persona and still unspent."
        />
      </div>

      {view.staked_outputs.length === 0 ? (
        <p className="text-xs text-purple-300">
          No staked outputs yet. Rewards and persona funding will appear here
          once observed on chain.
        </p>
      ) : (
        <div>
          <p className="mb-2 text-xs font-semibold text-purple-200">
            Staked outputs ({view.staked_outputs.length})
          </p>
          <ul className="space-y-1">
            {view.staked_outputs.map((o) => (
              <li
                key={o.gindex}
                className="flex items-center justify-between rounded-lg bg-purple-900/40 px-3 py-2 text-xs"
              >
                <span className="text-purple-200">Slot {o.p_slot}</span>
                <span className="font-semibold text-white">
                  {formatSklCompact(o.amount)} SKL
                </span>
                <span className="text-purple-300" title={BLOCK_NUMBER_TIP}>
                  unlocks at block {o.unlock_height.toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/**
 * What an outstanding record sets aside, from its `reserved` amount (WR-Q6):
 * an amount, nothing (a zero-fee reward claim reserves no inputs), or not
 * yet known, before the staking scan has run. Three distinct sentences: a
 * record whose amount cannot be read is never shown as holding nothing.
 *
 * A stake that sets nothing aside says nothing here: its state already says
 * whether its SKL is committed, and "nothing" beside that reads as a loss.
 */
function setAside({ kind, reserved }: InFlightView): string | null {
  if (reserved == null) {
    return "What it sets aside is known once the staking scan has run.";
  }
  if (atomicAmount(reserved) === 0n) {
    return kind === "stake" ? null : "Nothing is set aside for it.";
  }
  return `${formatSklCompact(reserved)} SKL is set aside for it.`;
}

/**
 * Outstanding staking work and how each kind last ended, for any wallet.
 *
 * `funds_return_at` is the record's end date: past it the transaction can no
 * longer be mined, and the wallet settles the record once its scan reaches
 * it, returning what it set aside (`setAside`). The line naming that block
 * is shown only while the scan has not reached it (`decidedAt`).
 */
function StakeWork({ view, ...changes }: { view: StakingView } & StakeChanges) {
  return (
    <>
      {view.in_flight.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold text-purple-200">
            In progress ({view.in_flight.length})
          </p>
          <ul className="space-y-1">
            {view.in_flight.map((row, index) => {
              const reason = statedReason(row);
              const decided = decidedAt(row);
              return (
                <li
                  key={`${row.kind}-${row.state}-${index}`}
                  className="rounded-lg bg-purple-900/40 px-3 py-2 text-xs"
                >
                  <p className="text-purple-100">
                    {kindLabel(row.kind)} — {stateLabel(row)}
                  </p>
                  {reason && <p className="mt-1 text-purple-200">{reason}</p>}
                  {setAside(row) && <p className="mt-1 text-purple-200">{setAside(row)}</p>}
                  {(row.attempts > 0 || decided != null) && (
                    <p className="mt-1 text-purple-300">
                      {row.attempts === 1 && "Offered once."}
                      {row.attempts > 1 && `Offered ${row.attempts} times.`}
                      {decided != null &&
                        `${row.attempts > 0 ? " " : ""}Decided when the wallet's scan reaches block ${decided.toLocaleString()}.`}
                    </p>
                  )}
                  {waitsForFunds(row) && row.state === GATHERING && (
                    <CancelStake onCancelled={changes.onCancelled} />
                  )}
                  {waitsForFunds(row) && row.state === READY && <OpenStake {...changes} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {view.outcomes.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold text-purple-200">
            Recently ended
          </p>
          <ul className="space-y-1">
            {view.outcomes.map((row, index) => (
              <li
                key={`${row.kind}-${row.at_height}-${index}`}
                className="rounded-lg bg-purple-900/40 px-3 py-2 text-xs"
              >
                <p className="text-purple-100">{kindLabel(row.kind)}</p>
                <p className="mt-1 text-purple-200">{row.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.recovery_pending_reopen && (
        <p
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
          role="status"
        >
          Staking recovered an earlier attempt when this wallet opened. Close
          and reopen the wallet to finish — staking actions will not work
          until you do.
        </p>
      )}
    </>
  );
}

/**
 * The engine sentence for a row whose actions this panel does not already
 * own. A ready stake's sentence tells the person to confirm it, and the
 * buttons on that row are the agreement, so the sentence stays off the row.
 * A stake that is still fetching its shards keeps the sentence: it is how
 * many shards are here.
 */
function statedReason(row: InFlightView): string | null {
  if (row.kind === "stake" && row.state === READY) return null;
  return row.reason;
}

/**
 * The end date, while the staking scan has not reached it: a refused
 * record, and a `confirming` one the ledger is past. An `expired` record's
 * scan has passed it, so nothing is left to decide, and an unknown state
 * is not said to be waiting.
 */
function decidedAt({ state, funds_return_at }: InFlightView): number | null {
  return state === "refused" || state === "confirming" ? funds_return_at : null;
}

/** Open strings: an unknown kind is shown as the wallet sent it. */
function kindLabel(kind: string): string {
  switch (kind) {
    case "stake":
      return "Stake";
    case "claim":
      return "Reward claim";
    case "drain":
      return "Return of staking funds";
    case "exit":
      return "Stake release";
    default:
      return kind;
  }
}

function stateLabel({ kind, state }: InFlightView): string {
  switch (state) {
    case GATHERING:
      return "fetching its shards, nothing sent yet";
    case READY:
      return "needs your agreement";
    case "pending":
      // Not "paid for": the node may only have queued the funding.
      return kind === "stake" ? "SKL committed, bond not posted yet" : "not sent yet";
    case "dispatched":
      // Never "sent": the node may have admitted it, queued it, or not
      // answered, and the entry does not say which.
      return "offered to the node, not confirmed";
    case "refused":
      return "a node refused it";
    case "confirming":
      // Past its end date on the ledger, not yet on the staking scan: it
      // may already be in a block the scan has not read.
      return "checking whether it went through";
    case "expired":
      // The scan is past the end date, so this is final.
      return "did not go through";
    case "held":
      return "kept until it can be checked";
    default:
      return state;
  }
}

function Leg({
  amount,
  label,
  title,
}: {
  amount: string;
  label: string;
  title: string;
}) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-sm font-bold text-white">
        {formatSklCompact(amount)}
      </span>
      <span className="text-center text-[10px] text-purple-300" title={title}>
        {label}
      </span>
    </div>
  );
}
