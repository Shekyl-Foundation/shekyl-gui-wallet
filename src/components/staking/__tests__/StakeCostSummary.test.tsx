import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { stakeCost } from "../../../lib/stakeCost";
import WIRE from "../../../test/stakeWire.json";
import type { StakeQuote } from "../../../types/staking";
import StakeCostSummary from "../StakeCostSummary";

const QUOTE: StakeQuote = WIRE.quote;

describe("StakeCostSummary", () => {
  /** Red edit: leave the funding send's fee out of the headline, or fold the fees into the bond. */
  it("has a headline that its parts add up to", () => {
    for (const amount of [QUOTE.amount, "9600000001"]) {
      const cost = stakeCost({ ...QUOTE, amount });
      expect(cost.bond + cost.fees + cost.leftOver).toBe(cost.taken);
      expect(cost.taken).toBe(BigInt(amount) + BigInt(QUOTE.funding_fee));
    }
    expect(stakeCost(QUOTE)).toEqual({ taken: 8_610_000_000n, bond: 1_500_000_000n, fees: 7_110_000_000n, leftOver: 0n });
  });

  /** The fees have names only once the person asks. Red edit: render the list open. */
  it("names the four fees behind the fees line", async () => {
    const user = userEvent.setup();
    render(<StakeCostSummary quote={QUOTE} />);
    const names = ["Sending the money to the stake", "Posting the bond", "Releasing the bond when you stop", "Collecting the money back"];
    for (const name of names) expect(screen.getByText(name)).not.toBeVisible();
    await user.click(screen.getByText(/not returned/));
    for (const [i, fee] of ["0.01 SKL", "0.4 SKL", "4.1 SKL", "2.6 SKL"].entries()) {
      expect(screen.getByText(names[i])).toBeVisible();
      expect(screen.getByText(names[i]).nextSibling).toHaveTextContent(fee);
    }
    expect(screen.getByText(/Takes at least 8\.61 SKL from your balance/)).toBeInTheDocument();
    expect(screen.getByText(/at today's rate\. The first is more if it takes several of your coins/)).toBeVisible();
  });

  /** An amount the person typed can be more than the shards need. Red edit: drop the line. */
  it("says what is left over, and nothing when nothing is", () => {
    const view = render(<StakeCostSummary quote={{ ...QUOTE, amount: "9600000001" }} />);
    expect(view.container).toHaveTextContent(/Left over 1\.000000001 SKL: stays in the stake for later fees/);
    view.rerender(<StakeCostSummary quote={QUOTE} />);
    expect(view.container).not.toHaveTextContent(/Left over/);
  });
});
