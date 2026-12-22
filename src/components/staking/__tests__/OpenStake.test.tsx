import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import YourStakePanel from "../YourStakePanel";
import { DaemonContext, type DaemonState } from "../../../context/daemonState";
import WIRE from "../../../test/stakeWire.json";
import { answering, rejected, settle } from "../../../test/tauri";
import type { StakingView } from "../../../types/daemon";

const daemon = {
  health: { height: 1_000, synchronized: true, block_spacing: 120 },
  status: { synced: true },
} as unknown as DaemonState;

/** A wallet whose one stake is in `state`, or that has none. */
function viewOf(state: string | null): StakingView {
  return {
    staking_enabled: false,
    bonded_principal_confirmed: "0",
    bonded_principal_pending: "0",
    rewards_received_unspent: "0",
    staked_outputs: [],
    pscan_synced_height: null,
    recovery_pending_reopen: false,
    in_flight:
      state === null
        ? []
        : [
            {
              kind: "stake",
              state,
              dispatched_at_height: null,
              attempts: 0,
              funds_return_at: null,
              reason: "The wallet's own sentence.",
              reserved: "0",
            },
          ],
    outcomes: [],
  };
}

/** Answers the panel's commands; `view` is read afresh on every call. */
function wallet(view: () => unknown, answers: Record<string, () => unknown> = {}) {
  const asked: Array<[string, unknown]> = [];
  vi.mocked(invoke).mockImplementation(
    answering((cmd: string, args?: unknown) => {
      if (cmd === "get_chain_constants") return { coinbase_lock_window: 60, block_spacing: 120 };
      if (cmd === "get_staking_view") return view();
      asked.push([cmd, args]);
      return (answers[cmd] ?? (() => rejected(`unexpected command ${cmd}`)))();
    }),
  );
  return asked;
}

