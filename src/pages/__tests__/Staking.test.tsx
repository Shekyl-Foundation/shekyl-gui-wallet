import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DaemonProvider } from "../../context/DaemonContext";
import { WalletContext } from "../../context/walletState";
import type { WalletContextValue } from "../../context/walletState";
import Staking from "../Staking";
import { answering, rejected } from "../../test/tauri";

/** No frozen shards: the staking page's gallery reads this shape. */
const NO_SHARDS = {
  as_of_height: 0,
  leaf_count: 0,
  frozen_count: 0,
  settled_epoch: 0,
  budget_atomic: null,
  sigma_work_milli: null,
  shards: [],
  unfinal_shards: [],
};

/** The read of an open wallet that is not staking and has no staking work. */
function notStakingView(overrides: Record<string, unknown> = {}) {
  return {
    staking_enabled: false,
    bonded_principal_confirmed: "0",
    bonded_principal_pending: "0",
    rewards_received_unspent: "0",
    staked_outputs: [],
    pscan_synced_height: null,
    recovery_pending_reopen: false,
    in_flight: [],
    outcomes: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
    if (cmd === "get_chain_health" || cmd === "get_wallet_status") {
      return null;
    }
    if (cmd === "list_shards") {
      return NO_SHARDS;
    }
    if (cmd === "get_staker_status") {
      return {
        staking_enabled: false,
        has_stake_engine: false,
        bonded_slot_count: 0,
        has_pscan: false,
      };
    }
    if (cmd === "get_staking_view") {
      return notStakingView();
    }
    return null;
  }));
});

const walletStub: WalletContextValue = {
  phase: "select_wallet",
  walletFiles: [],
  walletName: null,
  error: null,
  openWallet: () => Promise.reject(new Error("stub")),
  createWallet: () => Promise.reject(new Error("stub")),
  restoreWallet: () => Promise.reject(new Error("stub")),
  lockWallet: () => Promise.resolve({ locked: true as const }),
  setPhase: () => {},
  walletDir: null,
  walletDirFallbackFrom: null,
  setCustomWalletDir: () => Promise.resolve(""),
  resetWalletDir: () => Promise.resolve(""),
  refreshWalletDir: () => Promise.resolve(""),
  networkChanged: async () => {},
};

function renderStaking(wallet: Partial<WalletContextValue> = {}) {
  return render(
    <WalletContext.Provider value={{ ...walletStub, ...wallet }}>
      <DaemonProvider>
        <Staking />
      </DaemonProvider>
    </WalletContext.Provider>,
  );
}

describe("Staking (the stake card)", () => {
  it("renders archival model without claim-era actions", () => {
    renderStaking();
    expect(screen.getByText("Staking")).toBeInTheDocument();
    expect(screen.getByText("Archival staking")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Stake" })).toBeInTheDocument();
    expect(screen.queryByText(/Select Staking Tier/)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Amount to stake/)).not.toBeInTheDocument();
  });

  it("prompts to open a wallet when not ready", () => {
    renderStaking({ phase: "select_wallet" });
    expect(
      screen.getByText(/Open an Engine wallet to stake/),
    ).toBeInTheDocument();
  });

  /** The form is mounted for any open wallet; its own tests are StakeForm's. */
  it("asks what to stake when a wallet is open, and no password yet", async () => {
    renderStaking({ phase: "ready", walletName: "alice" });
    expect(await screen.findByLabelText("Amount to stake (SKL)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See the terms" })).toBeDisabled();
    expect(screen.queryByPlaceholderText("Wallet password")).not.toBeInTheDocument();
  });
});

