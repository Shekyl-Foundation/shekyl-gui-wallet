import { act, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DaemonProvider } from "../DaemonContext";
import { useDaemon } from "../useDaemon";
import type { WalletStatus } from "../../types/daemon";
import { settle } from "../../test/tauri";

function status(words: string | null): WalletStatus {
  const refusal = words === null ? null : { words, remedy: "connect_again" as const };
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

/** A connected status, for the reads that go on to the chain. */
function connectedStatus(): WalletStatus {
  return { ...status(null), connected: true };
}

/** Shows the provider's refusal, height and error, and a button that asks
 * for a fresh read. */
function Probe() {
  const { status: read, health, error, refresh } = useDaemon();
  return (
    <>
      <p data-testid="refusal">{read ? (read.refusal?.words ?? "none") : "no read"}</p>
      <p data-testid="height">{health ? `height ${health.height}` : "no height"}</p>
      <p data-testid="error">{error ?? "no error"}</p>
      <button onClick={() => refresh()}>refresh</button>
    </>
  );
}

/** Render the provider, let the poll's first read go out, and refresh. */
async function refreshBesideThePoll() {
  render(
    <DaemonProvider>
      <Probe />
    </DaemonProvider>,
  );
  await act(async () => {
    await new Promise((done) => setTimeout(done, 20));
  });
  await settle(() => {
    screen.getByRole("button", { name: "refresh" }).click();
  });
}

/** Wait past the slow, older answer. */
async function pastTheOlderAnswer() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 400));
  });
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("DaemonProvider", () => {
  /**
   * A refusal read before "Connect again" never paints over the read that
   * follows it (Bugbot on #110): the poll's first read, still in flight
   * when the person connects again, answers with the node's refusal after
   * the refresh has answered that the refusal is gone, and is dropped. Red
   * edit: drop the numbering in `fetchData` (the stale refusal is shown
   * last).
   */
  it("never paints a refusal read before a refresh over the refresh", async () => {
    let call = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd !== "get_wallet_status") return null;
      call += 1;
      if (call === 1) {
        await new Promise((done) => setTimeout(done, 300));
        return status("This node has not enrolled this wallet yet.");
      }
      return status(null);
    });
    // The poll's first read is in flight; a refresh overtakes it.
    await refreshBesideThePoll();
    expect(await screen.findByText("none")).toBeInTheDocument();
    await pastTheOlderAnswer();
    expect(screen.getByTestId("refusal")).toHaveTextContent("none");
  });

  /**
   * The same for the chain reads that follow a connected status: the
   * poll's chain read, slower than the refresh's, is dropped when it lands.
   * Red edit: drop the numbering check after the chain reads.
   */
  it("never paints an older chain read over a newer one", async () => {
    let chainReads = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_wallet_status") return connectedStatus();
      if (cmd !== "get_chain_health") return null;
      chainReads += 1;
      if (chainReads === 1) {
        await new Promise((done) => setTimeout(done, 300));
        return { height: 1 };
      }
      return { height: 2 };
    });
    await refreshBesideThePoll();
    expect(await screen.findByText("height 2")).toBeInTheDocument();
    await pastTheOlderAnswer();
    expect(screen.getByTestId("height")).toHaveTextContent("height 2");
  });

  /**
   * And for a read that fails: an older failure lands after a newer read
   * answered, and is not said. Red edit: drop the numbering check in the
   * failure.
   */
  it("never says an older failure over a newer answer", async () => {
    let reads = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd !== "get_wallet_status") return null;
      reads += 1;
      if (reads === 1) {
        await new Promise((done) => setTimeout(done, 300));
        throw new Error("the bridge failed");
      }
      return status(null);
    });
    await refreshBesideThePoll();
    expect(await screen.findByText("none")).toBeInTheDocument();
    await pastTheOlderAnswer();
    expect(screen.getByTestId("error")).toHaveTextContent("no error");
  });
});
