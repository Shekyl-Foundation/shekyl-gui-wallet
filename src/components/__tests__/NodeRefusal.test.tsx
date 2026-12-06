import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import DaemonConnectingScreen from "../DaemonConnectingScreen";
import DaemonOfflineBanner from "../DaemonOfflineBanner";
import type { DaemonState } from "../../context/daemonState";
import type { WalletStatus } from "../../types/daemon";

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
  `shekyl-cli rpc client add ${"ab".repeat(32)} wallet`;

function status(refusal: string | null): WalletStatus {
  return {
    connected: false,
    wallet_open: true,
    wallet_name: "w",
    remote_endpoint: "192.0.2.7:11029",
    network: "testnet",
    synced: false,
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

  it("leaves a node that is only away to the wait and the reconnection", () => {
    vi.mocked(useDaemon).mockReturnValue(daemon({ status: status(null), hasEverConnected: true }));
    render(<DaemonOfflineBanner />);
    expect(screen.getByText(/Daemon unreachable — reconnecting/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect again" })).toBeNull();
  });
});
