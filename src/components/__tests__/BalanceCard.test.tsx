import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import BalanceCard from "../BalanceCard";
import type { Balance } from "../../types/daemon";
import { rejected } from "../../test/tauri";

const FULL: Balance = {
  balance: "5200000000",
  spendable: "5000000000",
  syncing: "0",
  incoming: "200000000",
  incoming_wait: 4,
  outgoing: "0",
  unspendable: "0",
  staked: "1500000000",
  claimable_rewards: "9007199254740993",
};

const DASHES = 5; // the headline, two legs, two staking figures

/** Core's constants as `get_chain_constants` serves them: a 120-second block. */
const CONSTANTS = { coinbase_lock_window: 60, block_spacing: 120 };

function mockBalance(...reads: Array<Balance | Error | "hang">) {
  vi.mocked(invoke).mockImplementation((cmd: string) => {
    if (cmd === "get_chain_constants") return Promise.resolve(CONSTANTS);
    if (cmd !== "get_balance") return Promise.reject(new Error(`unexpected: ${cmd}`));
    const read = reads.length > 1 ? reads.shift()! : reads[0];
    if (read === "hang") return new Promise(() => {});
    return read instanceof Error ? Promise.reject(read) : Promise.resolve(read);
  });
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BalanceCard", () => {
  it("renders the contract's figures as SKL, exactly, each under its own label", async () => {
    mockBalance(FULL);
    render(<BalanceCard />);
    expect(await screen.findByText("5.200000 SKL")).toBeInTheDocument(); // the balance headline
    expect(screen.getByText("5.000000 SKL")).toBeInTheDocument(); // spendable
    expect(screen.getByText("0.200000 SKL")).toBeInTheDocument(); // incoming
    expect(await screen.findByTestId("incoming-wait")).toHaveTextContent(
      "first spendable in about 8 minutes",
    ); // 4 blocks of 120 s, as a time
    expect(screen.queryByText(/parked/i)).not.toBeInTheDocument();
    expect(screen.getByText("1.500000 SKL")).toBeInTheDocument();
    expect(screen.getByText("9007199.254740 SKL")).toBeInTheDocument();
    expect(screen.queryByTestId("syncing")).not.toBeInTheDocument();
    expect(screen.queryByTestId("unspendable")).not.toBeInTheDocument();
    expect(screen.queryByTestId("outgoing")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows money still syncing under Spendable, in the balance, only when there is some", async () => {
    // Rule 82: spendable money the wallet cannot spend yet moves to its own
    // figure, never out of the balance silently.
    mockBalance({ ...FULL, balance: "5500000000", spendable: "4700000000", syncing: "600000000" });
    render(<BalanceCard />);
    expect(await screen.findByText("5.500000 SKL")).toBeInTheDocument(); // the balance still holds it
    expect(screen.getByText("4.700000 SKL")).toBeInTheDocument(); // spendable
    const syncing = screen.getByTestId("syncing");
    expect(syncing).toHaveTextContent("+ 0.600000 SKL still syncing");
    expect(syncing).toHaveAttribute("title", expect.stringMatching(/not spendable yet/i));
  });

  it("shows the incoming wait as a time, never as blocks", async () => {
    mockBalance({ ...FULL, incoming_wait: 1 });
    render(<BalanceCard />);
    const wait = await screen.findByTestId("incoming-wait");
    expect(wait).toHaveTextContent("first spendable in about 2 minutes");
    expect(wait).not.toHaveTextContent(/block/i);
  });

  it("shows an unspendable total only when there is one, at dust precision", async () => {
    mockBalance({ ...FULL, unspendable: "7" });
    render(<BalanceCard />);
    expect(await screen.findByTestId("unspendable")).toHaveTextContent("Unspendable: 0.000000007 SKL");
  });

  it("shows sends in flight beside the balance, only when there are some", async () => {
    mockBalance({ ...FULL, outgoing: "300000000" });
    render(<BalanceCard />);
    expect(await screen.findByTestId("outgoing")).toHaveTextContent("Outgoing: 0.300000 SKL");
  });

  it("renders absent staking figures as unavailable, never as zero", async () => {
    mockBalance({ balance: "40", spendable: "30", syncing: "0", incoming: "10", outgoing: "0", unspendable: "0" });
    render(<BalanceCard />);
    await waitFor(() => {
      expect(screen.getAllByText("Unavailable")).toHaveLength(2);
    });
    expect(screen.getAllByText("0.000000 SKL")).toHaveLength(3); // balance and the two legs: formatted, not "Unavailable"
    expect(screen.queryByTestId("incoming-wait")).not.toBeInTheDocument(); // absent, not 0
    expect(screen.getAllByTitle(/could not be read/i)).toHaveLength(2);
  });

  it("shows placeholder dashes while the read is in flight", () => {
    mockBalance("hang");
    render(<BalanceCard />);
    expect(screen.getAllByText("— SKL")).toHaveLength(DASHES);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a failed read with the engine's message and recovers on retry", async () => {
    mockBalance(new Error("No wallet is open"), FULL);
    render(<BalanceCard />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Balance could not be read: No wallet is open");
    expect(screen.getAllByText("— SKL")).toHaveLength(DASHES);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("5.200000 SKL")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_balance")).toHaveLength(2);
  });

  it("re-reads on its beat, so money still syncing becomes spendable without leaving the page", async () => {
    vi.useFakeTimers();
    mockBalance(
      { ...FULL, balance: "5500000000", spendable: "4700000000", syncing: "600000000" },
      { ...FULL, balance: "5500000000", spendable: "5300000000" },
    );
    render(<BalanceCard />);
    // Flush the first read under fake timers (waitFor would advance real time).
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("syncing")).toHaveTextContent("+ 0.600000 SKL still syncing");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText("5.300000 SKL")).toBeInTheDocument(); // spendable now holds it
    expect(screen.queryByTestId("syncing")).not.toBeInTheDocument();
  });

  /**
   * A read slower than the beat is still shown, and no read is asked for
   * while one is in flight (Copilot on GUI #130). Red edit: read on a fixed
   * `setInterval` with the numbering kept: each slow answer is numbered out
   * by the read begun behind it, and the card never leaves its dashes.
   */
  it("shows a read slower than its beat, and never reads over one in flight", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_chain_constants") return Promise.resolve(CONSTANTS);
      if (cmd !== "get_balance") return Promise.reject(new Error(`unexpected: ${cmd}`));
      return new Promise((done) => setTimeout(() => done(FULL), 20_000));
    });
    render(<BalanceCard />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_balance")).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByText("5.200000 SKL")).toBeInTheDocument();
  });

  /**
   * A wallet far behind the node is refused by core's catch-up gate as
   * `WALLET_BEHIND`. That is the wallet catching up, not a fault: the card
   * says how far it has to go, offers no "Try again", and shows the figures
   * once a later read answers. Red edit: treat the refusal as any other
   * failure, and the card shows a fault with a retry.
   */
  it("shows a wallet catching up as a state, not a fault, until a read answers", async () => {
    const reads: object[] = [
      {
        code: "WALLET_BEHIND",
        message: "syncing: 1200 blocks behind",
        data: { wallet_height: 100, daemon_height: 1300, blocks_behind: 1200 },
      },
      FULL,
    ];
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_chain_constants") return Promise.resolve(CONSTANTS);
      if (cmd !== "get_balance") return Promise.reject(new Error(`unexpected: ${cmd}`));
      const read = reads.shift();
      return read === FULL ? Promise.resolve(FULL) : rejected(read);
    });
    render(<BalanceCard />);
    expect(await screen.findByTestId("catching-up")).toHaveTextContent("1,200 blocks to go");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Try again")).not.toBeInTheDocument();
    expect(screen.getAllByText("— SKL")).toHaveLength(DASHES);
    fireEvent.focus(window);
    expect(await screen.findByText("5.200000 SKL")).toBeInTheDocument();
    expect(screen.queryByTestId("catching-up")).not.toBeInTheDocument();
  });

  it("re-reads when the window regains focus", async () => {
    mockBalance({ ...FULL, syncing: "600000000" }, FULL);
    render(<BalanceCard />);
    expect(await screen.findByTestId("syncing")).toBeInTheDocument();
    fireEvent.focus(window);
    await waitFor(() => {
      expect(screen.queryByTestId("syncing")).not.toBeInTheDocument();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_balance")).toHaveLength(2);
  });
});
