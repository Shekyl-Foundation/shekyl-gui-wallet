import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { COLLECT_ASK } from "../../lib/collectWords";
import { resetFeatureFlagsForTests } from "../../features";
import { DaemonProvider } from "../../context/DaemonContext";
import Help from "../Help";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  resetFeatureFlagsForTests();
});

function renderHelp() {
  return render(
    <MemoryRouter>
      <DaemonProvider>
        <Help />
      </DaemonProvider>
    </MemoryRouter>,
  );
}

describe("Help", () => {
  it("renders the Help Center heading", () => {
    renderHelp();
    expect(screen.getByText("Help Center")).toBeInTheDocument();
  });

  it("renders all section titles", () => {
    renderHelp();
    expect(screen.getByText("Getting Started")).toBeInTheDocument();
    expect(screen.getByText("Mining Guide")).toBeInTheDocument();
    expect(screen.getByText("Staking Guide")).toBeInTheDocument();
    expect(screen.getByText("Security and Privacy")).toBeInTheDocument();
    expect(screen.getByText("Glossary")).toBeInTheDocument();
  });

  it("opens Getting Started by default", () => {
    renderHelp();
    expect(screen.getByText("What is Shekyl?")).toBeInTheDocument();
    expect(screen.getByText("Connecting to the Daemon")).toBeInTheDocument();
  });

  /**
   * Import is the recovery phrase alone. A wallet already in another
   * folder is opened from Welcome, and nothing is restored. Red edit:
   * offer spend and view keys under Importing a Wallet again.
   */
  it("imports from the recovery phrase only, and opens another folder without restoring", () => {
    renderHelp();
    const importing = screen.getByRole("heading", { name: "Importing a Wallet" })
      .parentElement;
    expect(importing).toHaveTextContent(/recovery phrase only/);
    expect(importing).not.toHaveTextContent(/private keys/i);
    expect(importing).not.toHaveTextContent(/spend key|view key/i);

    const opening = screen.getByRole("heading", {
      name: "Opening a wallet from another folder",
    }).parentElement;
    expect(opening).toHaveTextContent("Advanced: wallet file location");
    expect(opening).toHaveTextContent("Nothing is restored.");
  });

  it("toggles sections on click", () => {
    renderHelp();
    expect(screen.getByText("What is Shekyl?")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Mining Guide"));
    expect(screen.getByText("What is Mining?")).toBeInTheDocument();
    expect(screen.queryByText("What is Shekyl?")).not.toBeInTheDocument();
  });

  it("collapses a section when clicking it again", () => {
    renderHelp();
    expect(screen.getByText("What is Shekyl?")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Getting Started"));
    expect(screen.queryByText("What is Shekyl?")).not.toBeInTheDocument();
  });

  it("shows security content when expanded", () => {
    renderHelp();
    fireEvent.click(screen.getByText("Security and Privacy"));
    expect(screen.getByText("Three Layers of Protection")).toBeInTheDocument();
    expect(screen.getAllByText(/FCMP\+\+/).length).toBeGreaterThan(0);
    expect(screen.getByText("Why PQC Matters")).toBeInTheDocument();
    expect(screen.getAllByText(/ML-DSA-65/).length).toBeGreaterThan(0);
  });

  it("shows glossary terms when expanded", async () => {
    renderHelp();
    fireEvent.click(screen.getByText("Glossary"));
    expect(screen.getByText("Atomic Unit")).toBeInTheDocument();
    expect(screen.getByText("Hash Rate")).toBeInTheDocument();
    expect(screen.getByText("FCMP++")).toBeInTheDocument();
    expect(screen.getByText("Curve Tree")).toBeInTheDocument();
    expect(screen.getByText("Ring Signature")).toBeInTheDocument();
    await screen.findByText("Hash Rate");
    expect(screen.queryByText("Group ID")).not.toBeInTheDocument();
    expect(screen.queryByText("M-of-N")).not.toBeInTheDocument();
    expect(screen.queryByText("Scheme Downgrade Attack")).not.toBeInTheDocument();
  });

  it("shows staking guide content when expanded", () => {
    renderHelp();
    fireEvent.click(screen.getByText("Staking Guide"));
    expect(screen.getByText(/archival participation/)).toBeInTheDocument();
    expect(screen.getByText("Status in this wallet")).toBeInTheDocument();
    const status = screen.getByText("Status in this wallet").parentElement;
    expect(status).toHaveTextContent(COLLECT_ASK);
    expect(status).not.toHaveTextContent("collect to ask for the released funds at once");
    expect(screen.getByText("What stays outside this wallet")).toBeInTheDocument();
  });

  it("does not advertise Multisig while the feature is compiled out", async () => {
    render(<Help />);
    await screen.findByText(/Getting Started/i);
    expect(screen.queryByText("Multisig Wallets")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Glossary"));
    expect(screen.getByText("Hash Rate")).toBeInTheDocument();
    expect(screen.queryByText("Group ID")).not.toBeInTheDocument();
    expect(screen.queryByText("Multisig")).not.toBeInTheDocument();
    expect(screen.queryByText("Scheme Downgrade Attack")).not.toBeInTheDocument();
  });

  it("advertises Multisig only when the compiled feature set says so", async () => {
    vi.mocked(invoke).mockImplementation((cmd) =>
      cmd === "get_feature_flags"
        ? Promise.resolve({ multisig: true })
        : Promise.reject(new Error(`unexpected invoke ${String(cmd)}`)),
    );
    render(<Help />);
    expect(await screen.findByText("Multisig Wallets")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Glossary"));
    expect(await screen.findByText("Group ID")).toBeInTheDocument();
    expect(screen.getByText("M-of-N")).toBeInTheDocument();
    expect(screen.getByText("Scheme Downgrade Attack")).toBeInTheDocument();
  });
});
