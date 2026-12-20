import { formatSklExact } from "../../lib/format";
import { stakeCost } from "../../lib/stakeCost";
import type { StakeQuote } from "../../types/staking";

/**
 * What a stake takes from the balance in one figure, then which part comes
 * back and which is spent (Rick, 2026-12-20). The figure is a floor: the
 * funding fee is the least a send of one coin pays, and a privacy amount is
 * taken on top. The four fees have names only inside the line that opens.
 */
export default function StakeCostSummary({ quote }: { quote: StakeQuote }) {
  const cost = stakeCost(quote);
  const fees: [string, string][] = [
    ["Sending the money to the stake", quote.funding_fee],
    ["Posting the bond", quote.post_fee],
    ["Releasing the bond when you stop", quote.release_fee],
    ["Collecting the money back", quote.collect_fee],
  ];
  return (
    <div className="space-y-2 text-purple-200">
      <p className="text-sm font-semibold text-white">
        Takes at least {formatSklExact(cost.taken)} SKL from your balance
      </p>
      <p>It is sent once all of those shards are on this computer. Until then you can cancel, and nothing is spent.</p>
      <p>
        <strong className="text-purple-100">Bond {formatSklExact(cost.bond)} SKL:</strong> comes back when you stop, with
        any rewards.
      </p>
      <details>
        <summary className="cursor-pointer">
          <strong className="text-purple-100">Fees about {formatSklExact(cost.fees)} SKL:</strong> not returned.
        </summary>
        <dl className="mt-2 space-y-1 pl-4">
          {fees.map(([name, fee]) => (
            <div key={name} className="flex justify-between gap-4">
              <dt>{name}</dt>
              <dd className="font-mono">{formatSklExact(fee)} SKL</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 pl-4">
          These are at today&apos;s rate. The first is more if it takes several of your coins. The stake carries the other
          three, and what they do not use comes back with the bond.
        </p>
      </details>
      {cost.leftOver > 0n && (
        <p>
          <strong className="text-purple-100">Left over {formatSklExact(cost.leftOver)} SKL:</strong> stays in the stake
          for later fees. What they do not use comes back with the bond.
        </p>
      )}
      <p>
        A privacy amount of up to {formatSklExact(quote.padding_max)} SKL, drawn at random, is taken on top. It comes back
        with the bond.
      </p>
    </div>
  );
}
