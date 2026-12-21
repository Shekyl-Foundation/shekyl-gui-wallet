import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DaemonProvider } from "../../context/DaemonContext";
import { DaemonContext, type DaemonState } from "../../context/daemonState";
import { WalletContext } from "../../context/walletState";
import type { WalletContextValue } from "../../context/walletState";
import type { ChainHealth } from "../../types/daemon";
import Staking from "../Staking";
import { answering, rejected, settle } from "../../test/tauri";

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

  it("asks for the amount and the password when a wallet is open", async () => {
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
        return notStakingView();
      }
      return null;
    }));
    renderStaking({ phase: "ready", walletName: "alice" });
    expect(
      await screen.findByPlaceholderText("Wallet password"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Amount to stake (SKL)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stake" })).toBeDisabled();
    expect(screen.queryByText(/No shards selected/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pick shards on the Shards page/)).not.toBeInTheDocument();
    expect(screen.queryByText(/you choose them/)).not.toBeInTheDocument();
  });

  /**
   * One verb funds and plans the stake (`SINGLE_STAKE_ENTRY.md` SV-Q1): the
   * amount goes as atomic units beside the password. Red edit: send the
   * password alone.
   */
  it("sends stake with the amount in atomic units and the password", async () => {
    const user = userEvent.setup();
    let captured: unknown;
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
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
      if (cmd === "stake") {
        captured = args;
        return {
          slot: 0,
          funding_tx: "ab".repeat(32),
          state: "pending",
        };
      }
      return null;
    }));
    renderStaking({ phase: "ready", walletName: "alice" });
    await user.type(await screen.findByLabelText("Amount to stake (SKL)"), "2.5");
    await user.type(screen.getByPlaceholderText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake" }));
    await waitFor(() => {
      expect(captured).toEqual({ amount: "2500000000", password: "pw" });
    });
    expect(await screen.findByText(/Stake sent \(slot 0/)).toBeInTheDocument();
  });

  // A second stake is a new funding send, not a refusal, so a double click
  // must send once: the first click disables the button before the second
  // arrives. Red edit: drop `!staking` from `canStake`.
  it("sends one stake for a double click", async () => {
    const user = userEvent.setup();
    let stakes = 0;
    let answer: (value: unknown) => void = () => {};
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "list_shards") {
        return Promise.resolve(NO_SHARDS);
      }
      if (cmd === "get_staker_status") {
        return Promise.resolve({
          staking_enabled: false,
          has_stake_engine: false,
          bonded_slot_count: 0,
          has_pscan: false,
        });
      }
      if (cmd === "get_staking_view") {
        return Promise.resolve(notStakingView());
      }
      if (cmd === "stake") {
        stakes += 1;
        // Held open, as a funding send is while it is built and sent.
        return new Promise((resolve) => {
          answer = resolve;
        });
      }
      return Promise.resolve(null);
    });
    renderStaking({ phase: "ready", walletName: "alice" });
    await user.type(await screen.findByLabelText("Amount to stake (SKL)"), "2.5");
    await user.type(screen.getByPlaceholderText("Wallet password"), "pw");
    await user.dblClick(screen.getByRole("button", { name: "Stake" }));
    expect(stakes).toBe(1);
    answer({ slot: 0, funding_tx: "ab".repeat(32), state: "pending" });
    expect(await screen.findByText(/Stake sent \(slot 0/)).toBeInTheDocument();
    expect(stakes).toBe(1);
  });
});

/** A chain health whose only varying field is the one the page polls on. */
function chainHealth(stakeShare: number): ChainHealth {
  return {
    height: 1,
    hash: "00",
    difficulty: "1",
    tx_count: 0,
    txpool_count: 0,
    synchronized: true,
    clock_behind: null,
    emission: "0",
    emission_multiplier: 1,
    burn: 0,
    burn_total: "0",
    stake_share: stakeShare,
    block_spacing: 120,
    network: "testnet",
    last_block: null,
    curve_tree: null,
  };
}

function daemonAt(stakeShare: number): DaemonState {
  return {
    health: chainHealth(stakeShare),
    pqc: null,
    security: null,
    status: null,
    connected: true,
    hasEverConnected: true,
    waitingSeconds: 0,
    loading: false,
    error: null,
    refresh: () => {},
  };
}

