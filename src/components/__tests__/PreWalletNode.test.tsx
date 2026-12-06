import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import PreWalletNode from "../PreWalletNode";
import type { DaemonConnection, NodeStatus, RemoteInput } from "../../types/node";
import { answering, rejected, settle } from "../../test/tauri";

const FOUND =
  "A Shekyl node of yours is already running on mainnet. This wallet uses only the node it starts itself.";

function status(over: Partial<NodeStatus>): NodeStatus {
  return {
    state: "found",
    message: FOUND,
    network: "mainnet",
    can_force_stop: false,
    can_stop_waiting: false,
    payout_fault: null,
    ...over,
  };
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("PreWalletNode", () => {
  /**
   * Before any wallet is open the node's notice and its acts are there, so
   * a found node, a failed start or a held directory can be dealt with
   * where a wallet is created or opened. Red edit: drop `<NodeNotice />`.
   */
  it("shows the node's notice and its acts before a wallet is open", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) =>
      cmd === "daemon_status" ? status({}) : null,
    ));
    render(<PreWalletNode />);
    expect(await screen.findByText(FOUND)).toBeInTheDocument();
    expect(screen.getByText("Stop it and start the wallet’s own")).toBeInTheDocument();
  });

  /** The network a wallet will be made on can be chosen before one is open. */
  it("switches the node's network before a wallet is open", async () => {
    let current: DaemonConnection = {
      remote: null,
      warnings: [],
      network: "mainnet",
      bundle_imported: false,
      reads: "own",
    };
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
      if (cmd === "daemon_status") return status({ state: "running", message: null });
      if (cmd === "daemon_connection_disclosures") return current;
      if (cmd === "set_daemon_connection") {
        current = { remote: null, warnings: [], network: (args as { network: string }).network, bundle_imported: false, reads: "own" };
        return current;
      }
      return null;
    }));
    render(<PreWalletNode />);
    const mainnet = await screen.findByRole("button", { name: "mainnet" });
    await waitFor(() => expect(mainnet).toHaveAttribute("aria-pressed", "true"));
    await userEvent.click(screen.getByRole("button", { name: "testnet" }));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_connection", {
      network: "testnet",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "testnet" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  /**
   * A read of the connection asked before a switch and answered after it is
   * stale: the switch's answer stands, and the bar stays on the new network
   * (finding on #80). Red edit: drop the generation check from the read.
   */
  it("keeps a switch over a read answered after it", async () => {
    let answerHeld: (value: unknown) => void = () => {};
    let reads = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "daemon_status") return status({ state: "running", message: null });
      if (cmd === "daemon_connection_disclosures") {
        reads += 1;
        if (reads === 1) return { remote: null, warnings: [], network: "mainnet", bundle_imported: false };
        // The second read is held, and answered with the old network after
        // the switch has been applied.
        return new Promise((resolve) => {
          answerHeld = resolve;
        });
      }
      if (cmd === "set_daemon_connection") {
        return { remote: null, warnings: [], network: (args as { network: string }).network, bundle_imported: false };
      }
      return null;
    });
    render(<PreWalletNode />);
    const mainnet = await screen.findByRole("button", { name: "mainnet" });
    await waitFor(() => expect(mainnet).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(reads).toBe(2), { timeout: 4000 });

    await userEvent.click(screen.getByRole("button", { name: "testnet" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "testnet" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    await settle(() => {
      answerHeld({ remote: null, warnings: [], network: "mainnet", bundle_imported: false });
    });
    expect(screen.getByRole("button", { name: "testnet" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "mainnet" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  /**
   * A node on another computer can be named before a wallet is open
   * (finding on #71): a service node that has not enrolled this account
   * refuses every open, and Settings is reached only with a wallet open,
   * so without this there is no way to a node that works. The node goes
   * with the network in effect, and a refusal is said. Red edit: drop the
   * editor from the bar.
   */
  it("names a node on another computer before a wallet is open", async () => {
    let current: DaemonConnection = {
      remote: null,
      warnings: [],
      network: "testnet",
      bundle_imported: true,
      reads: "service",
    };
    let refuse = false;
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
      if (cmd === "daemon_status") {
        return status({ state: "service", message: "runs as a service", network: "testnet" });
      }
      if (cmd === "daemon_connection_disclosures") return current;
      if (cmd === "set_daemon_connection") {
        if (refuse) return rejected("That address is not a node address.");
        const { remote, network } = args as { remote?: RemoteInput; network: string };
        current = { remote: remote ?? null, warnings: [], network, bundle_imported: true, reads: remote ? "remote" : "service" };
        return current;
      }
      return null;
    }));
    render(<PreWalletNode />);
    expect(await screen.findByText("Node: this computer’s")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change node" }));
    const field = screen.getByPlaceholderText("Empty: this computer’s node");
    const save = screen.getByRole("button", { name: /save & reconnect/i });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.type(field, "192.168.1.20:11029");
    await userEvent.click(save);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_connection", {
      network: "testnet",
      remote: { endpoint: "192.168.1.20:11029", socks: null },
    });
    expect(await screen.findByText("Node: 192.168.1.20:11029")).toBeInTheDocument();

    refuse = true;
    await userEvent.click(screen.getByRole("button", { name: "Use this computer’s node" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That address is not a node address.",
    );
  });
});
