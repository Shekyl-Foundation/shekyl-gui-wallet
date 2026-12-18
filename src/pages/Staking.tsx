import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Coins,
  Lock,
  ShieldCheck,
  BookOpen,
  KeyRound,
  Loader2,
} from "lucide-react";
import { useDaemon } from "../context/useDaemon";
import { useWallet } from "../context/useWallet";
import { describeError } from "../lib/errors";
import { formatSklCompact, formatPercent, parseSkl } from "../lib/format";
import type { DrainBalance } from "../types/daemon";
import EmissionGauge from "../components/EmissionGauge";
import ShardCoverageGallery from "../components/shards/ShardCoverageGallery";
import YourStakePanel from "../components/staking/YourStakePanel";
import StakeActions from "../components/staking/StakeActions";

interface StakerStatusInfo {
  staking_enabled: boolean;
  has_stake_engine: boolean;
  bonded_slot_count: number;
  has_pscan: boolean;
}

/** The contract's `StakeResult`. */
interface StakeResult {
  slot: number;
  funding_tx: string;
  state: string;
}

/**
 * Staking page — archival participation (GUI-PR0 honesty, the one-verb
 * stake of `SINGLE_STAKE_ENTRY.md` SV-Q1, GUI-PR3b staked-balance/outputs
 * read panel).
 *
 * Page owns the stake, return, unstake, and collect. Personal
 * stake read lives in [`YourStakePanel`], mounted for any open wallet: a
 * wallet that is not staking can still have a first stake outstanding, or
 * the ending of one that never landed.
 */
