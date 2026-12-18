import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import NodeNotice from "../NodeNotice";
import type { NodeStatus } from "../../types/node";
import { answering, rejected } from "../../test/tauri";
import { DaemonContext, type DaemonState } from "../../context/daemonState";

const FOUND =
  "A Shekyl node of yours is already running on testnet. This wallet uses only the node it starts itself.";

function node(over: Partial<NodeStatus>): NodeStatus {
  return {
    state: "running",
    message: null,
    network: "testnet",
    can_force_stop: true,
    can_stop_waiting: false,
    payout_fault: null,
    ...over,
  };
}

/** `daemon_status` answers `status`; every other command resolves. */
function mockNode(status: NodeStatus, acts: Record<string, () => unknown> = {}) {
  vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
    if (cmd === "daemon_status") return status;
    if (cmd in acts) return acts[cmd]();
    return null;
  }));
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("NodeNotice", () => {
  /**
   * The status is read again only once the last read has answered, so an
   * older answer never lands after a newer one (Copilot on GUI #130). Red
   * edit: read on a fixed `setInterval` (a second read starts while the
   * first is in flight).
   */
  it("never reads the status over a read in flight", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(invoke).mockImplementation((cmd: string) =>
        cmd === "daemon_status"
          ? new Promise((done) => setTimeout(() => done(node({ state: "running" })), 3_000))
          : Promise.resolve(null),
      );
      render(<NodeNotice />);
      const reads = () =>
        vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "daemon_status").length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_900);
      });
      expect(reads()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_200); // answered at 3 s, next read 2 s later
      });
      expect(reads()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * An act's read shows even when the beat falls due while it is in flight
   * (Copilot on GUI #131): the beat would have numbered it out, and a failed
   * beat read would have left the pre-act controls showing. Red edit: the
   * act reads without clearing the beat (`readStatus` on its own number).
   */
  it("shows an act's read over a beat that falls due during it", async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd !== "daemon_status") return Promise.resolve(null);
        reads += 1;
        if (reads === 1) return Promise.resolve(node({ state: "found", message: FOUND }));
        if (reads === 2)
          return new Promise((done) => setTimeout(() => done(node({ state: "stopping" })), 3_000));
        return rejected("the node is not answering");
      });
      render(<NodeNotice />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      fireEvent.click(screen.getByText("Stop it and start the wallet’s own"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(reads).toBe(2);
      expect(screen.getByText("Stopping the node…")).toBeInTheDocument();
      expect(screen.queryByText(FOUND)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says nothing while the wallet's node is starting or running", async () => {
    for (const state of ["idle", "starting", "running"] as const) {
      mockNode(node({ state }));
      const { container, unmount } = render(<NodeNotice />);
      await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("daemon_status"));
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  /**
   * The start that follows a found node's stop can be ended, so it is
   * said at once with its acts (finding on #71: `starting` hid "Stop
   * waiting" while the backend still took it). Red edit: return nothing
   * for every `starting`.
   */
  it("offers to stop waiting during the start that replaces a found node", async () => {
    mockNode(node({ state: "starting", can_force_stop: true, can_stop_waiting: true }));
    render(<NodeNotice />);
    expect(await screen.findByText("Starting the wallet’s node…")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Stop waiting"));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("stop_waiting_for_node"),
    );
    expect(screen.getByText("Force stop")).toBeInTheDocument();
  });

  /**
   * A plain start is unsaid while it is short, and said with a force stop
   * once it has run long: a start that hangs is never a window with no
   * way out. Red edit: never set `longStart`.
   */
  it("says a start gone long and offers the force stop", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockNode(node({ state: "starting", can_force_stop: true }));
      const { container } = render(<NodeNotice />);
      await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("daemon_status"));
      expect(container).toBeEmptyDOMElement();
      await vi.advanceTimersByTimeAsync(12000);
      expect(await screen.findByText("Starting the wallet’s node…")).toBeInTheDocument();
      expect(screen.queryByText("Stop waiting")).toBeNull();
      fireEvent.click(screen.getByText("Force stop"));
      await waitFor(() =>
        expect(vi.mocked(invoke)).toHaveBeenCalledWith("force_stop_node"),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a found node in the backend's words and offers to replace it", async () => {
    mockNode(node({ state: "found", message: FOUND, can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByText(FOUND)).toBeInTheDocument();
    // Not the wallet's node: nothing here kills it.
    expect(screen.queryByText("Force stop")).toBeNull();
    fireEvent.click(screen.getByText("Stop it and start the wallet’s own"));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("replace_found_node"),
    );
  });

  it("shows why the replacement did not happen", async () => {
    mockNode(node({ state: "found", message: FOUND, can_force_stop: false }), {
      replace_found_node: () => {
        return rejected("Your node on testnet did not take the stop: it did not answer");
      },
    });
    render(<NodeNotice />);
    fireEvent.click(await screen.findByText("Stop it and start the wallet’s own"));
    expect(
      await screen.findByText("Your node on testnet did not take the stop: it did not answer"),
    ).toBeInTheDocument();
  });

  it("says a stopping node and offers the force stop throughout", async () => {
    mockNode(node({ state: "stopping", can_force_stop: true }));
    render(<NodeNotice />);
    expect(await screen.findByText("Stopping the node…")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Force stop"));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("force_stop_node"),
    );
  });

  it("offers no force stop for a stopping node the wallet did not start", async () => {
    mockNode(node({ state: "stopping", can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByText("Stopping the node…")).toBeInTheDocument();
    expect(screen.queryByText("Force stop")).toBeNull();
  });

  it("names the held data directory while waiting and offers to stop waiting", async () => {
    const words =
      "The node you stopped still holds the data directory /home/a/.shekyl/testnet. The wallet's node starts when it lets go.";
    mockNode(
      node({ state: "waiting", message: words, can_force_stop: false, can_stop_waiting: true }),
    );
    render(<NodeNotice />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByText("Force stop")).toBeNull();
    fireEvent.click(screen.getByText("Stop waiting"));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("stop_waiting_for_node"),
    );
  });

  it("offers to stop waiting for a found node that has not gone", async () => {
    mockNode(node({ state: "stopping", can_force_stop: false, can_stop_waiting: true }));
    render(<NodeNotice />);
    expect(await screen.findByText("Stopping the node…")).toBeInTheDocument();
    expect(screen.getByText("Stop waiting")).toBeInTheDocument();
    expect(screen.queryByText("Force stop")).toBeNull();
  });

  it("keeps Stop waiting pressable while the replacement it ends is running", async () => {
    let status = node({ state: "found", message: FOUND, can_force_stop: false });
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "daemon_status") return status;
      // The replacement does not return while it waits.
      if (cmd === "replace_found_node") return new Promise(() => {});
      return null;
    });
    render(<NodeNotice />);
    fireEvent.click(await screen.findByText("Stop it and start the wallet’s own"));
    status = node({
      state: "waiting",
      message: "The node you stopped still holds the data directory /d.",
      can_force_stop: false,
      can_stop_waiting: true,
    });
    const stop = await screen.findByText("Stop waiting", {}, { timeout: 4000 });
    expect(stop).toBeEnabled();
    fireEvent.click(stop);
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("stop_waiting_for_node"),
    );
  });

  it("says why the node is idle after the wait was ended, and offers a retry", async () => {
    const words =
      "The wallet's node is not started: another program still holds the data directory /d.";
    mockNode(node({ state: "idle", message: words, can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("start_node"));
  });

  it("says a service node in its words and offers only a check again", async () => {
    const words = "This computer's node runs as a service.";
    mockNode(node({ state: "service", message: words, can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByText("Check again"));
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("start_node"));
  });

  /**
   * A service is the wallet working as meant, never a warning: before the
   * wallet has read it, it is said in the page's own colours with "Check
   * again"; once the service answers this wallet, nothing is said. Before,
   * the band was a warning and stayed up the whole time the wallet read the
   * service (the Windows service run, RT-W14 item 1). Red edits: drop
   * `serviceAnswers`; give `service` the warning tone.
   */
  it("says a service quietly, and nothing once it answers this wallet", async () => {
    const words = "This computer's node runs as a service.";
    mockNode(node({ state: "service", message: words, can_force_stop: false }));
    const { unmount } = render(<NodeNotice />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "info");
    expect(screen.getByText("Check again")).toBeInTheDocument();
    unmount();

    const answered: DaemonState = {
      health: null,
      pqc: null,
      security: null,
      status: null,
      connected: true,
      hasEverConnected: true,
      waitingSeconds: 0,
      loading: false,
      error: null,
      refresh: () => {},
    };
    const { container } = render(
      <DaemonContext.Provider value={answered}>
        <NodeNotice />
      </DaemonContext.Provider>,
    );
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("daemon_status"),
    );
    await act(async () => {});
    expect(screen.queryByText(words)).toBeNull();
    expect(screen.queryByText("Check again")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it("says a failed start in the node's own words and offers a start", async () => {
    const words = "shekyld: the data directory is in use by another process";
    mockNode(node({ state: "failed", message: words, can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Start the node"));
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("start_node"));
  });

  it("says a failed peer check as an alert, with a start that checks again", async () => {
    const words =
      "Something other than your Shekyl node is answering at its local address. Not connecting. (owner)";
    mockNode(node({ state: "refused", message: words, can_force_stop: false }));
    render(<NodeNotice />);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByText("Start the node"));
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("start_node"));
  });

  /**
   * A latched refusal is said ahead of a start under way, and that start
   * keeps its acts: a person's Start may launch the node, or wait out a
   * held data directory, behind the latch (finding on #118). Red edits:
   * offer "Stop waiting" only while busy, or Force stop only while
   * stopping or starting.
   */
  it("keeps a start's acts while a refusal is latched", async () => {
    for (const state of ["refused", "service"] as const) {
      mockNode(
        node({ state, message: "latched", can_force_stop: true, can_stop_waiting: true }),
      );
      const { unmount } = render(<NodeNotice />);
      expect(await screen.findByText("latched")).toBeInTheDocument();
      fireEvent.click(screen.getByText("Stop waiting"));
      await waitFor(() =>
        expect(vi.mocked(invoke)).toHaveBeenCalledWith("stop_waiting_for_node"),
      );
      fireEvent.click(screen.getByText("Force stop"));
      await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("force_stop_node"));
      unmount();
      vi.mocked(invoke).mockReset();
    }
  });
});
