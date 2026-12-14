import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { WalletProvider } from "../WalletContext";
import { useWallet } from "../useWallet";

vi.mock("../../components/WalletDirAdvanced", () => ({ default: () => null }));

const REFUSAL =
  "the wallet could not close: a send or a stake is still using it; " +
  "it is still open — close it again once that finishes";

/** The backend: one wallet, open at the start; `close_wallet` as given. */
function backend(close: () => Promise<boolean>) {
  let open = true;
  vi.mocked(invoke).mockImplementation((cmd) => {
    switch (cmd) {
      case "check_wallet_dir":
        return Promise.resolve(undefined);
      case "get_wallet_dir":
        return Promise.resolve({ dir: "/wallets", fallback_from: null });
      case "check_wallet_files":
        return Promise.resolve([
          { name: "w", path: "/wallets/w.wallet", modified: 0 },
        ]);
      case "get_wallet_status":
        return Promise.resolve({
          wallet_open: open,
          wallet_name: open ? "w" : null,
        });
      case "close_wallet":
        return close().then((closed) => {
          open = !closed;
          return closed;
        });
      default:
        return Promise.reject(new Error(`unrouted invoke ${String(cmd)}`));
    }
  });
}

/** The phase, and a lock button that shows what the lock did. */
function Probe() {
  const { phase, lockWallet } = useWallet();
  const [said, setSaid] = useState("");
  return (
    <div>
      <div>phase:{phase}</div>
      <button
        onClick={() => {
          void lockWallet().then((outcome) =>
            setSaid(outcome.locked ? "locked" : `refused:${outcome.refusal}`),
          );
        }}
      >
        lock
      </button>
      <div>said:{said}</div>
    </div>
  );
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("lockWallet", () => {
  /**
   * A close the backend refuses leaves the wallet open, so the page stays
   * on it and the refusal is returned to be said. Red edit: swallow the
   * close error and leave the wallet's pages (the old lock), and the phase
   * leaves "ready" while the backend still holds the wallet open.
   */
  it("stays on an open wallet whose close was refused, and says why", async () => {
    // A Tauri command's `Err(String)` rejects with the string itself.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    backend(() => Promise.reject(REFUSAL));
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    );
    expect(await screen.findByText("phase:ready")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "lock" }));
    expect(
      await screen.findByText(`said:refused:${REFUSAL}`),
    ).toBeInTheDocument();
    expect(screen.getByText("phase:ready")).toBeInTheDocument();
  });

  /** A close that finishes leaves the wallet's pages for the folder's list. */
  it("leaves the wallet once its close finishes", async () => {
    backend(() => Promise.resolve(true));
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    );
    expect(await screen.findByText("phase:ready")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "lock" }));
    expect(await screen.findByText("said:locked")).toBeInTheDocument();
    expect(screen.getByText("phase:unlock")).toBeInTheDocument();
  });
});
