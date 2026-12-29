import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { rejected } from "../../../test/tauri";
import { COLLECT_ASK, COLLECT_FUNDS_REMAIN } from "../../../lib/collectWords";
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
      { result: { status: "nothing-left" }, text: "Nothing left to collect." },
      {
        result: {
          status: "swept",
          tx_hash: "ab",
          swept: "1",
          another_pool_remains: true,
        },
        text: "This pass was sent.",
      },
      {
        result: {
          status: "swept",
          tx_hash: "ab",
          swept: "1",
          another_pool_remains: false,
        },
        text: "Collection sent. Once it confirms, nothing further remains.",
      },
    ];
    for (const item of cases) {
      route({ collect_unstaked: () => item.result });
      const view = render(<StakeActions />);
      await user.click(screen.getByRole("button", { name: "Collect" }));
      expect(await screen.findByText(item.text)).toBeInTheDocument();
      if (item.text === "This pass was sent.") {
        const pass = screen.getByText("This pass was sent.");
        const left = screen.getByText(COLLECT_FUNDS_REMAIN);
        expect(pass).not.toContainElement(left);
        expect(left).toHaveClass("text-emerald-200");
      } else {
        expect(screen.queryByText(COLLECT_FUNDS_REMAIN)).not.toBeInTheDocument();
      }
      view.unmount();
    }
  });

  /**
   * The catch is `fault` for every refusal, including a code the contract
   * has retired. Red edit: paint any of these as a wait, or drop its sentence.
   */
  it("shows a collect refusal as a fault with the contract sentence", async () => {
    const user = userEvent.setup();
    const refusals = [
      { code: "COLLECT_DUST_REMAINDER", message: "too small to move" },
      { code: "COLLECT_EXIT_MISSING", message: "nothing is ready to collect" },
      { code: "COLLECT_CLAIMS_OWED", message: "the last rewards are still being claimed" },
    ];
    for (const refusal of refusals) {
      route({ collect_unstaked: () => rejected(refusal) });
      const view = render(<StakeActions />);
      await user.click(screen.getByRole("button", { name: "Collect" }));
      const note = await screen.findByText(refusal.message);
      expect(note).toHaveClass("text-red-300");
      expect(note).not.toHaveClass("text-purple-200");
      view.unmount();
    }
  });
});

/**
 * A Collect the node has only queued is never called sent
 * (core #1944). It shows as a wait, and says what the wallet does and only
 * while it is open. Red edit: give `queued` the sent text, or the finished tone.
 */
describe("StakeActions queued by the node", () => {
  const expectQueued = (note: HTMLElement) => {
    expect(note).toHaveTextContent("It will check it once it has caught up or is free");
    expect(note).toHaveTextContent("While this wallet is open, it offers the same transaction");
    expect(note).toHaveTextContent("If the network never takes it, the funds become free to move again.");
    expect(note).not.toHaveTextContent(/\bsent\b|broadcast/i);
    expect(note).toHaveClass("text-purple-200");
  };

  it("a queued collect reads as delivered, and still says what remains", async () => {
    const user = userEvent.setup();
    let another = false;
    route({
      collect_unstaked: () => ({
        status: "queued",
        tx_hash: "ab",
        swept: "1",
        another_pool_remains: another,
      }),
    });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const note = await screen.findByText(/^Collection delivered to your node \(ab\)\./);
    expectQueued(note);
    expect(note).not.toHaveTextContent("collect again");
    expect(screen.queryByText(COLLECT_FUNDS_REMAIN)).not.toBeInTheDocument();

    another = true;
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const delivered = await screen.findByText(/^Collection delivered to your node \(ab\)\./);
    expectQueued(delivered);
    expect(delivered).not.toHaveTextContent("not collected yet");
    expect(screen.getByText(COLLECT_FUNDS_REMAIN)).toHaveClass("text-purple-200");
  });
});

describe("StakeActions unstake", () => {
  it("says a stake not yet sent was withdrawn, with no transaction", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "withdrawn" }) });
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
    route({ unstake: () => ({ verdict: "stopped", onion_down: true }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    const note = await screen.findByText(/stopped and will not be served again/);
    expect(note).toHaveTextContent("releases it when its cooldown ends, then brings the funds back by itself");
    expect(note).toHaveTextContent("It can do that only while it is open.");
    expect(note).toHaveClass("text-emerald-200");
    expect(note).not.toHaveTextContent("going offline");
  });

  /**
   * Collect is on the card, with the fact that the wallet also does it.
   * Red edit: drop that sentence from the card.
   */
  it("says on the card that the wallet also collects while it is open", () => {
    render(<StakeActions />);
    expect(screen.getByText(/Rewards stay with the stake/)).toHaveTextContent(COLLECT_ASK);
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
    route({ unstake: () => ({ verdict: "stopped", onion_down: false }) });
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
    route({ unstake: () => ({ verdict: "withdrawn" }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Keep stake" }));
    expect(calls("unstake")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Unstake" })).toBeInTheDocument();
  });
});
