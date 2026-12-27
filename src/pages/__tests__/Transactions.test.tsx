import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { statusLabel, statusTitle } from "../../lib/transactionStatus";
import type {
  ReceiveAttribution,
  Transfer,
  TransferState,
  Transfers,
  UnspendableReason,
} from "../../types/transfers";
import Transactions from "../Transactions";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** One projected `Transfer` row; amounts are decimal strings on the wire. */
function sampleTx(
  overrides: {
    id?: string;
    tx_hash?: string;
    amount?: string;
    fee?: string;
    block_height?: number;
    direction?: Transfer["direction"];
    state?: TransferState;
    unspendable_reason?: UnspendableReason;
    attribution?: ReceiveAttribution;
  } = {},
): Transfer {
  const tx_hash =
    overrides.tx_hash ?? "aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899";
  const shared = {
    id: overrides.id ?? tx_hash,
    tx_hash,
    amount: overrides.amount ?? "1000000000",
    fee: overrides.fee ?? "10000",
    block_height: overrides.block_height,
  };
  const direction = overrides.direction ?? "outgoing";
  if (direction === "incoming") {
    const attribution = overrides.attribution ?? { kind: "unattributed" as const };
    if (overrides.state === "unspendable") {
      return {
        ...shared,
        direction,
        attribution,
        state: "unspendable",
        unspendable_reason: overrides.unspendable_reason ?? "pqc-leaf-mismatch",
      };
    }
    return {
      ...shared,
      direction,
      attribution,
      state: overrides.state ?? "confirmed",
    };
  }
  return {
    ...shared,
    direction: "outgoing",
    state: overrides.state && overrides.state !== "unspendable" ? overrides.state : "pending",
  };
}

const transfers = (rows: Transfer[]): Transfers => ({ transfers: rows });

