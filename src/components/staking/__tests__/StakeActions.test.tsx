import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { rejected } from "../../../test/tauri";
import StakeActions from "../StakeActions";
import WIRE from "../../../test/stakeWire.json";

type Handler = (args?: Record<string, unknown>) => unknown;

function route(handlers: Record<string, Handler>) {
  vi.mocked(invoke).mockImplementation((cmd, args) => {
    const handler = handlers[cmd];
    if (!handler) return Promise.reject(new Error(`unrouted invoke ${String(cmd)}`));
    // A handler fails a command with rejected(...); a throw becomes a
    // rejection too, as in an async function.
    return new Promise((resolve) => resolve(handler(args as Record<string, unknown>)));
  });
}

const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === cmd);

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("StakeActions collect", () => {
  it("says nothing remains only when the pass finished the lane", async () => {
    const user = userEvent.setup();
    const cases: Array<{ result: unknown; text: string }> = [
      { result: { status: "NOTHING_LEFT" }, text: "Nothing left to collect." },
      {
        result: {
          status: "SWEPT",
          tx_hash: "ab",
          swept: "1",
          remainder: "0",
          another_pool_remains: true,
        },
        text: "Released funds from another stake still remain.",
      },
      {
        result: {
          status: "SWEPT",
          tx_hash: "ab",
          swept: "1",
          remainder: "5",
          another_pool_remains: false,
        },
        text: "Some funds are not spendable yet.",
      },
      {
        result: {
          status: "SWEPT",
          tx_hash: "ab",
          swept: "1",
          remainder: "0",
          another_pool_remains: false,
        },
        text: "nothing further remains.",
      },
    ];
    for (const item of cases) {
      route({ collect_unstaked: () => item.result });
      const view = render(<StakeActions />);
      await user.click(screen.getByRole("button", { name: "Collect" }));
      expect(await screen.findByText(new RegExp(item.text))).toBeInTheDocument();
      view.unmount();
    }
  });

  /**
   * The wallet claims, then collects, by itself. The page shows the
   * contract sentence and the one next step, as a wait.
   * Red edit: replace the sentence, or paint the wait as a fault or a finished collect.
   */
  it("shows the contract's collect sentence as a wait", async () => {
    const user = userEvent.setup();
    const sentence =
      "the last rewards are still being claimed — the wallet returns them with the collateral once they confirm";
    let refusal: { code: string; message?: string } = { code: "COLLECT_CLAIMS_OWED", message: sentence };
    route({ collect_unstaked: () => rejected(refusal) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const note = await screen.findByText(/last rewards are still being claimed/);
    expect(note).toHaveTextContent(sentence);
    expect(note).toHaveTextContent("Keep it open; there is no need to collect again.");
    expect(note).toHaveClass("text-purple-200");
    expect(note).not.toHaveClass("text-red-300");
    expect(note).not.toHaveClass("text-emerald-200");

    // Any other refusal is still a fault.
    refusal = { code: "COLLECT_DUST_REMAINDER", message: "too small to move" };
    await user.click(screen.getByRole("button", { name: "Collect" }));
    expect(await screen.findByText("too small to move")).toHaveClass("text-red-300");
    expect(screen.queryByText(/last rewards are still being claimed/)).not.toBeInTheDocument();
  });

  /**
   * The code alone is not the sentence. With no contract sentence the
   * page has nothing of the contract's to show, so the refusal stays a fault.
   * Red edit: invent a wait sentence for a code with no message.
   */
  it("keeps a collect wait with no sentence as a fault", async () => {
    const user = userEvent.setup();
    route({ collect_unstaked: () => rejected({ code: "COLLECT_CLAIMS_OWED" }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const note = await screen.findByText(/COLLECT_CLAIMS_OWED/);
    expect(note).toHaveClass("text-red-300");
    expect(screen.queryByText(/Keep it open/)).not.toBeInTheDocument();
  });
});

/**
 * A Return or Collect the node has only queued is never called sent
 * (core #1944). It shows as a wait, and says what the wallet does and only
 * while it is open. Red edit: give `QUEUED` the sent text, or the finished tone.
 */
describe("StakeActions queued by the node", () => {
  const expectQueued = (note: HTMLElement) => {
    expect(note).toHaveTextContent("It will check it once it has caught up or is free");
    expect(note).toHaveTextContent("While this wallet is open, it offers the same transaction");
    expect(note).toHaveTextContent("If the network never takes it, the funds become free to move again.");
    expect(note).not.toHaveTextContent(/\bsent\b|broadcast/i);
    expect(note).toHaveClass("text-purple-200");
  };

  it("a queued return reads as delivered, and a sent one as sent", async () => {
    const user = userEvent.setup();
    let verdict = "QUEUED";
    route({ drain: () => ({ tx_hash: "ab", verdict }) });
    render(<StakeActions />);
    await user.type(screen.getByLabelText("Amount to return (SKL)"), "1");
    await user.click(screen.getByRole("button", { name: "Return" }));
    expectQueued(await screen.findByText(/^Return delivered to your node \(ab\)\./));

    verdict = "BROADCAST";
    await user.type(screen.getByLabelText("Amount to return (SKL)"), "1");
    await user.click(screen.getByRole("button", { name: "Return" }));
    expect(await screen.findByText(/^Return sent \(ab\)\./)).toHaveClass("text-emerald-200");
  });

  it("a queued collect reads as delivered, and still says what remains", async () => {
    const user = userEvent.setup();
    let another = false;
    route({
      collect_unstaked: () => ({
        status: "QUEUED",
        tx_hash: "ab",
        swept: "1",
        remainder: "0",
        another_pool_remains: another,
      }),
    });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const note = await screen.findByText(/^Collection delivered to your node \(ab\)\./);
    expectQueued(note);
    expect(note).not.toHaveTextContent("Collect again");

    another = true;
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const more = await screen.findByText(/Released funds from another stake still remain/);
    expectQueued(more);
    expect(more).toHaveTextContent("Collect again after this confirms.");
  });
});

describe("StakeActions unstake", () => {
  it("says a stake not yet sent was withdrawn, with no transaction", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "WITHDRAWN" }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    expect(await screen.findByText(/bond had not been posted yet, so it was withdrawn/)).toBeInTheDocument();
  });

  /**
   * A stopped stake sends nothing: the release comes when its cooldown ends
   * (`SINGLE_STAKE_ENTRY.md` SV-Q5). Red edit: describe a posted release.
   */
  it("says a stopped stake is released by the wallet when its cooldown ends", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "STOPPED", onion_down: true }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    const note = await screen.findByText(/stopped and will not be served again/);
    expect(note).toHaveTextContent("releases it when its cooldown ends, then brings the funds back by itself");
    expect(note).toHaveTextContent("It can do that only while it is open.");
    expect(note).toHaveClass("text-emerald-200");
    expect(note).not.toHaveTextContent("going offline");
  });

  /** The confirmation is where the person decides, so it carries the same condition. */
  it("says on the confirmation that the return runs only while the wallet is open", async () => {
    const user = userEvent.setup();
    route({});
    render(<StakeActions />);
    expect(screen.getByText(/Unstake stops your stake for good/)).toHaveTextContent(
      "It can do that only while it is open.",
    );
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    const confirm = await screen.findByText(/stops this stake for good/);
    expect(confirm).toHaveTextContent("It can do that only while it is open.");
  });

  it("says when a stopped stake had not finished going offline", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "STOPPED", onion_down: false }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    expect(await screen.findByText(/had not finished going offline/)).toBeInTheDocument();
  });

  /**
   * An unfunded stake is cancelled, not unstaked. Red edit: say the fee rose,
   * which is the stake copy.
   */
  it("names cancel when the stake has not been paid for, and keeps other sentences", async () => {
    const user = userEvent.setup();
    const unstake = vi.fn(() =>
      rejected({
        code: "STAKE_STAGE_MISMATCH",
        message: "the stake has not been funded yet, so there is nothing to release; cancel it instead",
        data: WIRE.stage_mismatch.not_funded,
      }),
    );
    route({ unstake });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    const notice = await screen.findByText(/Cancel it under Your stake/);
    expect(notice).not.toHaveTextContent(/nothing to unstake/);

    unstake.mockImplementation(() =>
      rejected({
        code: "STAKE_AMOUNT_CANNOT_BOND",
        message: "the wallet's sentence",
        data: { required: "7000000000", shortfall: "1000000000" },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    expect(await screen.findByText("the wallet's sentence")).toBeInTheDocument();
    expect(screen.queryByText(/network fee rose/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cancel it under Your stake/)).not.toBeInTheDocument();

    unstake.mockImplementation(() =>
      rejected({
        code: "STAKE_STAGE_MISMATCH",
        message: "the wallet's sentence",
        data: WIRE.stage_mismatch.none_open,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    const idle = await screen.findByText(/Nothing is in progress on a stake/);
    expect(idle).not.toHaveTextContent(/waiting to be paid for/);
  });

  /** Unstaking is permanent, so keeping the stake asks the wallet nothing. */
  it("sends nothing when the user keeps the stake", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "WITHDRAWN" }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Keep stake" }));
    expect(calls("unstake")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Unstake" })).toBeInTheDocument();
  });
});
