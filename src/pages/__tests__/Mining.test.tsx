import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DaemonProvider } from "../../context/DaemonContext";
import Mining from "../Mining";
import { answering, rejected } from "../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

function renderMining() {
  return render(
    <MemoryRouter>
      <DaemonProvider>
        <Mining />
      </DaemonProvider>
    </MemoryRouter>,
  );
}

/** A 4.0 `get_mining_status` answer: the node's `mine_status`. */
function miningStatus(active: boolean) {
  return {
    kind: "status",
    active,
    hash_rate: active ? 1200 : null,
    threads: active ? 4 : 2,
    address: active ? "SKL1test..." : null,
    block_spacing: 120,
    height: 10,
    block_reward: "5000000000",
    difficulty: "100000",
    cause: null,
    payout: active ? "open-wallet" : "nothing",
    start_pays_the_open_wallet: true,
  };
}

function mockMiningStatus(active: boolean) {
  vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
    if (cmd === "get_mining_status") return miningStatus(active);
    return null;
  }));
}

describe("Mining", () => {
  it("renders the page heading", () => {
    mockMiningStatus(false);
    renderMining();
    expect(screen.getByText("Mining")).toBeInTheDocument();
  });

  it("names the lock window and its time with no node: both are core's constants", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_chain_constants") return { coinbase_lock_window: 60, block_spacing: 120 };
      if (cmd === "get_mining_status") return rejected("Could not reach the node for mining");
      return null;
    }));
    renderMining();
    expect(screen.getByText("Mining and Privacy")).toBeInTheDocument();
    // The node is down: the window and its time are still named.
    expect(
      await screen.findByText(/Mining rewards can be spent after 60 blocks \(about 2 hours\)\./),
    ).toBeInTheDocument();
  });

  it("shows idle status when not mining", async () => {
    mockMiningStatus(false);
    renderMining();
    await waitFor(() => {
      expect(screen.getByText("Idle")).toBeInTheDocument();
    });
  });

  it("shows mining status when active", async () => {
    mockMiningStatus(true);
    renderMining();
    await waitFor(() => {
      expect(screen.getByText("Mining")).toBeInTheDocument();
    });
  });

  it("renders mining controls without an address to type", () => {
    mockMiningStatus(false);
    renderMining();
    expect(screen.getByText("Mining Controls")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("SKL1...")).not.toBeInTheDocument();
    expect(screen.queryByText(/Background mining/)).not.toBeInTheDocument();
    expect(screen.getByText("Start Mining")).toBeInTheDocument();
  });

  it("starts the node's miner with the thread count alone", async () => {
    mockMiningStatus(false);
    renderMining();
    await waitFor(() => {
      expect(screen.getByText("Start Mining")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Start Mining"));
    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("start_mining_cmd", { threads: 2 });
    });
  });

  it("names the address the node's miner pays", async () => {
    mockMiningStatus(true);
    renderMining();
    expect(await screen.findByText("SKL1test...")).toBeInTheDocument();
  });

  it("says when the node has no mining address", async () => {
    mockMiningStatus(false);
    renderMining();
    expect(await screen.findByText("No mining address is set on this node.")).toBeInTheDocument();
  });

  it("shows the node's sentence when it refuses the miner's status", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_mining_status") {
        return rejected("This node does not let this wallet see or change mining.");
      }
      return null;
    }));
    renderMining();
    expect(
      await screen.findByText("This node does not let this wallet see or change mining."),
    ).toBeInTheDocument();
    // A refused read says nothing about the node's address.
    expect(screen.queryByText("No mining address is set on this node.")).toBeNull();
  });

  /**
   * A node address a person typed, with no mining address set on it
   * (finding on #71): Start mining there does not give it the open
   * wallet's, and the page never promises that it does. Red edit: read a
   * typed node with no address as the wallet's own (`payout: "nothing"`,
   * `start_pays_the_open_wallet: true`).
   */
  it("never promises the open wallet on a typed node with no address", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_mining_status") {
        return {
          ...miningStatus(false),
          payout: "none-on-the-node",
          start_pays_the_open_wallet: false,
        };
      }
      return null;
    }));
    renderMining();
    expect(
      await screen.findByText(
        "This node’s operator sets its mining address. The wallet does not set one on it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/none is set on it/)).toBeInTheDocument();
    expect(screen.queryByText(/Mining pays the open wallet’s address/)).toBeNull();
  });

  it("shows why no job is posted", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_mining_status") {
        return {
          ...miningStatus(false),
          address: "SKL1test...",
          payout: "open-wallet",
          cause: "the node is still syncing",
        };
      }
      return null;
    }));
    renderMining();
    expect(await screen.findByText("the node is still syncing")).toBeInTheDocument();
  });

  it("shows a cause other than the missing payout address", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_mining_status") {
        return {
          ...miningStatus(false),
          cause: "no template: not synced (no view of the network yet)",
        };
      }
      return null;
    }));
    renderMining();
    expect(
      await screen.findByText("no template: not synced (no view of the network yet)"),
    ).toBeInTheDocument();
  });

  it("offers to point the node at the open wallet when none is set", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_mining_status") {
        return {
          ...miningStatus(false),
          cause: "no template: no mine-address is set",
        };
      }
      return null;
    }));
    renderMining();
    fireEvent.click(await screen.findByRole("button", { name: "Use this wallet's address" }));
    expect(screen.queryByText("no template: no mine-address is set")).toBeNull();
    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_mining_address");
    });
  });

  it("takes the lock window and spacing from core, and names no ring", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "get_wallet_status") return { connected: true };
      if (cmd === "get_chain_constants") return { coinbase_lock_window: 7, block_spacing: 60 };
      // The node's own figure is not what the time is read from.
      if (cmd === "get_chain_health") return { block_spacing: 600, difficulty: "0" };
      if (cmd === "get_mining_status") return miningStatus(false);
      return null;
    }));
    renderMining();
    expect(
      await screen.findByText(/Mining rewards can be spent after 7 blocks \(about 7 minutes\)\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Shekyl has no rings/)).toBeInTheDocument();
    expect(screen.queryByText(/mix ring/)).toBeNull();
  });

  it("shows the hash rate from the node's window", async () => {
    mockMiningStatus(true);
    renderMining();
    expect(await screen.findAllByText("1.20 KH/s")).toHaveLength(2);
  });

  it("renders the algorithm name", async () => {
    mockMiningStatus(false);
    renderMining();
    await waitFor(() => {
      expect(screen.getByText("RandomX")).toBeInTheDocument();
    });
  });

  /**
   * A node that has not given this wallet the mining-control grant: the
   * controls name the grant and the exact command its operator runs, and
   * the page asks the node nothing more until the person connects again.
   * Red edit: keep the interval running while a grant is missing.
   */
  it("names a missing grant and its command, and never asks again on its own", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"cd".repeat(32)} --ceiling wallet mining-control`;
      let enrolled = false;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "get_mining_status") {
          return enrolled
            ? miningStatus(false)
            : { kind: "grant-missing", grant: "mining-control", command };
        }
        return null;
      }));
      renderMining();
      expect(await screen.findByText(command)).toBeInTheDocument();
      expect(screen.getByText("mining-control")).toBeInTheDocument();
      expect(screen.queryByText("Start Mining")).toBeNull();
      const reads = () =>
        vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_mining_status").length;
      expect(reads()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(reads()).toBe(1);

      enrolled = true;
      fireEvent.click(screen.getByRole("button", { name: "Connect again" }));
      await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("reconnect_node"));
      expect(await screen.findByText("Start Mining")).toBeInTheDocument();
      // The wallet's status is read again right after the reconnect, so the
      // banner does not keep a refusal the reconnect answered.
      const calls = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
      expect(calls[calls.indexOf("reconnect_node") + 1]).toBe("get_wallet_status");
      expect(screen.queryByText(command)).toBeNull();
      expect(reads()).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(reads()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * A read overtaken by a newer one changes nothing when it answers late.
   * The first read is still out when the person starts the miner, and the
   * start's read finds the grant missing; the first then fails. The grant
   * and its command stay shown, and the page asks the node nothing more
   * until "Connect again". Red edit: in `fetchStatus`, drop the `newest()`
   * check from the failure.
   */
  it("keeps a missing grant when an older read fails after it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"ef".repeat(32)} --ceiling wallet mining-control`;
      let failFirst: (why: string) => void = () => {};
      const first = new Promise((_, reject) => {
        failFirst = reject;
      });
      let reads = 0;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "get_mining_status") {
          reads += 1;
          return reads === 1 ? first : { kind: "grant-missing", grant: "mining-control", command };
        }
        return null;
      }));
      renderMining();
      fireEvent.click(screen.getByRole("button", { name: /Start Mining/ }));
      expect(await screen.findByText(command)).toBeInTheDocument();
      expect(reads).toBe(2);

      await act(async () => {
        failFirst("The node did not answer at this address.");
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(screen.getByText(command)).toBeInTheDocument();
      expect(screen.queryByText("The node did not answer at this address.")).toBeNull();
      expect(reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * The same for an older read that answers with a status: the grant the
   * newer read found missing stays shown. Red edit: in `fetchStatus`, drop
   * the `newest()` check from the answer.
   */
  it("keeps a missing grant when an older read answers after it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"ab".repeat(32)} --ceiling wallet mining-control`;
      let answerFirst: (status: unknown) => void = () => {};
      const first = new Promise((answer) => {
        answerFirst = answer;
      });
      let reads = 0;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "get_mining_status") {
          reads += 1;
          return reads === 1 ? first : { kind: "grant-missing", grant: "mining-control", command };
        }
        return null;
      }));
      renderMining();
      fireEvent.click(screen.getByRole("button", { name: /Start Mining/ }));
      expect(await screen.findByText(command)).toBeInTheDocument();
      expect(reads).toBe(2);

      await act(async () => {
        answerFirst(miningStatus(true));
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(screen.getByText(command)).toBeInTheDocument();
      expect(screen.queryByText("Stop Mining")).toBeNull();
      expect(reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * The poll goes on only if the latest answer says so (Bugbot on #110).
   * The poll's timer fires while Start's read is out, and that read finds
   * the grant missing: the poll sends nothing more, and the grant and its
   * command stay shown until "Connect again". Red edit: in the poll's
   * tick, decide from the effect's own flag alone, as the render-time
   * `live` did, which flips only at the render after the answer.
   */
  it("sends no read after an action's read finds the grant missing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"12".repeat(32)} --ceiling wallet mining-control`;
      let reads = 0;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "start_mining_cmd") return true;
        if (cmd !== "get_mining_status") return null;
        reads += 1;
        if (reads === 1) return miningStatus(false);
        return new Promise((resolve) =>
          setTimeout(
            () => resolve({ kind: "grant-missing", grant: "mining-control", command }),
            3_000,
          ),
        );
      }));
      renderMining();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });
      expect(reads).toBe(1);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Start Mining/ }));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(reads).toBe(2);
      // The poll's timer fires at 5 s, while Start's read is out.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(screen.getByText(command)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(reads).toBe(2);
      expect(screen.getByText(command)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * A node slower than the poll's beat is still read: the next read is
   * sent only after the one before has answered, so every answer is the
   * newest and is shown, the status and a missing grant alike. Red edit:
   * poll on a fixed beat again, each read sent 5 s after the last was sent
   * (the missing grant's read is then overtaken and never shown).
   */
  it("shows a slow node's answers, its status and then a missing grant", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"ab".repeat(32)} --ceiling wallet mining-control`;
      let reads = 0;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd !== "get_mining_status") return null;
        reads += 1;
        const answer =
          reads === 1 ? miningStatus(true) : { kind: "grant-missing", grant: "mining-control", command };
        return new Promise((resolve) => setTimeout(() => resolve(answer), 7_000));
      }));
      renderMining();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7_000);
      });
      expect(screen.getByText("SKL1test...")).toBeInTheDocument();
      expect(reads).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(reads).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7_000);
      });
      expect(screen.getByText(command)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * Connecting again to a node that then does not answer: the failure is
   * said in place of the grant's command, which the failed read no longer
   * vouches for, and the page polls again as it does after any failed
   * read. Red edit: leave `missing` set when a read fails.
   */
  it("says a failed read after connecting again, and polls again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const command = `shekyl-cli --network testnet rpc client set ${"cd".repeat(32)} --ceiling wallet mining-control`;
      const unreachable = "The node did not answer at this address.";
      let answers = true;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "get_mining_status") {
          return answers
            ? { kind: "grant-missing", grant: "mining-control", command }
            : rejected(unreachable);
        }
        return null;
      }));
      renderMining();
      expect(await screen.findByText(command)).toBeInTheDocument();
      const reads = () =>
        vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_mining_status").length;

      answers = false;
      fireEvent.click(screen.getByRole("button", { name: "Connect again" }));
      expect(await screen.findByText(unreachable)).toBeInTheDocument();
      expect(screen.queryByText(command)).toBeNull();
      expect(reads()).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(reads()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