// DS-PR-3 PR-B: drainable-P read on the active-staker panel. The load-bearing
// contract (rule 82; DS-PR-3 locked decision) is that a balance read never
// renders a fabricated zero — the transient "syncing" arm and a non-transient
// fault both render a non-value ("Syncing…" / "—"), distinct from a real 0.
describe("Staking drainable figure across staking turning off and on", () => {
  // The figure belongs to one staking period. After staking turns off and
  // on again, nothing of the previous period is shown until the new read
  // answers. Red edit: drop the reset that runs when staking turns on or off.
  // WalletGate unmounts this page when the wallet closes, so a close is not
  // a period this page observes.
  it("shows no previous drainable figure when staking turns back on", async () => {
    let staking = true;
    const drains: ((value: unknown) => void)[] = [];
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "list_shards") {
        return Promise.resolve(NO_SHARDS);
      }
      if (cmd === "get_staker_status") {
        return Promise.resolve({
          staking_enabled: staking,
          has_stake_engine: staking,
          bonded_slot_count: staking ? 1 : 0,
          has_pscan: false,
        });
      }
      if (cmd === "get_drain_balance") {
        return new Promise((resolve) => drains.push(resolve));
      }
      if (cmd === "get_staking_view") {
        return Promise.resolve(notStakingView({ staking_enabled: staking }));
      }
      return Promise.resolve(null);
    });

    const tree = (stakeShare: number) => (
      <WalletContext.Provider value={{ ...walletStub, phase: "ready", walletName: "alice" }}>
        <DaemonContext.Provider value={daemonAt(stakeShare)}>
          <Staking />
        </DaemonContext.Provider>
      </WalletContext.Provider>
    );
    const view = render(tree(1));
    await waitFor(() => expect(drains.length).toBeGreaterThan(0));
    const first = drains[0];
    if (first === undefined) throw new Error("the drain was not read");
    await settle(() => {
      first({ status: "ready", spendable: "1500000000" });
    });
    expect(await screen.findByText(/1\.500000 SKL/)).toBeInTheDocument();

    staking = false;
    view.rerender(tree(2));
    await waitFor(() => expect(screen.queryByText(/Drainable \(P\)/)).toBeNull());

    staking = true;
    const answered = drains.length;
    view.rerender(tree(3));
    await waitFor(() => expect(drains.length).toBeGreaterThan(answered));
    const line = await screen.findByText(/Drainable \(P\)/);
    expect(line.textContent).toContain("—");
    expect(line.textContent).not.toContain("SKL");
  });
});

describe("Staking drainable-P (DS-PR-3 PR-B)", () => {
  function mockStakerWithDrain(drain: unknown) {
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
      if (cmd === "get_drain_balance") {
        return typeof drain === "function"
          ? (drain as () => Promise<never>)()
          : drain;
      }
      // Honest empty stake view so YourStakePanel does not fault while these
      // cases exercise drain only.
      if (cmd === "get_staking_view") {
        return {
          staking_enabled: true,
          bonded_principal_confirmed: "0",
          bonded_principal_pending: "0",
          rewards_received_unspent: "0",
          staked_outputs: [],
          pscan_synced_height: null,
          recovery_pending_reopen: false,
          in_flight: [],
          outcomes: [],
        };
      }
      return null;
    }));
  }

  it("renders the anchored drainable figure for an active staker", async () => {
    mockStakerWithDrain({ status: "ready", spendable: "1500000000" });
    renderStaking({ phase: "ready", walletName: "alice" });
    const line = await screen.findByText(/Drainable \(P\)/);
    await waitFor(() => expect(line.textContent).toContain("1.500000 SKL"));
  });

  it("shows 'Syncing…' (no value) while the reference is unanchorable", async () => {
    mockStakerWithDrain({ status: "syncing", detail: "still ingesting blocks" });
    renderStaking({ phase: "ready", walletName: "alice" });
    expect(await screen.findByText("Syncing…")).toBeInTheDocument();
    // No SKL value rendered ⇒ syncing is never conflated with a real balance.
    const line = screen.getByText(/Drainable \(P\)/);
    expect(line.textContent).not.toContain("SKL");
  });

  it("renders '—' (never a fabricated zero) when the read faults", async () => {
    mockStakerWithDrain(() => rejected("read fault"));
    renderStaking({ phase: "ready", walletName: "alice" });
    const line = await screen.findByText(/Drainable \(P\)/);
    await waitFor(() => expect(line.textContent).toContain("—"));
    // A fault renders a dash, not a value ⇒ no fabricated zero.
    expect(line.textContent).not.toContain("SKL");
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
      if (cmd === "get_drain_balance") {
        return { status: "ready", spendable: "0" };
      }
      if (cmd === "get_staking_view") {
        return typeof view === "function"
          ? (view as () => Promise<never>)()
          : view;
      }
      return null;
    }));
  }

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
          outcome: "ended_unconfirmed",
          reason: "This reward claim could not be confirmed.",
          at_height: 5300,
          funds: "none_held",
        },
      ],
    });
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(await screen.findByText("In progress (1)")).toBeInTheDocument();
    expect(screen.getByText("Stake — a node refused it")).toBeInTheDocument();
    expect(
      screen.getByText("This node cannot accept a stake yet."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sent 2 times/)).toBeInTheDocument();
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
      await screen.findByPlaceholderText("Wallet password"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("get_staking_view"),
    );
    expect(screen.queryByText("Your stake")).toBeNull();
  });

  /**
   * An expired zero-fee reward claim carries an end date but reserved no
   * inputs: the panel says nothing is set aside, from the record's own
   * `reserved` (WR-Q6), never an amount inferred from the end date. Red
   * edit: showing the end date's record as holding funds.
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
            reason: null,
            reserved: "0",
          },
        ],
      }),
    );
    renderStaking({ phase: "ready", walletName: "alice" });

    expect(
      await screen.findByText("Reward claim — can no longer be mined"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Decided when the wallet's scan reaches block 5,100/),
    ).toBeInTheDocument();
    expect(screen.getByText("Nothing is set aside for it.")).toBeInTheDocument();
    expect(screen.queryByText(/SKL is set aside/)).toBeNull();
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