// GUI-PR3b: the "Your stake" panel projects Engine::staking_read_view
// (WI-RPC-1). Contracts under test: the three balance legs render as
// distinct figures (never summed), and a read fault renders as an explicit
// fault message — never an empty/zero panel over a bad seal (rule 82,
// mirroring the core's fail-closed StakingReadError).
describe("Staking view panel (GUI-PR3b)", () => {
  function mockStakerWithView(view: unknown) {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") {
        return NO_SHARDS;
      }
      if (cmd === "get_staker_status") {
        return {
          staking_enabled: true,
          has_stake_engine: true,
          bonded_slot_count: 1,
          has_pscan: true,
        };
      }
      if (cmd === "get_staking_view") {
        return typeof view === "function"
          ? (view as () => Promise<never>)()
          : view;
      }
      return null;
    }));
  }

  it("counts stakes at the top, and calls none of them bonded", async () => {
    mockStakerWithView(null);
    renderStaking({ phase: "ready", walletName: "alice" });
    const banner = (await screen.findByText("Staker active")).parentElement;
    expect(banner).toHaveTextContent(/Stakes in this wallet: 1/);
    expect(banner).toHaveTextContent(/"Your stake" below says how far/);
    expect(banner).not.toHaveTextContent(/bond/i);
  });

  it("renders the three balance legs distinctly and the output rows", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "1000000000",
      bonded_principal_pending: "2000000000",
      rewards_received_unspent: "3000000000",
      staked_outputs: [
        {
          gindex: 42,
          amount: "4000000000",
          p_slot: 3,
          unlock_height: 12345,
          confirmed: true,
        },
      ],
      pscan_synced_height: 99000,
      recovery_pending_reopen: false,
      in_flight: [],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(await screen.findByText("Your stake")).toBeInTheDocument();
    // Three legs, three distinct figures — never a single summed number.
    // Await the first leg so the async invoke settle is not a race.
    expect(
      await screen.findByText("Bonded (confirmed)"),
    ).toBeInTheDocument();
    expect(screen.getByText("1.000000")).toBeInTheDocument();
    expect(screen.getByText("Bonded (pending)")).toBeInTheDocument();
    expect(screen.getByText("2.000000")).toBeInTheDocument();
    expect(screen.getByText("Rewards (unspent)")).toBeInTheDocument();
    expect(screen.getByText("3.000000")).toBeInTheDocument();
    // Output row: slot, amount, the block it unlocks at.
    expect(screen.getByText("Staked outputs (1)")).toBeInTheDocument();
    expect(screen.getByText("Slot 3")).toBeInTheDocument();
    expect(screen.getByText("4.000000 SKL")).toBeInTheDocument();
    expect(screen.getByText(/unlocks at block 12,345/)).toBeInTheDocument();
    // The frontier 99,000 is the first block not scanned (exclusive).
    expect(
      screen.getByText(/Persona scan scanned through block 98,999\./),
    ).toBeInTheDocument();
  });

  /**
   * A slot adopted mid-session cannot be acted on until the wallet is
   * reopened. The panel has to say so: a wallet that shows staker-hood it
   * cannot use is the failure the flag exists to prevent (rule 82). The
   * edit that turns this red is dropping the notice from `YourStakePanel`.
   */
  it("says a recovered stake needs a reopen before it can be used", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "1000000000",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: 99000,
      recovery_pending_reopen: true,
      in_flight: [],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText(/Close\s+and reopen the wallet to finish/),
    ).toBeInTheDocument();
  });

  it("does not mention a reopen when nothing was recovered", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "1000000000",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: 99000,
      recovery_pending_reopen: false,
      in_flight: [],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(await screen.findByText("Your stake")).toBeInTheDocument();
    expect(screen.queryByText(/reopen the wallet to finish/)).toBeNull();
  });

  it("reads a frontier of 0 as nothing scanned, not a block", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "1000000000",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: 0,
      recovery_pending_reopen: false,
      in_flight: [],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });
    expect(
      await screen.findByText(/Persona scan has scanned nothing yet/),
    ).toBeInTheDocument();
  });

  it("shows an honest empty state when a staker has no staked outputs", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "1000000000",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: null,
      recovery_pending_reopen: false,
      in_flight: [],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText(/No staked outputs yet/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Persona scan has not sealed a frontier yet/),
    ).toBeInTheDocument();
    expect(screen.queryByText("In progress")).toBeNull();
    expect(screen.queryByText("Recently ended")).toBeNull();
  });

  // Core marks a record `dispatched` before its first offer, so the node may
  // have admitted it, queued it, or not answered. Red edit: call it sent.
  it.each([
    [1, "Offered once."],
    [3, "Offered 3 times."],
  ])("says a stake offered %i time(s) was offered, never sent", async (attempts, offered) => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "0",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: 5000,
      recovery_pending_reopen: false,
      in_flight: [
        {
          kind: "stake",
          state: "dispatched",
          dispatched_at_height: 5000,
          attempts,
          funds_return_at: null,
          reason: null,
          reserved: "2500000000",
        },
      ],
      outcomes: [],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    const line = await screen.findByText("Stake — offered to the node, not confirmed");
    const row = line.closest("li")!;
    expect(row).toHaveTextContent(offered);
    expect(row).not.toHaveTextContent(/sent/i);
  });

  it("shows an outstanding stake and an ending in the wallet's own words", async () => {
    mockStakerWithView({
      staking_enabled: true,
      bonded_principal_confirmed: "0",
      bonded_principal_pending: "0",
      rewards_received_unspent: "0",
      staked_outputs: [],
      pscan_synced_height: 5000,
      recovery_pending_reopen: false,
      in_flight: [
        {
          kind: "stake",
          state: "refused",
          dispatched_at_height: 5000,
          attempts: 2,
          funds_return_at: 5100,
          reason: "This node cannot accept a stake yet.",
          reserved: "2500000000",
        },
      ],
      outcomes: [
        {
          kind: "claim",
          outcome: "ended-unconfirmed",
          reason: "This reward claim could not be confirmed.",
          at_height: 5300,
          funds: "none-held",
        },
      ],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(await screen.findByText("In progress (1)")).toBeInTheDocument();
    expect(screen.getByText("Stake — a node refused it")).toBeInTheDocument();
    expect(
      screen.getByText("This node cannot accept a stake yet."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Offered 2 times/)).toBeInTheDocument();
    expect(
      screen.getByText(/Decided when the wallet's scan reaches block 5,100/),
    ).toBeInTheDocument();
    expect(screen.getByText("2.500000 SKL is set aside for it.")).toBeInTheDocument();
    expect(screen.getByText("Recently ended")).toBeInTheDocument();
    expect(screen.getByText("Reward claim")).toBeInTheDocument();
    expect(
      screen.getByText("This reward claim could not be confirmed."),
    ).toBeInTheDocument();
  });

  it("renders a fault message (never an empty/zero panel) when the read faults", async () => {
    mockStakerWithView(() => rejected("seal failed to open"));
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText(/Staking state could not be read/),
    ).toBeInTheDocument();
    // Fail-closed: no balance legs and no fabricated empty-output state.
    expect(screen.queryByText("Bonded (confirmed)")).not.toBeInTheDocument();
    expect(screen.queryByText(/No staked outputs yet/)).not.toBeInTheDocument();
  });
});

