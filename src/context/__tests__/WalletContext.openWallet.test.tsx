import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { WalletProvider } from "../WalletContext";
import { useWallet } from "../useWallet";

vi.mock("../../components/WalletDirAdvanced", () => ({ default: () => null }));

/** The phase, and an unlock of `other` that shows what the unlock did. */
function Probe() {
  const { phase, openWallet } = useWallet();
  const [said, setSaid] = useState("");
  return (
    <div>
      <div>phase:{phase}</div>
      <button
        onClick={() => {
          openWallet("other", "not its password").then(
            (opened) => setSaid(`opened:${opened.wallet.name}`),
            (e: unknown) => setSaid(`refused:${JSON.stringify(e)}`),
          );
        }}
      >
        unlock
      </button>
      <div>said:{said}</div>
    </div>
  );
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("openWallet while another wallet is open", () => {
  /**
   * An unlock of one wallet while another is still open in this process
   * (a close that could not finish) is refused, and the refusal is the
   * answer: the wallet already open is not handed to an unlock that never
   * gave its password. Red edit: on "A wallet is already open", read the
   * status and go to the wallet it names (the old resume), and the unlock
   * of "other" opens "main_one" with no password checked.
   */
  it("is refused, and never hands over the wallet already open", async () => {
    let opened = false;
    vi.mocked(invoke).mockImplementation((cmd) => {
      switch (cmd) {
        case "check_wallet_dir":
          return Promise.resolve(undefined);
        case "get_wallet_dir":
          return Promise.resolve({ dir: "/wallets", fallback_from: null });
        case "check_wallet_files":
          return Promise.resolve([
            { name: "main_one", path: "/wallets/main_one.wallet", modified: 0 },
            { name: "other", path: "/wallets/other.wallet", modified: 0 },
          ]);
        case "get_wallet_status":
          // The list is shown first; the process holds "main_one" after.
          return Promise.resolve(
            opened
              ? {
                  wallet_open: true,
                  wallet_name: "main_one",
                  network: "TESTNET",
                }
              : { wallet_open: false, wallet_name: null, network: "TESTNET" },
          );
        case "open_wallet":
          opened = true;
          // A Tauri command's `Err(OpenRefusal)` rejects with the object.
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          return Promise.reject({
            kind: "OTHER",
            message: "A wallet is already open",
          });
        default:
          return Promise.reject(new Error(`unrouted invoke ${String(cmd)}`));
      }
    });
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    );
    expect(await screen.findByText("phase:select_wallet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "unlock" }));
    expect(
      await screen.findByText(/said:refused:.*A wallet is already open/),
    ).toBeInTheDocument();
    expect(screen.getByText("phase:select_wallet")).toBeInTheDocument();
  });
});
