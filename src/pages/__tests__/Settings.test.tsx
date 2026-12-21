import { useContext, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { DaemonProvider } from "../../context/DaemonContext";
import { TorProvider } from "../../context/TorContext";
import { WalletContext } from "../../context/walletState";
import Settings from "../Settings";
import { answering, rejected } from "../../test/tauri";
import type { DaemonConnection, NodeAccess, NodeReads, RemoteInput } from "../../types/node";

/** The operator statement, as the backend returns it (core's words). */
const OPERATOR_WARNING =
  "Whoever runs the node at 192.0.2.7:11029 sees which blocks this wallet asks for " +
  "and what it broadcasts.";

/** This account's key, as `node_access` reads it. */
const ACCESS: NodeAccess = {
  fingerprint: "ab".repeat(32),
  command: `shekyl-cli --network testnet rpc client add ${"ab".repeat(32)} wallet`,
};

/** A connection of the backend's shape. */
function connection(over: Partial<DaemonConnection> = {}): DaemonConnection {
  return {
    remote: null,
    warnings: [],
    network: "mainnet",
    bundle_imported: true,
    reads: "own",
    ...over,
  };
}

/**
 * `warnings` is what the backend establishes about the node in effect:
 * empty for this computer's node, the operator statement for a node on
 * another computer.
 */
function mockDaemon(warnings: string[], applied: string[] = warnings) {
  // The connection in effect, as the backend keeps it: a later read of it
  // gives what the last save set.
  let current = connection({ warnings });
  vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
    if (cmd === "daemon_connection_disclosures") return current;
    if (cmd === "node_access") return ACCESS;
    if (cmd === "set_daemon_connection") {
      const { remote, network } = args as { remote?: RemoteInput; network: string };
      current = remote
        ? connection({ remote, warnings: applied, network })
        : connection({ warnings, network });
      return current;
    }
    return null;
  }));
}

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(openDialog).mockReset();
});

function renderSettings() {
  return render(
    <DaemonProvider>
      <TorProvider>
        <Settings />
      </TorProvider>
    </DaemonProvider>,
  );
}

describe("Settings — daemon disclosure", () => {
  it("says nothing about a daemon on this machine", async () => {
    mockDaemon([]);
    renderSettings();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith(
        "daemon_connection_disclosures",
      ),
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  /**
   * A wallet that starts pointed at a node on another computer says so on
   * sight, not only in the session where the node was named.
   */
  it("shows the operator statement for a node already named", async () => {
    mockDaemon([OPERATOR_WARNING]);
    renderSettings();
    expect(await screen.findByText(/Whoever runs the node/)).toBeInTheDocument();
  });

  /**
   * The fields are what "Save & Reconnect" writes back, so they have to
   * show the node actually in effect. Showing the default beside a warning
   * about the named node would revert the person's choice the next time
   * they pressed the button. Red edit: drop the node in effect from the
   * fields' values.
   */
  it("loads the node in effect, not the default", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") {
        return connection({
          remote: { endpoint: "192.0.2.7:11029", socks: "127.0.0.1:9050" },
          warnings: [OPERATOR_WARNING],
        });
      }
      return null;
    }));
    renderSettings();
    expect(await screen.findByDisplayValue("192.0.2.7:11029")).toBeInTheDocument();
    expect(screen.getByDisplayValue("127.0.0.1:9050")).toBeInTheDocument();
  });

  /** The point of configuration: it is said as the node is saved. */
  it("shows the operator statement when a node on another computer is saved", async () => {
    mockDaemon([], [OPERATOR_WARNING]);
    renderSettings();
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith(
        "daemon_connection_disclosures",
      ),
    );
    expect(screen.queryByRole("status")).toBeNull();

    const field = await screen.findByPlaceholderText("Empty: this computer’s node");
    await userEvent.type(field, "192.0.2.7:11029");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /save & reconnect/i })).toBeEnabled(),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /save & reconnect/i }),
    );
    expect(await screen.findByText(/Whoever runs the node/)).toBeInTheDocument();
  });
});

