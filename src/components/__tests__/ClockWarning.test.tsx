import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi } from "vitest";
import ClockWarning from "../ClockWarning";
import Header from "../Header";
import { TorContext } from "../../context/torState";
import type { ChainHealth, WalletStatus } from "../../types/daemon";
import type { TorRead } from "../../types/tor";

vi.mock("../../context/useDaemon", () => ({ useDaemon: vi.fn() }));

import { useDaemon } from "../../context/useDaemon";

const HEALTH: ChainHealth = {
  height: 1199,
  hash: "00",
  difficulty: "1",
  tx_count: 0,
  txpool_count: 0,
  synchronized: true,
  clock: { state: "keeping" },
  emission: "0",
  emission_multiplier: 1,
  burn: 0,
  burn_total: "0",
  stake_share: 1,
  block_spacing: 120,
  network: "testnet",
  last_block: null,
  curve_tree: null,
};

const STATUS: WalletStatus = {
  connected: true,
  wallet_open: true,
  wallet_name: "w",
  remote_endpoint: null,
  network: "testnet",
  address_prefix: "tshekyl",
  synced: true,
  catching_up: false,
  refusal: null,
};

const TOR_CLOCK: TorRead = {
  shown: true,
  text: "This computer's clock is 23 hours behind the Tor network's.",
  names_clock: true,
  sends: "held",
  fixes: [],
};

function show(
  health: Partial<ChainHealth> | null,
  { status = {}, tor = null }: { status?: Partial<WalletStatus> | null; tor?: TorRead | null } = {},
) {
  vi.mocked(useDaemon).mockReturnValue({
    health: health && { ...HEALTH, ...health },
    pqc: null,
    security: null,
    status: status && { ...STATUS, ...status },
    connected: health !== null,
    hasEverConnected: true,
    waitingSeconds: 0,
    loading: false,
    error: null,
    refresh: vi.fn(),
  });
  return render(
    <MemoryRouter>
      <TorContext.Provider value={{ read: tor, error: null, refresh: () => {} }}>
        <Header />
        <ClockWarning />
      </TorContext.Provider>
    </MemoryRouter>,
  );
}

const warning = () => screen.queryByTestId("clock-warning");

describe("a node whose clock appears to be behind", () => {
  it("says nothing while nothing says the clock is slow, or no node answers", () => {
    const { unmount } = show({});
    expect(warning()).toBeNull();
    expect(screen.getByText("Synced")).toBeInTheDocument();
    unmount();
    show(null);
    expect(warning()).toBeNull();
  });

  /**
   * The node still calls itself synchronized. Red edit: read the header's
   * label from `synchronized` alone.
   */
  it("says so for this computer, and the header does not say Synced", () => {
    show({ clock: { state: "behind", seconds: 84_480 } });
    expect(warning()).toHaveTextContent(
      "This computer’s clock appears to be about 23 hours behind other nodes’ clocks. Your node cannot take new blocks until it is corrected. Check this computer’s date and time.",
    );
    expect(screen.getByText("Clock behind")).toBeInTheDocument();
    expect(screen.queryByText("Synced")).toBeNull();
  });

  /**
   * The clock is the node's. Red edit: say "this computer" whatever node is
   * read.
   */
  it("sends the person to the node's own computer, never to the wrong one", () => {
    const { unmount } = show(
      { clock: { state: "behind", seconds: 660 } },
      { status: { remote_endpoint: "192.0.2.7:11029" } },
    );
    expect(warning()).toHaveTextContent(
      "The clock of the computer your node runs on appears to be about 11 minutes behind",
    );
    expect(warning()).toHaveTextContent("Check the date and time there.");
    expect(warning()).not.toHaveTextContent(/this computer/i);
    unmount();
    show({ clock: { state: "behind", seconds: 660 } }, { status: null });
    expect(warning()).not.toHaveTextContent(/this computer/i);
  });

  /**
   * One clock warning at a time: the Tor line's, when it is on screen and
   * speaks of the clock. Red edit: drop either half of that condition.
   */
  it("stays quiet only while the Tor line on screen already says it", () => {
    const { unmount } = show({ clock: { state: "behind", seconds: 84_480 } }, { tor: TOR_CLOCK });
    expect(warning()).toBeNull();
    expect(screen.getByText("Clock behind")).toBeInTheDocument();
    unmount();

    // The Tor line is not shown while sends leave hidden.
    const hidden = show(
      { clock: { state: "behind", seconds: 84_480 } },
      { tor: { ...TOR_CLOCK, sends: "hidden" } },
    );
    expect(warning()).toBeInTheDocument();
    hidden.unmount();

    // It is shown, and speaks of something else.
    show({ clock: { state: "behind", seconds: 84_480 } }, { tor: { ...TOR_CLOCK, names_clock: false } });
    expect(warning()).toBeInTheDocument();
  });

  /**
   * Keeping and withheld are different readings, and both stay off the
   * banner. A reported zero is still behind. Red edit: map `withheld` or
   * `0` to `keeping`.
   */
  it("keeps a withheld reading quiet, and still says a zero", () => {
    const { unmount } = show({ clock: { state: "withheld" } });
    expect(warning()).toBeNull();
    expect(screen.getByText("Synced")).toBeInTheDocument();
    unmount();

    const syncing = show({ clock: { state: "withheld" }, synchronized: false });
    expect(screen.getByText("Syncing...")).toBeInTheDocument();
    expect(screen.queryByText("Clock behind")).toBeNull();
    syncing.unmount();

    show({ clock: { state: "behind", seconds: 0 }, synchronized: false });
    expect(warning()).toHaveTextContent("about 1 minute behind");
    expect(screen.getByText("Clock behind")).toBeInTheDocument();
    expect(screen.queryByText("Syncing...")).toBeNull();
  });
});
