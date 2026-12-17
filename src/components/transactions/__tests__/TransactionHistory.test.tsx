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
   * A wallet whose scans are failing is refused with what failed, in the
   * contract's words, and the page shows them. Red edit: read only text and
   * `Error`s in `loadErrorMessage`, and the reason is lost.
   */
  it("says the contract's reason for a refused history", async () => {
    const message = "The node did not answer. Start it and try again.";
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_transfers" ? rejected({ code: "DAEMON_UNREACHABLE", message }) : Promise.resolve(null),
    );
    render(<TransactionHistory query={ALL} onLookup={() => {}} />);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/Could not load transactions/)).not.toBeInTheDocument();
  });
});
