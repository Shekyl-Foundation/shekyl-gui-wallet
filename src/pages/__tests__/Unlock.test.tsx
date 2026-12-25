import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { WalletGate } from "../../App";
import { settle } from "../../test/tauri";

const { openWallet, setPhase, files } = vi.hoisted(() => ({
  openWallet: vi.fn(),
  setPhase: vi.fn(),
  files: {
    current: [{ name: "alpha11", path: "/w/alpha11.wallet.keys" }] as {
      name: string;
      path: string;
    }[],
  },
}));

vi.mock("../../context/useWallet", () => ({
  useWallet: () => ({
    phase: "unlock" as const,
    walletFiles: files.current,
    openWallet,
    createWallet: vi.fn(),
    setPhase,
    error: null,
  }),
}));
// The wallet-dir panel polls the backend; it is not what these tests are about.
vi.mock("../../components/WalletDirAdvanced", () => ({ default: () => null }));
// Create's leave path asks Rust to clear the clipboard. These tests never leave the page's own concern.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

const EARLIER = "earlier-release sentence from open_wallet";
const CURRENT = { name: "current", path: "/w/current.wallet.keys" };
const ALPHA11 = { name: "alpha11", path: "/w/alpha11.wallet.keys" };

beforeEach(() => {
  openWallet.mockReset();
  setPhase.mockReset();
  files.current = [ALPHA11];
});

function renderGate() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <WalletGate />
    </MemoryRouter>,
  );
}

function unlock(password = "fixture-password") {
  fireEvent.change(screen.getByPlaceholderText(/enter your password/i), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole("button", { name: /^unlock$/i }));
}

