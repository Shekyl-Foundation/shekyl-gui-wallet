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
});