describe("state helpers", () => {
  it("labels every contract state distinctly", () => {
    expect(statusLabel("confirmed")).toBe("Confirmed");
    expect(statusLabel("pending")).toBe("Pending");
    expect(statusLabel("failed")).toBe("Failed");
    expect(statusLabel("dropped")).toBe("Dropped");
    expect(statusLabel("abandoned")).toBe("Abandoned");
    expect(statusLabel("unwatched")).toBe("Unwatched");
    expect(statusLabel("spent")).toBe("Spent");
    expect(statusLabel("unspendable")).toBe("Unspendable");
  });

  it("gives failed, dropped, unwatched, abandoned and unspendable actionable titles (rule 82)", () => {
    expect(statusTitle("failed")).toMatch(/network refused this send.*recipient was not paid.*Send it again/i);
    expect(statusTitle("dropped")).toMatch(/never reached the chain and now never will.*recipient was not paid.*Send it again/i);
    expect(statusTitle("dropped")).not.toMatch(/spendable|stopped waiting/i);
    expect(statusTitle("unwatched")).toMatch(/cannot tell whether the send reached the chain.*may have paid the recipient.*Ask the recipient before you pay again/i);
    expect(statusTitle("unwatched")).not.toMatch(/never reached the chain|was not paid|Send it again/i);
    expect(statusTitle("abandoned")).toMatch(/stop tracking/i);
    expect(statusTitle("unspendable", "pqc-leaf-mismatch")).toMatch(/not created for this wallet/i);
    expect(statusTitle("unspendable", "pqc-leaf-entry-absent")).toMatch(/missing what a spend needs/i);
    expect(statusTitle("unspendable", "multisig-entry-absent")).toMatch(/no record this group can spend/i);
    expect(statusTitle("unspendable", "multisig-group-size")).toMatch(/different group/i);
    expect(statusTitle("unspendable", "multisig-hashes-undecryptable")).toMatch(/cannot open the group's record/i);
    expect(statusTitle("unspendable", "multisig-member-decap")).toMatch(/its part of the payment/i);
    expect(statusTitle("unspendable", "multisig-member-key-hash")).toMatch(/different key/i);
    expect(statusTitle("unspendable", "multisig-duplicate-key-hash")).toMatch(/repeats a member/i);
    expect(statusTitle("unspendable", "multisig-leaf-mismatch")).toMatch(/does not match this group/i);
    expect(statusTitle("unspendable")).toMatch(/never spend/i);
    expect(statusTitle("pending")).toBeUndefined();
    expect(statusTitle("confirmed")).toBeUndefined();
    expect(statusTitle("spent")).toBeUndefined();
  });
});

describe("Transactions", () => {
  it("renders outgoing pending and failed/dropped without collapsing state", async () => {
    vi.mocked(invoke).mockResolvedValue(
      transfers([
        sampleTx({ state: "pending" }),
        sampleTx({ tx_hash: "11".repeat(32), state: "failed" }),
        sampleTx({ tx_hash: "22".repeat(32), state: "dropped" }),
        sampleTx({
          id: `${"33".repeat(32)}:0`,
          tx_hash: "33".repeat(32),
          state: "confirmed",
          block_height: 42,
          direction: "incoming",
          fee: "0",
        }),
        sampleTx({
          id: `${"44".repeat(32)}:0`,
          tx_hash: "44".repeat(32),
          state: "spent",
          block_height: 40,
          direction: "incoming",
          fee: "0",
        }),
      ]),
    );

    render(<Transactions />);

    const rows = () => within(screen.getByTestId("transfers"));
    await waitFor(() => {
      expect(rows().getByText("Pending")).toBeInTheDocument();
    });
    expect(rows().getByText("Failed")).toBeInTheDocument();
    expect(rows().getByText("Dropped")).toBeInTheDocument();
    expect(rows().getByText("Confirmed")).toBeInTheDocument();
    expect(rows().getByText("Spent")).toBeInTheDocument();
    expect(rows().getByText("Block 42")).toBeInTheDocument();
    expect(screen.getByTitle(/network refused this send/i)).toBeInTheDocument();
    expect(screen.getByTitle(/never reached the chain and now never will/i)).toBeInTheDocument();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("get_transfers", {
      direction: undefined,
      state: undefined,
      sinceHeight: undefined,
      attribution: undefined,
    });
  });

  it("sends the from-block watermark and the request filter to Rust, and drops the request filter with the Sent tab", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue(transfers([sampleTx({ direction: "incoming", state: "confirmed" })]));
    render(<Transactions />);
    await waitFor(() => expect(within(screen.getByTestId("transfers")).getByText("Confirmed")).toBeInTheDocument());
    await user.type(screen.getByLabelText("From block"), "1200");
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(1); // nothing per keystroke
    await user.tab();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: undefined,
        state: undefined,
        sinceHeight: 1200,
        attribution: undefined,
      }),
    );
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(2);
    await user.selectOptions(screen.getByLabelText("Request"), "matched");
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: undefined,
        state: undefined,
        sinceHeight: 1200,
        attribution: "matched",
      }),
    );
    await user.click(screen.getByRole("tab", { name: "Sent" }));
    expect(screen.queryByLabelText("Request")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: "outgoing",
        state: undefined,
        sinceHeight: 1200,
        attribution: undefined,
      }),
    );
    await user.click(screen.getByRole("tab", { name: "Received" }));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: "incoming",
        state: undefined,
        sinceHeight: 1200,
        attribution: undefined,
      }),
    );
    await user.clear(screen.getByLabelText("From block"));
    await user.type(screen.getByLabelText("From block"), "12x{enter}");
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: "incoming",
        state: undefined,
        sinceHeight: undefined,
        attribution: undefined,
      }),
    );
  });

  it("sends the contract's direction and state filters to Rust, never filtering a shown list itself", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue(transfers([sampleTx({ state: "pending" })]));
    render(<Transactions />);
    await waitFor(() => expect(within(screen.getByTestId("transfers")).getByText("Pending")).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Received" }));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: "incoming",
        state: undefined,
        sinceHeight: undefined,
        attribution: undefined,
      }),
    );
    await user.selectOptions(screen.getByLabelText("State"), "confirmed");
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("get_transfers", {
        direction: "incoming",
        state: "confirmed",
        sinceHeight: undefined,
        attribution: undefined,
      }),
    );
  });

  it("hides the previous rows while a new filter is in flight, then says when nothing matches", async () => {
    const user = userEvent.setup();
    let resolveFiltered: (value: unknown) => void = () => {};
    const filtered = new Promise((resolve) => {
      resolveFiltered = resolve;
    });
    vi.mocked(invoke)
      .mockResolvedValueOnce(transfers([sampleTx({ state: "pending" })]))
      .mockImplementationOnce(() => filtered);

    render(<Transactions />);
    expect(await screen.findByText("Pending")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Received" }));
    expect(screen.queryByTestId("transfers")).not.toBeInTheDocument();
    expect(screen.getByText("Loading transactions…")).toBeInTheDocument();

    await act(async () => {
      resolveFiltered(transfers([]));
      await Promise.resolve();
    });
    expect(await screen.findByText("No matching transactions")).toBeInTheDocument();
    expect(screen.queryByText("No transactions yet")).not.toBeInTheDocument();
  });

  it("an empty result under only the request filter or the from-block watermark is a miss, not an empty wallet", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue(transfers([]));
    render(<Transactions />);
    expect(await screen.findByText("No transactions yet")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Request"), "matched");
    expect(await screen.findByText("No matching transactions")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Request"), "");
    expect(await screen.findByText("No transactions yet")).toBeInTheDocument();
    await user.type(screen.getByLabelText("From block"), "5{enter}");
    expect(await screen.findByText("No matching transactions")).toBeInTheDocument();
  });

  it("shows which payment request a receive arrived against", async () => {
    vi.mocked(invoke).mockResolvedValue(
      transfers([
        sampleTx({
          id: `${"55".repeat(32)}:0`,
          tx_hash: "55".repeat(32),
          direction: "incoming",
          state: "confirmed",
          block_height: 7,
          fee: "0",
          attribution: { kind: "matched", request_id: "42" },
        }),
        sampleTx({
          id: `${"66".repeat(32)}:0`,
          tx_hash: "66".repeat(32),
          direction: "incoming",
          state: "confirmed",
          block_height: 8,
          fee: "0",
          attribution: { kind: "unattributed" },
        }),
      ]),
    );
    render(<Transactions />);
    expect(await screen.findByText("Request 42")).toBeInTheDocument();
    expect(screen.getAllByTestId("attribution")).toHaveLength(1);
  });

  it("renders an unspendable receive with the reason the projection named", async () => {
    vi.mocked(invoke).mockResolvedValue(
      transfers([
        sampleTx({
          direction: "incoming",
          state: "unspendable",
          unspendable_reason: "pqc-leaf-entry-absent",
          block_height: 7,
          fee: "0",
        }),
      ]),
    );
    render(<Transactions />);
    expect(await screen.findByText("Unspendable")).toBeInTheDocument();
    expect(screen.getByText("Block 7")).toBeInTheDocument();
    expect(screen.getByTitle(/missing what a spend needs/i)).toBeInTheDocument();
  });

  it("fills the lookup from a row, including a receive id", async () => {
    const id = `${"ab".repeat(32)}:2`;
    vi.mocked(invoke).mockResolvedValue(
      transfers([
        sampleTx({
          id,
          tx_hash: "ab".repeat(32),
          direction: "incoming",
          state: "confirmed",
          block_height: 3,
        }),
      ]),
    );
    const user = userEvent.setup();
    render(<Transactions />);
    await user.click(await screen.findByRole("button", { name: /Look up abababab/ }));
    expect(screen.getByLabelText("Look up by id")).toHaveValue(id);
  });

  it("renders amounts above 2^53 atomic units exactly", async () => {
    vi.mocked(invoke).mockResolvedValue(
      transfers([sampleTx({ amount: "9007199254740993", fee: "1", state: "confirmed", block_height: 1 })]),
    );
    render(<Transactions />);
    expect(await screen.findByText("-9007199.254740 SKL")).toBeInTheDocument();
  });

  it("surfaces a load failure with retry instead of an empty list", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockRejectedValueOnce("wallet not open").mockResolvedValueOnce(transfers([]));

    render(<Transactions />);

    await waitFor(() => {
      expect(screen.getByText("wallet not open")).toBeInTheDocument();
    });
    expect(screen.queryByText("No transactions yet")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByText("No transactions yet")).toBeInTheDocument();
    });
    expect(screen.queryByText("wallet not open")).not.toBeInTheDocument();
  });

  it("discards a slower older response so state is not overwritten", async () => {
    let resolveSlow: (value: unknown) => void = () => {};
    const slow = new Promise((resolve) => {
      resolveSlow = resolve;
    });

    vi.mocked(invoke)
      .mockImplementationOnce(() => slow)
      .mockResolvedValueOnce(transfers([sampleTx({ state: "confirmed", block_height: 9 })]));

    render(<Transactions />);

    // Second load (focus or a second schedule) must be able to complete first.
    // Drive it by calling focus after the first invoke is pending.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    const rows = () => within(screen.getByTestId("transfers"));
    await waitFor(() => {
      expect(rows().getByText("Confirmed")).toBeInTheDocument();
    });
    expect(rows().getByText("Block 9")).toBeInTheDocument();

    // Stale first response resolves later with pending — must not clobber.
    await act(async () => {
      resolveSlow(transfers([sampleTx({ state: "pending" })]));
      await Promise.resolve();
    });
    expect(rows().getByText("Confirmed")).toBeInTheDocument();
    expect(rows().queryByText("Pending")).not.toBeInTheDocument();
  });

  it("polls get_transfers so state can advance without remount", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke)
      .mockResolvedValueOnce(transfers([sampleTx({ state: "pending" })]))
      .mockResolvedValueOnce(transfers([sampleTx({ state: "confirmed", block_height: 9 })]));

    render(<Transactions />);

    // Flush the initial invoke microtask under fake timers (no waitFor —
    // waitFor advances real time and races the 5s test timeout).
    const rows = () => within(screen.getByTestId("transfers"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(rows().getByText("Pending")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(rows().getByText("Confirmed")).toBeInTheDocument();
    expect(rows().getByText("Block 9")).toBeInTheDocument();
  });
});