describe("Unlock", () => {
  // The web view's autofill is told this is the wallet's password (rule
  // 248's web view row). Red edit: drop the attribute.
  it("marks the password field as the current password", async () => {
    renderGate();
    expect(await screen.findByPlaceholderText(/enter your password/i)).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
  });

  it("says an earlier release's file cannot open and offers a new wallet in one step", async () => {
    openWallet.mockRejectedValue({ kind: "earlier_release", message: EARLIER });
    renderGate();
    unlock();

    expect(await screen.findByText(EARLIER)).toBeInTheDocument();
    expect(screen.queryByText(/forgot your password/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /create a new wallet/i }));
    expect(
      await screen.findByRole("heading", { name: /create new wallet/i }),
    ).toBeInTheDocument();
    expect(setPhase).not.toHaveBeenCalled();

    const back = document.querySelector("svg.lucide-arrow-left")?.closest("button");
    if (!(back instanceof HTMLButtonElement)) {
      throw new Error("create screen has no back button");
    }
    fireEvent.click(back);

    expect(
      await screen.findByRole("heading", { name: /unlock wallet/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(EARLIER)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /shekyl wallet/i })).not.toBeInTheDocument();
  });

  it("offers a restore for a file this build cannot read, in place of the password hint", async () => {
    const unreadable = "written by a version this build cannot read";
    openWallet.mockRejectedValue({ kind: "version_unsupported", message: unreadable });
    renderGate();
    unlock();

    expect(await screen.findByText(unreadable)).toBeInTheDocument();
    expect(screen.queryByText(/forgot your password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create a new wallet/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /restore from your recovery phrase/i }));
    expect(await screen.findByRole("heading", { name: /import wallet/i })).toBeInTheDocument();
    expect(setPhase).not.toHaveBeenCalled();
  });

  it("shows a wrong password's sentence and keeps the restore hint", async () => {
    openWallet.mockRejectedValue({
      kind: "wrong_password",
      message: "Incorrect password. Please try again.",
    });
    renderGate();
    unlock();

    expect(
      await screen.findByText("Incorrect password. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create a new wallet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /restore from your recovery phrase/i })).not.toBeInTheDocument();
    expect(screen.getByText(/forgot your password/i)).toBeInTheDocument();
  });

  it("shows any other refusal's sentence as it came, without a new-wallet button", async () => {
    openWallet.mockRejectedValue({
      kind: "other",
      message: "the wallet is open in another process",
    });
    renderGate();
    unlock();

    expect(await screen.findByText("the wallet is open in another process")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create a new wallet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /restore from your recovery phrase/i })).not.toBeInTheDocument();
    expect(screen.getByText(/forgot your password/i)).toBeInTheDocument();
  });

  it("keeps the message of an error object that has no kind", async () => {
    openWallet.mockRejectedValue({ message: "the connection to the backend was lost" });
    renderGate();
    unlock();

    expect(await screen.findByText("the connection to the backend was lost")).toBeInTheDocument();
    expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
  });

  it("does not take a message that mentions a password for a wrong password", async () => {
    openWallet.mockRejectedValue("the password file could not be read");
    renderGate();
    unlock();

    expect(await screen.findByText("the password file could not be read")).toBeInTheDocument();
    expect(screen.queryByText("Incorrect password. Please try again.")).not.toBeInTheDocument();
  });

  it("shows an earlier-release refusal only for the file that was opened", async () => {
    files.current = [ALPHA11, CURRENT];
    openWallet.mockRejectedValue({ kind: "earlier_release", message: EARLIER });
    renderGate();
    unlock();

    expect(await screen.findByText(EARLIER)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "alpha11" }));
    fireEvent.click(screen.getByRole("button", { name: "current" }));

    expect(screen.queryByText(EARLIER)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create a new wallet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /restore from your recovery phrase/i })).not.toBeInTheDocument();
    expect(screen.getByText(/forgot your password/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "current" }));
    fireEvent.click(screen.getByRole("button", { name: "alpha11" }));

    expect(screen.getByText(EARLIER)).toBeInTheDocument();
    expect(screen.queryByText(/forgot your password/i)).not.toBeInTheDocument();
  });

  it("applies a late refusal to the file that was opened, not the one now selected", async () => {
    files.current = [ALPHA11, CURRENT];
    let rejectOpen: (reason: unknown) => void = () => {};
    openWallet.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectOpen = reject;
        }),
    );
    renderGate();
    unlock();

    fireEvent.click(screen.getByRole("button", { name: "alpha11" }));
    fireEvent.click(screen.getByRole("button", { name: "current" }));
    await settle(() => {
      rejectOpen({ kind: "earlier_release", message: EARLIER });
    });

    expect(screen.queryByText(EARLIER)).not.toBeInTheDocument();
    expect(screen.getByText(/forgot your password/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "current" }));
    fireEvent.click(screen.getByRole("button", { name: "alpha11" }));
    expect(screen.getByText(EARLIER)).toBeInTheDocument();
  });

  /**
   * After a change of folder whose files do not include the picked name, the
   * selection is the new folder's first file: the picker names it, and
   * Unlock opens it (finding on #85). Red edit: keep the stale pick, and
   * Unlock does nothing and says nothing.
   */
  it("selects a file the new folder holds after a change of folder", async () => {
    files.current = [ALPHA11, CURRENT];
    openWallet.mockResolvedValue({ wallet: { name: "other" } });
    const { rerender } = renderGate();
    fireEvent.click(screen.getByRole("button", { name: "alpha11" }));
    fireEvent.click(screen.getByRole("button", { name: "current" }));

    files.current = [
      { name: "other", path: "/elsewhere/other.wallet.keys" },
      { name: "more", path: "/elsewhere/more.wallet.keys" },
    ];
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <WalletGate />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "other" })).toBeInTheDocument();
    expect(screen.queryByText("current")).not.toBeInTheDocument();

    unlock();
    await act(async () => {});
    expect(openWallet).toHaveBeenCalledWith("other", "fixture-password");
  });

  /**
   * The folder can change under the page (the advanced folder picker): a
   * file of the same name in the new folder is another file, and the old
   * file's refusal is not shown for it, nor its new-wallet offer. Back in
   * the first folder, the refusal is the file's again. Red edit: key the
   * attempt by the name alone.
   */
  it("does not show a refusal for a same-named file in another folder", async () => {
    openWallet.mockRejectedValue({ kind: "earlier_release", message: EARLIER });
    const { rerender } = renderGate();
    unlock();
    expect(await screen.findByText(EARLIER)).toBeInTheDocument();

    files.current = [{ name: "alpha11", path: "/elsewhere/alpha11.wallet.keys" }];
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <WalletGate />
      </MemoryRouter>,
    );
    expect(screen.queryByText(EARLIER)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create a new wallet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /restore from your recovery phrase/i })).not.toBeInTheDocument();
    expect(screen.getByText(/forgot your password/i)).toBeInTheDocument();

    files.current = [ALPHA11];
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <WalletGate />
      </MemoryRouter>,
    );
    expect(screen.getByText(EARLIER)).toBeInTheDocument();
  });
});
