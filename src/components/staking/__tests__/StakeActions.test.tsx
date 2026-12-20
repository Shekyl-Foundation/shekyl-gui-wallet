import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { rejected } from "../../../test/tauri";
import StakeActions from "../StakeActions";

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
   * The wallet claims, then collects, by itself, so this refusal is a wait.
   * Red edit: show it as the error it arrives as.
   */
  it("says the last rewards are being claimed, as a wait and not a failure", async () => {
    const user = userEvent.setup();
    let refusal = { code: "COLLECT_CLAIMS_OWED", message: "the contract's sentence" };
    route({ collect_unstaked: () => rejected(refusal) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Collect" }));
    const note = await screen.findByText(/last rewards are still being claimed/);
    expect(note).toHaveTextContent("brings them back with your bond by itself");
    expect(note).toHaveClass("text-emerald-200");
    expect(screen.queryByText("the contract's sentence")).not.toBeInTheDocument();

    // Any other refusal is still shown as one.
    refusal = { code: "COLLECT_DUST_REMAINDER", message: "too small to move" };
    await user.click(screen.getByRole("button", { name: "Collect" }));
    expect(await screen.findByText("too small to move")).toHaveClass("text-red-300");
    expect(screen.queryByText(/last rewards are still being claimed/)).not.toBeInTheDocument();
  });
});

describe("StakeActions unstake", () => {
  it("says a stake not yet sent was withdrawn, with no transaction", async () => {
    const user = userEvent.setup();
    route({ unstake: () => ({ verdict: "WITHDRAWN" }) });
    render(<StakeActions />);
    await user.click(screen.getByRole("button", { name: "Unstake" }));
    await user.click(screen.getByRole("button", { name: "Unstake permanently" }));
    expect(await screen.findByText(/had not been sent yet, so it was withdrawn/)).toBeInTheDocument();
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
