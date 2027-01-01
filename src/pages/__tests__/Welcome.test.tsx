import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { WalletProvider } from "../../context/WalletContext";
import { WalletGate } from "../../App";
import { answering } from "../../test/tauri";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const OLD = "/root/wallets/mainnet";
const MOVED = "/media/volume/wallets";

/** The folder in effect, and the wallets each folder holds. */
let folder = OLD;
const WALLETS: Record<string, string[]> = { [OLD]: [], [MOVED]: ["moved_one"] };

beforeEach(() => {
  folder = OLD;
  vi.mocked(openDialog).mockReset();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(
    answering((cmd: string, args?: unknown) => {
    switch (cmd) {
      case "get_wallet_dir":
        return { dir: folder };
      case "set_wallet_dir":
        folder = (args as { dir: string }).dir;
        return folder;
      case "check_wallet_files":
        return WALLETS[folder].map((name) => ({ name, path: "", modified: 0 }));
      case "daemon_connection_disclosures":
        return { url: null, warnings: [], network: "mainnet" };
      default:
        return null;
    }
    }),
  );
});

describe("Welcome", () => {
  /**
   * A wallet moved out of the only folder that held it leaves that folder
   * empty, so the app opens on Welcome. Choosing the wallet's new folder
   * there reads it, and Unlock shows the wallet: nothing is restored.
   * Red edit: drop the folder chooser from Welcome.
   */
  it("opens a wallet moved to another folder once that folder is chosen", async () => {
    vi.mocked(openDialog).mockResolvedValue(MOVED);
    render(
      <MemoryRouter initialEntries={["/"]}>
        <WalletProvider>
          <WalletGate />
        </WalletProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: /Create New Wallet/ });

    await userEvent.click(screen.getByRole("button", { name: /Advanced: wallet file location/ }));
    await userEvent.click(screen.getByRole("button", { name: /Choose folder/ }));

    await screen.findByPlaceholderText(/enter your password/i);
    expect(screen.getByText("moved_one")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("set_wallet_dir", { dir: MOVED });
    expect(invoke).not.toHaveBeenCalledWith("restore_wallet", expect.anything());
  });

  /** Import offers the recovery phrase only, and Welcome says so. */
  it("names the recovery phrase as the only way to import", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <WalletProvider>
          <WalletGate />
        </WalletProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Restore from your 24-word recovery phrase.")).toBeInTheDocument();
    expect(screen.queryByText(/private keys/i)).not.toBeInTheDocument();
  });
});
