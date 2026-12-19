import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi } from "vitest";
import Header from "../Header";
import TestnetBanner from "../TestnetBanner";
import type { WalletStatus } from "../../types/daemon";

vi.mock("../../context/useDaemon", () => ({
  useDaemon: vi.fn(),
}));

import { useDaemon } from "../../context/useDaemon";

/** The wallet on `network`, with no node answering. */
function onNetwork(network: string) {
  const status: WalletStatus = {
    connected: false,
    wallet_open: true,
    wallet_name: "w",
    remote_endpoint: null,
    network,
    address_prefix: "shekyl",
    synced: false,
    catching_up: false,
    refusal: null,
  };
  vi.mocked(useDaemon).mockReturnValue({
    health: null,
    pqc: null,
    security: null,
    status,
    connected: false,
    hasEverConnected: false,
    waitingSeconds: 0,
    loading: false,
    error: null,
    refresh: vi.fn(),
  });
}

describe("TestnetBanner", () => {
  it("renders nothing on mainnet", () => {
    onNetwork("mainnet");

    const { container } = render(<TestnetBanner />);
    expect(container.innerHTML).toBe("");
  });

  /**
   * **The banner sends no one to a faucet that does not exist.** There is
   * no testnet faucet, so the banner links nowhere. Red edit: restore the
   * "Get test SKL" link to the unresolvable faucet host.
   */
  it("renders the testnet warning with no faucet link", () => {
    onNetwork("testnet");

    render(<TestnetBanner />);

    expect(screen.getByText(/TestNet Active/)).toBeInTheDocument();
    // No launch date: a date in the banner goes stale (Rick, 2026-11-17).
    expect(screen.queryByText(/Mainnet/)).toBeNull();
    expect(screen.queryByText("Get test SKL")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders stagenet banner", () => {
    onNetwork("stagenet");

    render(<TestnetBanner />);

    expect(screen.getByText(/StageNet/)).toBeInTheDocument();
  });
});

// Red edit: read the network from the node's answer, "mainnet" when there is
// none, and a testnet wallet whose node is away is called a mainnet one.
describe("Header's network badge", () => {
  it("names the wallet's network while no node answers", () => {
    onNetwork("testnet");
    render(<Header />, { wrapper: MemoryRouter });
    expect(screen.getByText("testnet")).toBeInTheDocument();
    expect(screen.queryByText("mainnet")).toBeNull();
    expect(screen.getByText("Daemon unavailable")).toBeInTheDocument();
  });

  it("names no network before the first status read", () => {
    onNetwork("testnet");
    vi.mocked(useDaemon).mockReturnValue({ ...useDaemon(), status: null, loading: true });
    render(<Header />, { wrapper: MemoryRouter });
    expect(screen.queryByText(/^(mainnet|testnet|stagenet)$/)).toBeNull();
  });
});