describe("Settings — which node", () => {
  /**
   * This computer's node shows no address: saving an empty field keeps
   * it, and no node is sent. A typed address is sent, with the SOCKS proxy
   * when one is typed, and the way back is offered. Red edit: send the
   * fields on every save, empty included.
   */
  it("sends a node only when one was typed", async () => {
    mockDaemon([]);
    renderSettings();
    const save = await screen.findByRole("button", { name: /save & reconnect/i });
    const field = await screen.findByPlaceholderText("Empty: this computer’s node");
    expect(field).toHaveValue("");
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_connection", {
      network: "mainnet",
    });
    expect(screen.getByText("This computer’s node, the one the wallet starts.")).toBeInTheDocument();

    await userEvent.type(field, "exampleonionaddress.onion:11029");
    await userEvent.type(screen.getByPlaceholderText("127.0.0.1:9050"), " 127.0.0.1:9050 ");
    await userEvent.click(save);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_connection", {
      network: "mainnet",
      remote: { endpoint: "exampleonionaddress.onion:11029", socks: "127.0.0.1:9050" },
    });
    expect(
      await screen.findByText(
        "A node on another computer: the wallet reads it over its own encrypted connection.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use this computer’s node" })).toBeInTheDocument();
  });
});

describe("Settings — a node on another computer", () => {
  /**
   * The node's bundle is imported from the file the person picks, for the
   * wallet's network, and the page then says it is imported. Red edit:
   * drop the network from the import.
   */
  it("imports the node's bundle for the wallet's network", async () => {
    let current = connection({ bundle_imported: false });
    vi.mocked(openDialog).mockResolvedValue("/picked/node-bundle.txt");
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") return current;
      if (cmd === "import_node_bundle") {
        current = connection({ bundle_imported: true });
        return current;
      }
      return null;
    }));
    renderSettings();
    const importButton = await screen.findByRole("button", {
      name: "Import the node’s bundle…",
    });
    await waitFor(() => expect(importButton).toBeEnabled());
    await userEvent.click(importButton);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("import_node_bundle", {
      network: "mainnet",
      path: "/picked/node-bundle.txt",
    });
    expect(
      await screen.findByText("Imported for mainnet. Import again to replace it."),
    ).toBeInTheDocument();
  });

  /** A bundle the backend refuses is said in its words. */
  it("says why a bundle was not imported", async () => {
    vi.mocked(openDialog).mockResolvedValue("/picked/not-a-bundle.txt");
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") return connection({ bundle_imported: false });
      if (cmd === "import_node_bundle") return rejected("That file is not a node's bundle.");
      return null;
    }));
    renderSettings();
    const importButton = await screen.findByRole("button", {
      name: "Import the node’s bundle…",
    });
    await waitFor(() => expect(importButton).toBeEnabled());
    await userEvent.click(importButton);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That file is not a node's bundle.",
    );
  });

  /**
   * This account's key is shown with the command its operator runs, and
   * "Connect again" drops the held connection, so a node that has since
   * enrolled the key is asked anew. Red edit: drop the panel from the
   * editor.
   */
  it("shows this account's key and the operator's command, and connects again", async () => {
    mockDaemon([]);
    renderSettings();
    expect(await screen.findByText(ACCESS.fingerprint)).toBeInTheDocument();
    expect(screen.getByText(ACCESS.command)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("reconnect_node");
    expect(
      await screen.findByText("The wallet asks the node again on its next read."),
    ).toBeInTheDocument();
  });
});

/**
 * A key that could not be read when the panel opened is read again when the
 * person connects again, so a key file that reads again is shown with its
 * command without leaving the page (Copilot on #110). The wallet's status is
 * read again right after the reconnect, so the banner does not keep a
 * refusal the reconnect answered until the next poll. Red edits: drop the
 * read of `node_access` from the panel's `reconnect`; drop its `refresh()`.
 */
