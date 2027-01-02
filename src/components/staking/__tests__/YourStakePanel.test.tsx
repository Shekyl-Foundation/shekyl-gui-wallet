import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import YourStakePanel from "../YourStakePanel";
import { rejected, type CommandRejection } from "../../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("YourStakePanel", () => {
  /**
   * A staking read refused because the node is still syncing says so, and
   * never shows the read-fault text. Red edit: drop the catching-up arm, and
   * the panel shows "Staking state could not be read".
   */
  it("shows a syncing node as a state, not a read fault", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_staking_view"
        ? rejected({ code: "DAEMON_SYNCING", message: "daemon is syncing" })
        : Promise.reject(new Error(`unexpected: ${cmd}`)),
    );
    render(<YourStakePanel />);
    expect(await screen.findByTestId("catching-up")).toHaveTextContent(
      "Your node is still syncing with the network.",
    );
    expect(screen.queryByText(/could not be read/)).not.toBeInTheDocument();
  });

  /**
   * A wallet whose scans are failing is refused in the contract's words, and
   * the panel shows them; a failure in text stays in the console. Red edit:
   * show the read-fault sentence alone for both.
   */
  it("says the contract's reason for a refused read, and keeps other text off the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sentence = "The node did not answer. Start it and try again.";
    const refusals: CommandRejection[] = [
      { code: "DAEMON_UNREACHABLE", message: sentence },
      "seal version 3 in /a/path",
    ];
    for (const refusal of refusals) {
      vi.mocked(invoke).mockImplementation((cmd: string) =>
        cmd === "get_staking_view" ? rejected(refusal) : Promise.reject(new Error(`unexpected: ${cmd}`)),
      );
      const { unmount } = render(<YourStakePanel />);
      expect(await screen.findByText(/Staking state could not be read/)).toBeInTheDocument();
      expect(screen.queryAllByText(sentence)).toHaveLength(typeof refusal === "string" ? 0 : 1);
      expect(screen.queryByText(/seal version/)).not.toBeInTheDocument();
      unmount();
    }
    vi.mocked(console.error).mockRestore();
  });

  /**
   * Staking records the wallet's open could not load are said in the
   * contract's sentence alone: not as a read the next refresh retries, and
   * with no cancel, which the wallet refuses with the same code. Red edits:
   * drop the `unloaded` arm, and the read-fault text shows; offer the
   * cancel while unloaded, and its button shows.
   */
  it("says the staking records did not load, and offers nothing it would refuse", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sentence = "the wallet's staking records could not be read, in the contract's words";
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "get_staking_view"
        ? rejected({ code: "STAKE_RECORDS_UNLOADED", message: sentence, data: { cause: "unreadable" } })
        : Promise.reject(new Error(`unexpected: ${cmd}`)),
    );
    render(<YourStakePanel hasStakeEngine />);
    expect(await screen.findByRole("alert")).toHaveTextContent(sentence);
    expect(screen.queryByText(/could not be read\. This is a read fault/)).not.toBeInTheDocument();
    expect(screen.queryByText(/retrying on the next refresh/)).not.toBeInTheDocument();
    expect(screen.queryByText(/can be cancelled now/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this stake" })).not.toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });
});
