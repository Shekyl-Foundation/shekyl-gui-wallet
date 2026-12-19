import { useState, type ReactNode } from "react";
import { Loader2, Lock } from "lucide-react";
import { blocksAsTime, formatSklExact } from "../../lib/format";
import { blockWithWait, type ChainClock } from "../../lib/stakeRefusal";
import { formatGigabytes } from "../../lib/storage";
import type { StakeQuote } from "../../types/staking";

/** "1 shard", "8 shards". */
function shardCount(n: number): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "shard" : "shards"}`;
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-semibold text-purple-100">{name}</dt>
      <dd className="mt-0.5 text-purple-200">{children}</dd>
    </div>
  );
}

/**
 * What a stake commits the person to, and the agreement to it
 * (shekyl-core `MARKET_STAKE_ENTRY.md` SL-D10). Every figure is the quote's;
 * nothing here is priced by the page. The stake that follows is on these
 * shards at this amount.
 */
export default function StakeTerms({
  quote,
  clock,
  staking,
  onStake,
  onBack,
}: {
  quote: StakeQuote;
  clock: ChainClock;
  staking: boolean;
  onStake: (password: string) => void;
  onBack: () => void;
}) {
  const [password, setPassword] = useState("");
  const epochs = (n: number) => {
    const named = `${n.toLocaleString("en-US")} ${n === 1 ? "epoch" : "epochs"}`;
    return clock.blockSpacing === null
      ? named
      : `${named} (about ${blocksAsTime(n * quote.epoch_blocks, clock.blockSpacing)})`;
  };
  return (
    <section
      aria-label="The terms of this stake"
      className="space-y-4 rounded-lg border border-gold-500/30 bg-purple-950/40 p-4 text-xs leading-relaxed"
    >
      <h3 className="text-sm font-semibold text-gold-400">Before you stake</h3>
      <dl className="space-y-3">
        <Term name="Disk space">
          {formatGigabytes(quote.storage_bytes)} on this computer for as long as you stake.
          <details className="mt-1">
            <summary className="cursor-pointer">{shardCount(quote.shard_ids.length)}</summary>
            <span className="font-mono">{quote.shard_ids.join(", ")}</span>
          </details>
        </Term>
        <Term name="Bond">
          {formatSklExact(quote.bond)} SKL is locked. It comes back only after you unstake and a
          cooldown of {epochs(quote.cooldown_epochs)} has passed.
        </Term>
        <Term name="Fees">
          {formatSklExact(quote.post_fee)} SKL to post the bond, and {formatSklExact(quote.release_fee)} SKL
          to release it later, at today&apos;s rate.
        </Term>
        <Term name="Sent now">
          {formatSklExact(quote.amount)} SKL, plus a privacy amount between {formatSklExact(quote.cover_min)} and{" "}
          {formatSklExact(quote.cover_max)} SKL and the network fee of the send. The privacy amount is drawn at
          random. It stays yours inside the stake, as does anything the bond and the fees do not use.
        </Term>
        <Term name="Your duty">
          Keep this wallet open and online, so it can serve these shards over Tor. A shard that misses{" "}
          {quote.slash_missed_epochs} of its last {quote.slash_window_epochs} checked epochs loses its share of
          the bond.
        </Term>
        <Term name="Expected pay">
          {quote.expected_pay === null
            ? "Not known yet."
            : `About ${formatSklExact(quote.expected_pay)} SKL in ${epochs(1)}, if others' service stays as it is.`}
        </Term>
        {quote.admissible_height !== null && (
          <Term name="When the bond is posted">
            One of these shards has no price yet, so the bond cannot be posted before{" "}
            {blockWithWait(quote.admissible_height, clock)}. The wallet posts it some time after that.
          </Term>
        )}
        <Term name="Privacy">
          Like any send, this one also returns change to this wallet. Someone who can already link that change
          to you could connect it to the stake.
        </Term>
      </dl>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (password.length > 0 && !staking) onStake(password);
        }}
      >
        <input
          type="password"
          className="input"
          placeholder="Wallet password"
          aria-label="Wallet password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={staking}
          autoComplete="current-password"
        />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary flex-1" disabled={password.length === 0 || staking}>
            {staking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Staking…
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                Stake on these terms
              </>
            )}
          </button>
          <button type="button" className="btn btn-ghost" disabled={staking} onClick={onBack}>
            Back
          </button>
        </div>
      </form>
    </section>
  );
}