// Copilot on GUI #53: the panel used to mount only for an active staker, and
// its date line said funds were set aside for every record with an end date.
// A wallet that is not staking can still hold a first stake's work or its
// ending, and a zero-fee reward claim reserves nothing.
describe("Staking view panel for a wallet that is not staking", () => {
  function mockNotStaking(view: unknown) {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") {
        return NO_SHARDS;
      }
      if (cmd === "get_staker_status") {
        return {
          staking_enabled: false,
          has_stake_engine: false,
          bonded_slot_count: 0,
          has_pscan: false,
        };
      }
      if (cmd === "get_staking_view") {
        return view;
      }
      return null;
    }));
  }

  /**
   * A first stake that never landed is released with its ending, and the
   * reopen that follows clears the slot. The ending is the only place the
   * user learns why; the edit that turns this red is gating the panel on
   * staker-hood again.
   */
  it("shows a failed first stake's ending after staking was cleared", async () => {
    mockNotStaking(
      notStakingView({
        outcomes: [
          {
            kind: "stake",
            outcome: "expired",
            reason:
              "The stake was not accepted in time and has been withdrawn. Its funds are spendable again.",
            at_height: 5300,
            funds: "returned",
          },
        ],
      }),
    );
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(await screen.findByText("Recently ended")).toBeInTheDocument();
    expect(
      screen.getByText(/The stake was not accepted in time/),
    ).toBeInTheDocument();
    // Holdings are a staker's: none are invented for this wallet.
    expect(screen.queryByText("Bonded (confirmed)")).toBeNull();
    expect(screen.queryByText(/No staked outputs yet/)).toBeNull();
    expect(screen.queryByText(/Persona scan/)).toBeNull();
  });

  it("renders no stake card when there is nothing to show", async () => {
    mockNotStaking(notStakingView());
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByRole("button", { name: "See the terms" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("get_staking_view"),
    );
    expect(screen.queryByText("Your stake")).toBeNull();
  });

  /**
   * An expired zero-fee reward claim carries an end date but reserved no
   * inputs: the panel says nothing is set aside, from the record's own
   * `reserved` (WR-Q6), never an amount inferred from the end date. The
   * staking scan is past that date, so no line says it is still to be
   * decided. The wallet's sentence for the record, which says what
   * happens next, is shown under the label. Red edits: showing the end
   * date's record as holding funds; showing the end-date line for
   * `expired`; dropping the sentence for `expired`.
   */
  it("says nothing is set aside for a record that reserved nothing", async () => {
    mockNotStaking(
      notStakingView({
        in_flight: [
          {
            kind: "claim",
            state: "expired",
            dispatched_at_height: 5000,
            attempts: 1,
            funds_return_at: 5100,
            reason: "It did not go through in time. The wallet claims the reward again on its own.",
            reserved: "0",
          },
        ],
      }),
    );
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText("Reward claim — did not go through"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("It did not go through in time. The wallet claims the reward again on its own."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Decided when/)).toBeNull();
    expect(screen.getByText("Offered once.")).toBeInTheDocument();
    expect(screen.getByText("Nothing is set aside for it.")).toBeInTheDocument();
    expect(screen.queryByText(/SKL is set aside/)).toBeNull();
  });

  /**
   * A record whose end date the wallet has passed but whose staking scan
   * has not (`confirming`) is named as being checked, with the wallet's
   * sentence and the block that decides it. Red edits: dropping the
   * `confirming` label, which shows the raw word; hiding the end-date
   * line for `confirming`.
   */
  it("shows a record past its end date as still being checked", async () => {
    const sentence =
      "Its time to go through has passed. The wallet is still checking whether it went through before then.";
    mockNotStaking(
      notStakingView({
        in_flight: [
          {
            kind: "drain",
            state: "confirming",
            dispatched_at_height: 5000,
            attempts: 1,
            funds_return_at: 5100,
            reason: sentence,
            reserved: "1500000000",
          },
        ],
      }),
    );
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText(
        "Return of staking funds — checking whether it went through",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/— confirming$/)).toBeNull();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Offered once. Decided when the wallet's scan reaches block 5,100.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("1.500000 SKL is set aside for it.")).toBeInTheDocument();
  });

  /**
   * Before the staking scan has run, what a record holds cannot be read:
   * the panel says so, and never that nothing is set aside. Red edit:
   * reading a null `reserved` as zero.
   */
  it("says what a record sets aside is not known before the scan", async () => {
    mockNotStaking(
      notStakingView({
        in_flight: [
          {
            kind: "stake",
            state: "pending",
            dispatched_at_height: null,
            attempts: 0,
            funds_return_at: null,
            reason: null,
            reserved: null,
          },
        ],
      }),
    );
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText(
        "What it sets aside is known once the staking scan has run.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Nothing is set aside for it.")).toBeNull();
  });
});
