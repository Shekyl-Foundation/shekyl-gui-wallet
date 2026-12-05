import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import NodeAddress from "../NodeAddress";
import type { DaemonConnection, NodeAccess } from "../../types/node";
import { answering } from "../../test/tauri";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

function on(network: string): DaemonConnection {
  return { remote: null, warnings: [], network, bundle_imported: false };
}

const TESTNET: NodeAccess = {
  fingerprint: "ab".repeat(32),
  command: `shekyl-cli rpc client add ${"ab".repeat(32)}`,
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("NodeAddress — this account's key", () => {
  /**
   * The key shown is the network's that the heading names. After a switch,
   * the previous network's fingerprint and command are gone at once, not
   * left beside the new heading until the new key is read: an operator
   * would enroll the wrong key. Red edit: drop the panel's `key`.
   */
  it("shows no other network's key after a switch", async () => {
    let read: () => Promise<NodeAccess> = () => Promise.resolve(TESTNET);
    vi.mocked(invoke).mockImplementation(
      answering((cmd: string) => (cmd === "node_access" ? read() : null)),
    );
    const { rerender } = render(<NodeAddress connection={on("testnet")} onApplied={() => {}} />);
    expect(await screen.findByText(TESTNET.fingerprint)).toBeInTheDocument();
    expect(screen.getByText(TESTNET.command)).toBeInTheDocument();

    // The new network's key is still being read.
    read = () => new Promise<NodeAccess>(() => {});
    rerender(<NodeAddress connection={on("stagenet")} onApplied={() => {}} />);
    expect(screen.getByText("This wallet’s key on stagenet")).toBeInTheDocument();
    expect(screen.queryByText(TESTNET.fingerprint)).not.toBeInTheDocument();
    expect(screen.queryByText(TESTNET.command)).not.toBeInTheDocument();
  });
});
