import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import TransactionHistory, { type HistoryQuery } from "../TransactionHistory";
import { rejected } from "../../../test/tauri";

const ALL: HistoryQuery = {
  direction: undefined,
  state: undefined,
  sinceHeight: undefined,
  attribution: undefined,
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TransactionHistory", () => {
  /**
   * A send that ended without reaching the chain says so on its row, in the
   * CLI's words, not only on hover: the user has to act on it. So does a send
   * the wallet can no longer see, and its line never says the recipient was
   * not paid or to send again. A pending send shows no such line. Red edits:
   * drop the row's line, and every notice row fails; restore the old DROPPED
   * words ("spendable again"), and it fails; give UNWATCHED the DROPPED words,
   * and it fails.
   */
  it("says on the row that a failed or dropped send is over and unpaid, and that an unwatched one may have paid", async () => {
    const send = (id: string, state: "FAILED" | "DROPPED" | "UNWATCHED" | "PENDING") => ({
      id,
      tx_hash: id.repeat(64).slice(0, 64),
      amount: "1000000000",
      fee: "10000",
      direction: "OUTGOING" as const,
      state,
    });
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_transfers"
        ? Promise.resolve({
            transfers: [send("a", "FAILED"), send("b", "DROPPED"), send("d", "UNWATCHED"), send("c", "PENDING")],
          })
        : Promise.resolve(null),
    );
    render(<TransactionHistory query={ALL} onLookup={() => {}} />);
    const lines = await screen.findAllByTestId("row-notice");
    expect(lines.map((line) => line.textContent)).toEqual([
      "The network refused this send, so it never reached the chain. The recipient was not paid by it, and none of your balance is held for it. Send it again if you still mean to pay.",
      "This send never reached the chain and now never will. The recipient was not paid by it, and none of your balance is held for it any more. Send it again if you still mean to pay.",
      "This wallet can no longer see the coins this send spent, so it cannot tell whether the send reached the chain. It may have paid the recipient. Ask the recipient before you pay again. None of your balance is held for it.",
    ]);
    expect(lines[2].textContent).not.toMatch(/never reached the chain|was not paid|Send it again/);
    expect(screen.queryByText(/spendable again/i)).not.toBeInTheDocument();
  });

  /**
   * A read slower than the beat is still shown, and no read is asked for
   * while one is in flight (Copilot on GUI #130). Red edit: read on a fixed
   * `setInterval` with the numbering kept: each slow answer is numbered out
   * by the read begun behind it, and the list never leaves "Loading".
   */
  it("shows a read slower than its beat, and never reads over one in flight", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_transfers"
        ? new Promise((done) => setTimeout(() => done({ transfers: [] }), 20_000))
        : Promise.resolve(null),
    );
    render(<TransactionHistory query={ALL} onLookup={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_transfers")).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByText("No transactions yet")).toBeInTheDocument();
  });

  /**
   * A history read refused because the wallet is behind the node says the
   * wallet is catching up, never "No transactions yet" and never a fault.
   * Red edit: drop the catching-up arm, and the refusal reads as a fault.
   */
  it("shows a wallet catching up, not an empty or failed history", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_transfers"
        ? rejected({
            code: "WALLET_BEHIND",
            message: "syncing: 1200 blocks behind",
            data: { wallet_height: 100, daemon_height: 1300, blocks_behind: 1200 },
          })
        : Promise.resolve(null),
    );
    render(<TransactionHistory query={ALL} onLookup={() => {}} />);
    expect(await screen.findByTestId("catching-up")).toHaveTextContent("1,200 blocks to go");
    expect(screen.queryByText("No transactions yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  /**
   * A refused history says why, in the refusal's own sentence: a contract
   * refusal carries a code beside it, the wallet's own read failure does
   * not. Red edit: require the code in `loadErrorMessage`, and the second
   * reason is lost.
   */
  it.each([
    { code: "DAEMON_UNREACHABLE", message: "The node did not answer. Start it and try again." },
    { message: "The wallet's history could not be read." },
  ])("says why a history was refused: $message", async (refusal) => {
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_transfers" ? rejected(refusal) : Promise.resolve(null),
    );
    render(<TransactionHistory query={ALL} onLookup={() => {}} />);
    expect(await screen.findByText(refusal.message)).toBeInTheDocument();
    expect(screen.queryByText(/Could not load transactions/)).not.toBeInTheDocument();
  });
});