const panel = (props: { hasStakeEngine?: boolean; refreshKey?: unknown } = {}) => (
  <DaemonContext.Provider value={daemon}>
    <YourStakePanel {...props} />
  </DaemonContext.Provider>
);
const cancel = () => screen.findByRole("button", { name: "Cancel this stake" });

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("a stake that waits to be paid for", () => {
  // Red edit: leave out the read after a cancel, and the row stays.
  it("shows what it waits for while its shards are fetched, and cancels it", async () => {
    const user = userEvent.setup();
    let state: string | null = "gathering";
    const asked = wallet(() => viewOf(state), {
      stake_cancel: () => {
        state = null;
        return null;
      },
    });
    render(panel());
    expect(await screen.findByText(/fetching its shards, nothing sent yet/)).toBeInTheDocument();
    expect(screen.getByText("The wallet's own sentence.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the terms" })).not.toBeInTheDocument();
    await user.click(await cancel());
    await waitFor(() => expect(screen.queryByText(/fetching its shards/)).not.toBeInTheDocument());
    expect(asked).toEqual([["stake_cancel", undefined]]);
  });

  // Red edit: agree without showing the terms, or agree to another amount.
  it("shows the terms again before it asks, and agrees to the amount shown", async () => {
    const user = userEvent.setup();
    let state = "ready";
    const asked = wallet(() => viewOf(state), {
      stake_quote: () => WIRE.quote,
      stake_confirm: () => {
        state = "pending";
        return null;
      },
    });
    render(panel());
    expect(await screen.findByText(/needs your agreement/)).toBeInTheDocument();
    // The engine sentence says "confirm it". This row's button is the agreement.
    expect(screen.queryByText("The wallet's own sentence.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay for this stake" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "See the terms" }));
    const terms = await screen.findByRole("region", { name: "The terms of this stake" });
    expect(terms).toHaveTextContent(/Takes at least 8\.61 SKL from your balance/);
    expect(within(terms).queryByLabelText("Wallet password")).not.toBeInTheDocument();
    await user.click(within(terms).getByRole("button", { name: "Pay for this stake" }));
    expect(await screen.findByText(/SKL committed, bond not posted yet/)).toBeInTheDocument();
    expect(asked).toEqual([
      ["stake_quote", { choice: WIRE.waiting_choice }],
      ["stake_confirm", { amount: WIRE.quote.amount }],
    ]);
  });

  // Red edit: say "Nothing is set aside for it" of a stake just agreed to.
  it.each(["gathering", "ready", "pending"])("does not say a stake that is %s sets nothing aside", async (state) => {
    wallet(() => viewOf(state));
    render(panel());
    expect(await screen.findByText(/^Stake — /)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is set aside/)).not.toBeInTheDocument();
  });

  // Red edit: keep the old terms, and the person agrees into the same refusal.
  it("puts the terms away when the fee rose under them", async () => {
    const user = userEvent.setup();
    wallet(() => viewOf("ready"), {
      stake_quote: () => WIRE.quote,
      stake_confirm: () =>
        rejected({
          code: "STAKE_AMOUNT_CANNOT_BOND",
          message: "atomic units",
          data: { required: "7000000000", shortfall: "1000000000" },
        }),
    });
    render(panel());
    await user.click(await screen.findByRole("button", { name: "See the terms" }));
    await user.click(await screen.findByRole("button", { name: "Pay for this stake" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/now needs 7 SKL/);
    expect(screen.getByRole("button", { name: "See the terms" })).toBeEnabled();
  });

  // Red edit: keep "Pay for this stake" and say the stake cannot be cancelled.
  it("names unstake when paying is refused because the stake is already committed", async () => {
    const user = userEvent.setup();
    wallet(() => viewOf("ready"), {
      stake_quote: () => WIRE.quote,
      stake_confirm: () =>
        rejected({
          code: "STAKE_STAGE_MISMATCH",
          message: "stage",
          data: WIRE.stage_mismatch.funded,
        }),
    });
    render(panel());
    await user.click(await screen.findByRole("button", { name: "See the terms" }));
    await user.click(await screen.findByRole("button", { name: "Pay for this stake" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unstake withdraws it/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/cannot be cancelled/);
    expect(screen.queryByRole("button", { name: "Pay for this stake" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See the terms" })).toBeEnabled();
  });

  // Red edit: keep the old terms on the page, to be agreed to again.
  it("puts the terms away when another stake took this one's place", async () => {
    const user = userEvent.setup();
    wallet(() => viewOf("ready"), {
      stake_quote: () => WIRE.quote,
      stake_confirm: () => rejected({ code: WIRE.superseded, message: "look again", data: null }),
    });
    render(panel());
    await user.click(await screen.findByRole("button", { name: "See the terms" }));
    await user.click(await screen.findByRole("button", { name: "Pay for this stake" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/was replaced/);
    expect(screen.queryByRole("button", { name: "Pay for this stake" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See the terms" })).toBeEnabled();
  });

  // Red edit: keep the terms when the stake has moved on, or do not read
  // again, and "Pay for this stake" stays for a stake that no longer asks.
  it("puts the terms away and reads again when the stake has moved on", async () => {
    const user = userEvent.setup();
    let state = "ready";
    wallet(() => viewOf(state), {
      stake_quote: () => WIRE.quote,
      stake_confirm: () => {
        state = "pending";
        return rejected({ code: "STAKE_STAGE_MISMATCH", message: "stage", data: WIRE.stage_mismatch.funded });
      },
    });
    render(panel());
    await user.click(await screen.findByRole("button", { name: "See the terms" }));
    await user.click(await screen.findByRole("button", { name: "Pay for this stake" }));
    expect(await screen.findByText(/SKL committed, bond not posted yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay for this stake" })).not.toBeInTheDocument();
    expect(screen.queryByText(/needs your agreement/)).not.toBeInTheDocument();
  });

  /**
   * A read that began before a cancel can land after it, before its effect
   * is cleaned up. Red edit: let it through, and the cancelled stake comes
   * back with its cancel button while the success sentence goes.
   */
  it("drops a read that began before the cancel", async () => {
    const user = userEvent.setup();
    let read: () => unknown = () => viewOf("ready");
    let land: (view: unknown) => void = () => {};
    wallet(() => read(), {
      stake_cancel: () => {
        read = () => new Promise(() => {});
        // The older read answers once the cancel has been taken in.
        void Promise.resolve()
          .then(() => undefined)
          .then(() => land(viewOf("ready")));
        return null;
      },
    });
    const { rerender } = render(panel());
    const button = await cancel();
    read = () =>
      new Promise((resolve) => {
        land = resolve;
      });
    rerender(panel({ refreshKey: 1 }));
    await user.click(button);
    expect(await screen.findByText("The stake was cancelled. Nothing was sent.")).toBeInTheDocument();
    await settle();
    expect(screen.getByText("The stake was cancelled. Nothing was sent.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
    expect(screen.queryByText(/needs your agreement/)).not.toBeInTheDocument();
  });

  // The other posture never earns and holds every shard. Red edit: show it
  // the market's terms.
  it("does not ask for agreement to a stake that keeps every shard", async () => {
    const user = userEvent.setup();
    wallet(() => viewOf("ready"), {
      stake_quote: () => ({ ...WIRE.quote, posture: "support_complete_tree", shard: [] }),
    });
    render(panel());
    await user.click(await screen.findByRole("button", { name: "See the terms" }));
    expect(await screen.findByText(/keeps every shard there is.*never earns/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay for this stake" })).not.toBeInTheDocument();
    expect(await cancel()).toBeEnabled();
  });

  // Cancelling asks the node nothing. Red edit: show the button only in a row.
  it("can still be cancelled while the node is away", async () => {
    const behind = () => rejected({ code: "DAEMON_SYNCING", message: "syncing" });
    let read: () => unknown = behind;
    wallet(() => read());
    const { rerender } = render(panel({ hasStakeEngine: true }));
    expect(await cancel()).toBeEnabled();
    expect(screen.getByText("If a stake has not been paid for yet, it can be cancelled now.")).toBeInTheDocument();
    expect(screen.queryByText("A stake that has not been paid for yet can be cancelled now.")).not.toBeInTheDocument();

    read = () => viewOf(null);
    rerender(panel({ hasStakeEngine: true, refreshKey: 1 }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument());
    // The last read that answered said none waits.
    read = behind;
    rerender(panel({ hasStakeEngine: true, refreshKey: 2 }));
    expect(await screen.findByTestId("catching-up")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
  });

  // Red edit: say a stake is waiting before any read has answered.
  it("says a stake is waiting once a read has shown one, and the next read fails", async () => {
    let read: () => unknown = () => viewOf("gathering");
    wallet(() => read());
    const { rerender } = render(panel({ hasStakeEngine: true }));
    expect(await screen.findByText(/fetching its shards, nothing sent yet/)).toBeInTheDocument();
    expect(screen.getByText("The wallet's own sentence.")).toBeInTheDocument();

    read = () => rejected({ code: "DAEMON_UNREACHABLE", message: "no answer" });
    rerender(panel({ hasStakeEngine: true, refreshKey: 1 }));
    expect(await screen.findByText("A stake that has not been paid for yet can be cancelled now.")).toBeInTheDocument();
    expect(screen.queryByText("If a stake has not been paid for yet, it can be cancelled now.")).not.toBeInTheDocument();
    expect(await cancel()).toBeEnabled();
  });

  /**
   * The read after a cancel can sit unanswered. Red edit: keep the old row's
   * cancel button until that read comes back.
   */
  it("says the cancel worked while the next read has not answered", async () => {
    const user = userEvent.setup();
    let answered = false;
    const asked = wallet(
      () => {
        if (answered) return new Promise(() => {});
        return viewOf("ready");
      },
      {
        stake_cancel: () => {
          answered = true;
          return null;
        },
      },
    );
    render(panel());
    await user.click(await cancel());
    expect(await screen.findByText("The stake was cancelled. Nothing was sent.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
    expect(screen.queryByText(/needs your agreement/)).not.toBeInTheDocument();
    expect(asked).toEqual([["stake_cancel", undefined]]);
  });

  // Red edit: leave the page as it was, and the button asks again.
  it("says the cancel worked while the node is away", async () => {
    const user = userEvent.setup();
    let read: () => unknown = () => viewOf("ready");
    wallet(() => read(), { stake_cancel: () => null });
    const { rerender } = render(panel());
    const button = await cancel();
    read = () => rejected({ code: "DAEMON_UNREACHABLE", message: "no answer" });
    await user.click(button);
    expect(await screen.findByText("The stake was cancelled. Nothing was sent.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
    // The next read that answers says it in the list of ended stakes.
    read = () => viewOf(null);
    rerender(panel({ refreshKey: 1 }));
    await waitFor(() => expect(screen.queryByText(/The stake was cancelled/)).not.toBeInTheDocument());
  });

  it("offers no cancelling to a wallet that has never staked", async () => {
    wallet(() => rejected({ code: "DAEMON_SYNCING", message: "syncing" }));
    render(panel());
    expect(await screen.findByTestId("catching-up")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
  });
});