describe("Settings — a key read again", () => {
  it("shows the key once it reads, when the person connects again", async () => {
    let reads = 0;
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") return connection();
      if (cmd === "node_access") {
        reads += 1;
        return reads === 1 ? rejected("The key file could not be read.") : ACCESS;
      }
      return null;
    }));
    renderSettings();
    expect(await screen.findByText("The key file could not be read.")).toBeInTheDocument();
    expect(screen.queryByText(ACCESS.fingerprint)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(await screen.findByText(ACCESS.fingerprint)).toBeInTheDocument();
    expect(screen.getByText(ACCESS.command)).toBeInTheDocument();
    expect(screen.queryByText("The key file could not be read.")).toBeNull();
    expect(reads).toBe(2);
    const calls = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(calls[calls.indexOf("reconnect_node") + 1]).toBe("get_wallet_status");
  });
});

describe("Settings — network", () => {
  it("switches by network alone, keeping this computer's node", async () => {
    mockDaemon([]);
    renderSettings();
    const testnet = await screen.findByRole("button", { name: "testnet" });
    await waitFor(() => expect(testnet).toBeEnabled());
    fireEvent.click(testnet);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "testnet" })).toHaveClass("border-gold-500"),
    );
    expect(screen.getByPlaceholderText("Empty: this computer’s node")).toHaveValue("");
    // No URL rides the switch: the wallet's node follows the network.
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_connection", {
      network: "testnet",
    });
  });

  it("shows why a switch waits while a wallet is open", async () => {
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") {
        return connection({ network: "testnet" });
      }
      if (cmd === "set_daemon_connection") {
        return rejected("The open wallet is on testnet. Close it before switching to mainnet: a wallet belongs to one network.");
      }
      return null;
    }));
    renderSettings();
    const mainnet = await screen.findByRole("button", { name: "mainnet" });
    await waitFor(() => expect(mainnet).toBeEnabled());
    fireEvent.click(mainnet);
    expect(
      await screen.findByText(/Close it before switching to mainnet/),
    ).toBeInTheDocument();
  });

  /**
   * The network is the backend's, read with the connection, and never the
   * node's health (finding on #71): with the node away there is no health,
   * and a testnet wallet's page must still say testnet and save a node
   * address on testnet. Red edit: take the network from `health`, falling
   * back to mainnet (the save then names mainnet, which the backend
   * refuses for a testnet wallet).
   */
  it("takes the network from the backend, with no node answering", async () => {
    let asked: unknown = null;
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
      if (cmd === "daemon_connection_disclosures") {
        return connection({ network: "testnet" });
      }
      if (cmd === "get_chain_health") return rejected("The wallet's node is not running.");
      if (cmd === "set_daemon_connection") {
        asked = args;
        return connection({ remote: (args as { remote: RemoteInput }).remote, network: "testnet" });
      }
      return null;
    }));
    renderSettings();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "testnet" })).toHaveClass("border-gold-500"),
    );
    expect(screen.getByRole("button", { name: "mainnet" })).not.toHaveClass("border-gold-500");
    await userEvent.type(
      screen.getByPlaceholderText("Empty: this computer’s node"),
      "127.0.0.1:12030",
    );
    await userEvent.click(screen.getByRole("button", { name: /save & reconnect/i }));
    await waitFor(() =>
      expect(asked).toEqual({
        network: "testnet",
        remote: { endpoint: "127.0.0.1:12030", socks: null },
      }),
    );
  });

  /**
   * A node address the backend refuses is said in its words, and the field
   * keeps what was typed (finding on #71: the refusal was dropped). With a
   * wallet open the node it uses does not change until it is closed. Red
   * edit: an empty `catch` in the editor's save.
   */
  it("shows why a node address was not saved", async () => {
    const refusal =
      "Close the wallet before changing the node it uses: an open wallet keeps the node it was opened on.";
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "daemon_connection_disclosures") {
        return connection({ network: "testnet" });
      }
      if (cmd === "set_daemon_connection") return rejected(refusal);
      return null;
    }));
    renderSettings();
    const field = await screen.findByPlaceholderText("Empty: this computer’s node");
    await userEvent.type(field, "127.0.0.1:12030");
    const save = screen.getByRole("button", { name: /save & reconnect/i });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    expect(field).toHaveValue("127.0.0.1:12030");
  });
});