export default function Staking() {
  const { health } = useDaemon();
  const { phase } = useWallet();
  const walletOpen = phase === "ready";

  const [status, setStatus] = useState<StakerStatusInfo | null>(null);
  const [drain, setDrain] = useState<DrainBalance | null>(null);
  const [stakeAmount, setStakeAmount] = useState("");
  const [password, setPassword] = useState("");
  const [staking, setStaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<StakeResult | null>(
    null,
  );

  // The stored drainable figure belongs to this staking state. Turning
  // staking on or off drops it during render, so the next period cannot
  // show the previous figure and the effect does not set state as it
  // starts. WalletGate unmounts this page when the wallet closes, so the
  // state here is one open wallet.
  const stakingOn = status?.staking_enabled === true;
  const [drainFor, setDrainFor] = useState(stakingOn);
  if (drainFor !== stakingOn) {
    setDrainFor(stakingOn);
    setDrain(null);
  }

  const refreshStatus = useCallback(() => {
    if (!walletOpen) return;
    invoke<StakerStatusInfo>("get_staker_status")
      .then(setStatus)
      .catch(() => setStatus(null));
  }, [walletOpen]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus, health]);

  // Drainable (P) is a staker-only figure; poll it alongside status, but only
  // once the wallet is an active staker (a non-staker's core read is a plain
  // Ok(0) — no point showing it outside the active panel). A fault, or staking
  // turning off, leaves it null (the reset above) → the panel renders "—",
  // never a fabricated zero; the transient "syncing" arm is the only non-value
  // render (DS-PR-3, rule 82).
  // The `cancelled` guard drops a late-resolving read if staking turns off or
  // the component unmounts first, so a stale in-flight value can never
  // re-populate `drain` after the reset.
  useEffect(() => {
    if (!stakingOn) return;
    let cancelled = false;
    invoke<DrainBalance>("get_drain_balance")
      .then((d) => {
        if (!cancelled) setDrain(d);
      })
      .catch(() => {
        if (!cancelled) setDrain(null);
      });
    return () => {
      cancelled = true;
    };
  }, [stakingOn, health]);

  const emSharePct = health ? (health.stake_share / 1_000_000) * 100 : 0;

  // A new stake is open to any open wallet: an earlier stake serving or
  // cooling down does not block it (SV-Q6); the engine refuses what does.
  const canStake =
    walletOpen &&
    status !== null &&
    stakeAmount.length > 0 &&
    password.length > 0 &&
    !staking;

  const onStake = async () => {
    if (!canStake) return;
    setError(null);
    setLastOutcome(null);
    let atomic: bigint;
    try {
      atomic = parseSkl(stakeAmount);
    } catch (e) {
      setError(describeError(e));
      return;
    }
    if (atomic === 0n) {
      setError("The amount must be greater than zero.");
      return;
    }
    setStaking(true);
    try {
      const result = await invoke<StakeResult>("stake", {
        amount: atomic.toString(),
        password,
      });
      setLastOutcome(result);
      setStakeAmount("");
      setPassword("");
      refreshStatus();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setStaking(false);
    }
  };

  const stakerActive = Boolean(walletOpen && status?.staking_enabled);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-xl font-bold text-white">Staking</h1>

      {/* Model narrative */}
      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          <div>
            <p className="text-sm font-semibold text-emerald-300">
              Archival staking
            </p>
            <p className="mt-1 text-xs leading-relaxed text-emerald-200/80">
              Staking means becoming an archival participant: one step sends
              the amount you stake and plans its bond, which is posted once
              that send confirms. You can return funds, unstake, or collect
              released collateral.
            </p>
          </div>
        </div>
      </div>

      {/* Activation */}
      <div className="card space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-gold-400" />
          <h2 className="text-sm font-semibold text-purple-200">
            Stake
          </h2>
        </div>

        {!walletOpen && (
          <p className="text-xs text-purple-300">
            Open an Engine wallet to stake.
          </p>
        )}

        {walletOpen && !status && (
          <p className="text-xs text-purple-300">Checking staker status…</p>
        )}

        {stakerActive && status && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
            <p className="font-semibold text-emerald-200">Staker active</p>
            <p className="mt-1 text-emerald-100/80">
              Bonded slots: {status.bonded_slot_count}
              {status.has_stake_engine ? " · stake engine running" : ""}
              {status.has_pscan ? " · persona scan running" : ""}
            </p>
            <p className="mt-1 text-emerald-100/80">
              Drainable (P):{" "}
              {drain === null ? (
                // loading or a non-transient fault (the fetch .catch resets to
                // null) → a dash placeholder, never a fabricated zero.
                <span className="text-emerald-100/60">—</span>
              ) : drain.status === "syncing" ? (
                // transient anchor lag → "syncing", the only non-value render;
                // `detail` is the operator-facing reason (tooltip).
                <span className="text-emerald-100/60" title={drain.detail}>
                  Syncing…
                </span>
              ) : (
                <span>{formatSklCompact(drain.spendable)} SKL</span>
              )}
            </p>
            <p className="mt-1 text-emerald-100/70">
              Bond posts may still be pending scheduled broadcast.
            </p>
          </div>
        )}

        {walletOpen && status && (
          <>
            <p className="text-xs text-purple-300">
              Enter the amount to stake and your wallet password. The amount is
              sent now as an ordinary send from this wallet; a small extra is
              added for privacy and stays yours inside the stake. The bond is
              posted once the send confirms.
            </p>
            <label className="text-xs font-medium text-purple-200" htmlFor="stake-amount">
              Amount to stake (SKL)
            </label>
            <input
              id="stake-amount"
              className="input"
              inputMode="decimal"
              placeholder="Amount (SKL)"
              value={stakeAmount}
              onChange={(e) => setStakeAmount(e.target.value)}
              disabled={staking}
            />
            <input
              type="password"
              className="input"
              placeholder="Wallet password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={staking}
              autoComplete="current-password"
            />
            {error && <p className="text-xs text-red-300">{error}</p>}
            {lastOutcome && (
              <p className="text-xs text-emerald-200">
                Stake sent (slot {lastOutcome.slot}, funding{" "}
                <span className="font-mono">{lastOutcome.funding_tx}</span>).
                Its bond is posted once the send confirms.
              </p>
            )}
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={!canStake}
              onClick={() => void onStake()}
            >
              {staking ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Staking…
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" />
                  Stake
                </>
              )}
            </button>
          </>
        )}
      </div>

      {stakerActive && <StakeActions />}
      {walletOpen && (
        // Keyed on staker-hood so activation (or a reopen that clears a
        // phantom slot) reads again at once instead of at the next refresh.
        <YourStakePanel
          key={status?.staking_enabled ? "staker" : "not-staker"}
          refreshKey={health}
        />
      )}

      <ShardCoverageGallery asSection />

      {/* Network stats */}
      {health && (
        <div className="card">
          <div className="mb-4 flex items-center gap-2">
            <Coins className="h-4 w-4 text-gold-400" />
            <h2 className="text-sm font-semibold text-purple-200">
              Network stats
            </h2>
          </div>
          <p className="mb-4 text-xs text-purple-300">
            Network-wide daemon metrics, not your personal yield.
          </p>
          <div className="grid grid-cols-1 gap-4">
            <EmissionGauge
              value={emSharePct}
              label="Emission Share"
              display={formatPercent(health.stake_share)}
            />
          </div>
        </div>
      )}

      {!health && (
        <p className="text-center text-xs text-purple-300">
          Connect to a daemon to see network staking stats
        </p>
      )}

      <div className="rounded-xl border border-purple-600/30 bg-purple-900/40 p-4">
        <div className="flex items-start gap-3">
          <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-purple-300" />
          <div>
            <p className="text-sm font-semibold text-purple-100">
              Operator notes
            </p>
            <p className="mt-1 text-xs leading-relaxed text-purple-200/80">
              Do not batch stakes on a shared schedule. Collateral release
              uses a multi-epoch cooldown. Full guidance: shekyl-core{" "}
              <span className="font-mono text-purple-100">
                STAKER_OPERATOR_GUIDE.md
              </span>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
