import { useState, type ReactNode } from "react";
import { Loader2, Lock } from "lucide-react";
import { blocksAsTime, formatSklExact } from "../../lib/format";
import { blockWithWait, type ChainClock } from "../../lib/stakeRefusal";
import { formatGigabytes } from "../../lib/storage";
import type { StakeQuote } from "../../types/staking";
import StakeCostSummary from "./StakeCostSummary";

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
 * nothing here is priced by the page. The stake is on these shards at this
 * amount.
 *
 * A new stake asks for the wallet password (`asksPassword`); agreeing to one
 * already saved does not, as the wallet contract asks for none. What is typed
 * is held here, so it goes when the terms do.
 */
export default function StakeTerms({
  quote,
  clock,
  agreeing,
  agree,
  asksPassword = false,
  onAgree,
  onBack,
}: {
  quote: StakeQuote;
  clock: ChainClock;
  /** The agreement is on its way. */
  agreeing: boolean;
  /** The words of the button that agrees. */
  agree: string;
  asksPassword?: boolean;
  /** `password` is empty unless `asksPassword`. */
  onAgree: (password: string) => void;
  onBack: () => void;
}) {
  const [password, setPassword] = useState("");
  const ready = (!asksPassword || password.length > 0) && !agreeing;
  const lasting = (named: string, blocks: number) =>
    clock.blockSpacing === null ? named : `${named} (about ${blocksAsTime(blocks, clock.blockSpacing)})`;
  return (
    <section
      aria-label="The terms of this stake"
      className="space-y-4 rounded-lg border border-gold-500/30 bg-purple-950/40 p-4 text-xs leading-relaxed"
    >
      <h3 className="text-sm font-semibold text-gold-400">Before you stake</h3>
      <StakeCostSummary quote={quote} />
      <dl className="space-y-3">
        <Term name="Disk space">
          {formatGigabytes(quote.archival_size)} on this computer for as long as you stake.
          <details className="mt-1">
            <summary className="cursor-pointer">{shardCount(quote.shard.length)}</summary>
            <span className="font-mono">{quote.shard.join(", ")}</span>
          </details>
        </Term>
        <Term name="When the bond comes back">
          After you unstake and a cooldown of{" "}
          {lasting(`${quote.cooldown_blocks.toLocaleString("en-US")} blocks`, quote.cooldown_blocks)} has passed, counted
          from the start of the last epoch you served.
        </Term>
        <Term name="Your duty">
          Keep this wallet open and online, so it can serve these shards over Tor. A shard that misses{" "}
          {quote.slash_failure_count} of its last {quote.slash_epoch_count} checked epochs loses its share of
          the bond.
        </Term>
        <Term name="Expected pay">
          {quote.profit === null
            ? "Not known yet."
            : `About ${formatSklExact(quote.profit)} SKL in ${lasting("1 epoch", quote.epoch_blocks)}, if others' service stays as it is.`}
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
          if (ready) onAgree(password);
        }}
      >
        {asksPassword && (
          <input
            type="password"
            className="input"
            placeholder="Wallet password"
            aria-label="Wallet password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={agreeing}
            autoComplete="current-password"
          />
        )}
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary flex-1" disabled={!ready}>
            {agreeing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
            {agree}
          </button>
          <button type="button" className="btn btn-ghost" disabled={agreeing} onClick={onBack}>
            Back
          </button>
        </div>
      </form>
    </section>
  );
}