describe("Settings — closing the wallet", () => {
  /**
   * An open wallet keeps its node and its network, and the page says to
   * close it to change either: the button that closes it is on this page
   * and does. Red edit: drop the button's handler (it was drawn without
   * one, and a person told to close the wallet had no way to).
   */
  it("closes the wallet from the page that says to", async () => {
    mockDaemon([]);
    const lockWallet = vi.fn(() => Promise.resolve({ locked: true as const }));
    function WithLock({ children }: { children: ReactNode }) {
      const wallet = useContext(WalletContext);
      return (
        <WalletContext.Provider value={{ ...wallet, lockWallet }}>
          {children}
        </WalletContext.Provider>
      );
    }
    render(
      <WithLock>
        <DaemonProvider>
          <TorProvider>
            <Settings />
          </TorProvider>
        </DaemonProvider>
      </WithLock>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Close Wallet" }));
    expect(lockWallet).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  /**
   * A close that could not finish leaves the wallet open, and the page
   * says why in the backend's words, under the button that tried. Red
   * edit: drop the refusal's line (the old lock ignored the error and the
   * person was shown nothing while the wallet stayed open).
   */
  it("says why a close that could not finish left the wallet open", async () => {
    mockDaemon([]);
    const refusal =
      "the wallet could not close: a send or a stake is still using it; " +
      "it is still open — close it again once that finishes";
    const lockWallet = vi.fn(() => Promise.resolve({ locked: false as const, refusal }));
    function WithLock({ children }: { children: ReactNode }) {
      const wallet = useContext(WalletContext);
      return (
        <WalletContext.Provider value={{ ...wallet, lockWallet }}>
          {children}
        </WalletContext.Provider>
      );
    }
    render(
      <WithLock>
        <DaemonProvider>
          <TorProvider>
            <Settings />
          </TorProvider>
        </DaemonProvider>
      </WithLock>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Close Wallet" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
  });
});

describe("Settings — the wallet's node", () => {
  const NOT_YET =
    "Keeping the node running after the wallet closes is not yet implemented. " +
    "The node this wallet starts stops when the wallet closes.";

  /** Core's rendering, as the backend passes it through. */
  const TOR_TEXT =
    "Your transactions wait on this node until Tor can carry them. " +
    "Peers are known; none has answered through Tor for 2 minutes.";

  let inbound = false;

  function mockNode(
    state: string,
    {
      remote = null,
      torFix = null,
      reads = remote ? "remote" : "own",
    }: { remote?: RemoteInput | null; torFix?: unknown; reads?: NodeReads } = {},
  ) {
    inbound = false;
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
      if (cmd === "daemon_connection_disclosures") {
        return connection({ remote, network: "testnet", reads });
      }
      if (cmd === "get_daemon_settings") {
        return { data_dir: null, tor_fix: torFix, clearnet_inbound: inbound };
      }
      if (cmd === "daemon_status") {
        return { state, message: null, network: "testnet", can_force_stop: state === "running", can_stop_waiting: false, payout_fault: null };
      }
      if (cmd === "set_daemon_settings") {
        const asked = args as Record<string, unknown>;
        if ("clearnetInbound" in asked) {
          inbound = asked.clearnetInbound as boolean;
          return { data_dir: null, clearnet_inbound: inbound };
        }
        expect(asked).toEqual({ keepRunningOnExit: true });
        return rejected(NOT_YET);
      }
      if (cmd === "get_tor_status") {
        return { shown: true, text: TOR_TEXT, names_clock: false, sends: "held", fixes: [] };
      }
      return null;
    }));
  }

  it("says where the wallet's node stands, and on which network", async () => {
    mockNode("running");
    renderSettings();
    expect(
      await screen.findByText("The wallet’s node is running (testnet)"),
    ).toBeInTheDocument();
  });

  it("says a found node is not the wallet's own", async () => {
    mockNode("found");
    renderSettings();
    expect(
      await screen.findByText(
        "Another node of yours is running; the wallet’s own is not (testnet)",
      ),
    ).toBeInTheDocument();
  });

  /**
   * The setting stays where people look for it and answers in the backend's
   * words; it never shows as on.
   */
  it("answers the keep-running switch with not yet implemented", async () => {
    mockNode("running");
    renderSettings();
    const toggle = await screen.findByRole("switch", {
      name: "Keep daemon running after wallet closes",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(await screen.findByText(NOT_YET)).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  /**
   * The inbound clearnet listener is off by default and can be turned on:
   * the switch asks the backend, which keeps it and starts the node again
   * (Rick, 2026-11-17).
   */
  it("starts with incoming clearnet connections off and turns them on", async () => {
    mockNode("running");
    renderSettings();
    const toggle = await screen.findByRole("switch", {
      name: "Accept incoming connections over clearnet",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("set_daemon_settings", {
      clearnetInbound: true,
    });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  });

  /**
   * The fix in force is the wallet's own node's, and its way back restarts
   * that node: it is shown while the wallet reads that node, and not beside
   * the read of a node address a person typed (finding on #73) or of this
   * computer's node run as a service, which also names no node address
   * (Copilot on #110). Red edits: pass the kept fix whatever the
   * connection; gate it on a named node alone (`connection?.remote`).
   */
  it("shows the wallet's own node's Tor fix only while it reads that node", async () => {
    const operator = { fix: "operator", tor_socks: "127.0.0.1:9050" };
    mockNode("running", { torFix: operator });
    const { unmount } = renderSettings();
    expect(await screen.findByTestId("tor-fix-in-force")).toHaveTextContent("127.0.0.1:9050");
    unmount();

    mockNode("running", {
      remote: { endpoint: "192.0.2.7:11029", socks: null },
      torFix: operator,
    });
    renderSettings();
    expect(await screen.findByTestId("tor-read")).toHaveTextContent(TOR_TEXT);
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Empty: this computer’s node")).toHaveValue(
        "192.0.2.7:11029",
      ),
    );
    expect(screen.queryByTestId("tor-fix-in-force")).toBeNull();
    expect(screen.queryByText("Use the bundled Tor again")).toBeNull();
    cleanup();

    mockNode("service", { torFix: operator, reads: "service" });
    renderSettings();
    expect(await screen.findByTestId("tor-read")).toHaveTextContent(TOR_TEXT);
    expect(
      await screen.findByText(
        "This computer’s node runs as a service; the wallet starts none beside it (testnet)",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("tor-fix-in-force")).toBeNull();
    expect(screen.queryByText("Use the bundled Tor again")).toBeNull();
  });

  /** The Tor read is the backend's text, shown as it came. */
  it("shows the node's Tor state in the backend's words", async () => {
    mockNode("running");
    renderSettings();
    expect(await screen.findByTestId("tor-read")).toHaveTextContent(TOR_TEXT);
  });

  /**
   * A read slower than the page's beat is still shown (finding on #71).
   * The node's state takes longer than the two seconds between reads: the
   * next read is asked for only once this one has finished, so it is never
   * numbered out by a read begun behind it. Red edit: read on a fixed
   * `setInterval` (each slow answer is dropped for the next, for ever).
   * The Tor read is the Tor context's here, on its own beat.
   */
  it("shows a node state read slower than its beat", async () => {
    mockNode("running");
    const answer = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "daemon_status") {
        await new Promise((done) => setTimeout(done, 2600));
      }
      return answer(cmd, args as never);
    });
    renderSettings();
    expect(
      await screen.findByText("The wallet’s node is running (testnet)", {}, { timeout: 6000 }),
    ).toBeInTheDocument();
  }, 10000);
});
