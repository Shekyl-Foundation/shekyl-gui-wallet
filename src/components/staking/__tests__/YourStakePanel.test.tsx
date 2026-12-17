import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import YourStakePanel from "../YourStakePanel";
import { rejected } from "../../../test/tauri";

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
});
