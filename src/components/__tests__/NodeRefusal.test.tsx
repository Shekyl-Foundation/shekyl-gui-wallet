import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import DaemonConnectingScreen from "../DaemonConnectingScreen";
import DaemonOfflineBanner from "../DaemonOfflineBanner";
import type { DaemonState } from "../../context/daemonState";
import type { StandingRefusal, WalletStatus } from "../../types/daemon";

vi.mock("../../context/useDaemon", () => ({
  useDaemon: vi.fn(),
}));
vi.mock("../../context/useWallet", () => ({
  useWallet: () => ({ lockWallet: vi.fn() }),
}));

import { useDaemon } from "../../context/useDaemon";

/** The backend's words for a key the node has not enrolled. */
const NOT_ENROLLED =
  "This node has not enrolled this wallet yet. On the node's computer, its operator runs: " +
  `shekyl-cli --network testnet rpc client add ${"ab".repeat(32)} wallet`;

/** The backend's words for a runtime that has gone. */
const RUNTIME_GONE =
  "The wallet's connection to the node has stopped working and cannot be opened again. " +
  "Close Shekyl Wallet and open it again.";

function status(words: string | null, remedy: StandingRefusal["remedy"] = "connect_again"): WalletStatus {
  const refusal = words === null ? null : { words, remedy };
  return {
    connected: false,
    wallet_open: true,
    wallet_name: "w",
    remote_endpoint: "192.0.2.7:11029",
    network: "testnet",
    address_prefix: "tshekyl",
    synced: false,
    catching_up: false,
    refusal,
  };
}

function daemon(over: Partial<DaemonState>): DaemonState {
  return {
    health: null,
    pqc: null,
    security: null,
    status: null,
    connected: false,
    hasEverConnected: false,
    waitingSeconds: 0,
    loading: false,
    error: null,
    refresh: vi.fn(),
    ...over,
  };
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(null);
});

/**
 * A node that refuses this wallet at every read is said in the backend's
 * words with "Connect again", never as a wait or a reconnection: the wallet
 * does not ask it again on its own (Copilot on #110). Connecting again asks
 * the backend to, and reads the status again. Red edits: in either
 * component, drop the refusal branch (the page says it waits, or that it
 * reconnects).
 */
describe("a node that refuses this wallet", () => {
  it("is said on the connecting screen, with Connect again, not as a wait", async () => {
    const state = daemon({ status: status(NOT_ENROLLED), waitingSeconds: 45 });
    vi.mocked(useDaemon).mockReturnValue(state);
    render(
      <MemoryRouter>
        <DaemonConnectingScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_ENROLLED);
    expect(screen.queryByText(/Waiting for the daemon to answer/)).toBeNull();
    expect(screen.queryByText("Taking longer than usual.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("reconnect_node");
    await waitFor(() => expect(state.refresh).toHaveBeenCalledTimes(1));
  });

  it("is said on the banner, with Connect again, not as reconnecting", async () => {
    const state = daemon({ status: status(NOT_ENROLLED), hasEverConnected: true });
    vi.mocked(useDaemon).mockReturnValue(state);
    render(<DaemonOfflineBanner />);
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_ENROLLED);
    expect(screen.queryByText(/reconnecting/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("reconnect_node");
    await waitFor(() => expect(state.refresh).toHaveBeenCalledTimes(1));
  });

  /**
   * The status is read again only once the backend has connected again: a
   * read sent before would answer for the old connection. Red edit: call
   * `refresh()` before awaiting `reconnect_node`.
   */
  it("reads the status again only after the reconnect", async () => {
    let reconnected: () => void = () => {};
    vi.mocked(invoke).mockImplementation(
      () =>
        new Promise((done) => {
          reconnected = () => done(null);
        }),
    );
    const state = daemon({ status: status(NOT_ENROLLED), hasEverConnected: true });
    vi.mocked(useDaemon).mockReturnValue(state);
    render(<DaemonOfflineBanner />);
    await userEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("reconnect_node");
    expect(state.refresh).not.toHaveBeenCalled();
    reconnected();
    await waitFor(() => expect(state.refresh).toHaveBeenCalledTimes(1));
  });

  /**
   * A refusal only a restart ends (the app's runtime has gone) is said in
   * its words, and "Connect again" is not offered: it cannot help. Red
   * edit: in `NodeRefusal`, show the button whatever the remedy.
   */
  it("offers no Connect again when only a restart ends it", () => {
    const state = daemon({ status: status(RUNTIME_GONE, "restart"), hasEverConnected: true });
    vi.mocked(useDaemon).mockReturnValue(state);
    render(<DaemonOfflineBanner />);
    expect(screen.getByRole("alert")).toHaveTextContent(RUNTIME_GONE);
    expect(screen.queryByRole("button", { name: "Connect again" })).toBeNull();
    expect(screen.queryByText(/reconnecting/)).toBeNull();
  });

  it("says a restart on the connecting screen without blaming the node", () => {
    vi.mocked(useDaemon).mockReturnValue(daemon({ status: status(RUNTIME_GONE, "restart") }));
    render(
      <MemoryRouter>
        <DaemonConnectingScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(RUNTIME_GONE);
    expect(screen.queryByText("The node does not let this wallet in")).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect again" })).toBeNull();
    expect(screen.queryByText(/Waiting for the daemon to answer/)).toBeNull();
  });

  it("leaves a node that is only away to the wait and the reconnection", () => {
    vi.mocked(useDaemon).mockReturnValue(daemon({ status: status(null), hasEverConnected: true }));
    render(<DaemonOfflineBanner />);
    expect(screen.getByText(/Daemon unreachable — reconnecting/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect again" })).toBeNull();
  });
});
