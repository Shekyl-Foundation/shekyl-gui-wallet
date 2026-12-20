import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import StakeActions from "../StakeActions";
import WIRE from "../../../test/stakeWire.json";
import { rejected } from "../../../test/tauri";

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
    expect(note).toHaveTextContent("releases it when its cooldown ends");
    expect(note).not.toHaveTextContent("going offline");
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
    expect(await screen.findByText(/Cancel it under Your stake/)).toBeInTheDocument();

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
