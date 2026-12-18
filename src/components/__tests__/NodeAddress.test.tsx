import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import NodeAddress from "../NodeAddress";
import type { DaemonConnection, NodeAccess } from "../../types/node";
import { answering } from "../../test/tauri";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

function on(network: string): DaemonConnection {
  return { remote: null, warnings: [], network, bundle_imported: false, reads: "own" };
}

const TESTNET: NodeAccess = {
  fingerprint: "ab".repeat(32),
  command: `shekyl-cli --network testnet rpc client add ${"ab".repeat(32)}`,
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("NodeAddress — this account's key", () => {
  /**
   * The key shown is the network's that the heading names. After a switch,
   * the previous network's fingerprint and command are gone at once, not
   * left beside the new heading until the new key is read: an operator
   * would enroll the wrong key. Each read names the network it is shown
   * under, so a read that crosses a change of network on the backend still
   * reads the heading's key. Red edits: drop the panel's `key`; drop the
   * `network` from its `node_access` read.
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
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("node_access", { network: "testnet" });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("node_access", { network: "stagenet" });
  });
});

describe("NodeAddress — a kept node whose bundle is gone", () => {
  /**
   * A node kept from an earlier session whose bundle was removed is still
   * the node the wallet reads: the editor shows its address and proxy, says
   * the bundle is to be imported, and offers this computer's node only as
   * the person's own choice (the backend half is
   * `a_kept_node_whose_bundle_is_gone_is_said_and_never_read_around`). Red
   * edit: in `NodeAddress`, show the kept address only when its bundle is
   * imported (`connection?.bundle_imported ? connection.remote?.endpoint :
   * undefined`).
   */
  it("shows the kept node and asks for its bundle", async () => {
    const kept: DaemonConnection = {
      remote: { endpoint: "192.168.1.20:12029", socks: "127.0.0.1:9050" },
      warnings: [],
      network: "testnet",
      bundle_imported: false,
      reads: "remote",
    };
    vi.mocked(invoke).mockImplementation(
      answering((cmd: string) => (cmd === "node_access" ? TESTNET : null)),
    );
    render(<NodeAddress connection={kept} onApplied={() => {}} />);
    // The key panel's read settles first: the key is the account's to show.
    expect(await screen.findByText(TESTNET.fingerprint)).toBeInTheDocument();
    expect(screen.getByLabelText("Node address")).toHaveValue("192.168.1.20:12029");
    expect(screen.getByDisplayValue("127.0.0.1:9050")).toBeInTheDocument();
    expect(
      screen.getByText(
        "A node on another computer is read only once its operator’s bundle is imported.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use this computer’s node" })).toBeInTheDocument();
  });
});

describe("NodeAddress — the hint under an empty address", () => {
  /**
   * Under a service, the hint names the service: the wallet starts no node
   * then, and "the one the wallet starts" was untrue (the Windows service
   * run, RT-W14 item 1). The wallet's own node keeps its hint. Red edit:
   * choose the hint on `remoteNode` alone, as before.
   */
  it("names the service when this computer's node runs as one", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => null));
    const { rerender } = render(
      <NodeAddress connection={{ ...on("stagenet"), reads: "service" }} onApplied={() => {}} />,
    );
    expect(
      await screen.findByText(
        "This computer’s node, which runs as a service: the wallet reads it and starts no node of its own.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("This computer’s node, the one the wallet starts.")).toBeNull();

    rerender(<NodeAddress connection={on("stagenet")} onApplied={() => {}} />);
    expect(screen.getByText("This computer’s node, the one the wallet starts.")).toBeInTheDocument();
  });
});
