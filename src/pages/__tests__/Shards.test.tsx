import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ShardPickerProvider } from "../../context/ShardPickerContext";
import { DaemonContext, type DaemonState } from "../../context/daemonState";
import Shards from "../Shards";
import type { ChainHealth, WalletStatus } from "../../types/daemon";
import type { ShardCoverageList, ShardCoverageRow } from "../../types/shards";
import { answering, rejected, settle } from "../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

const DAEMON: DaemonState = {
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

const SAMPLE_ROW: ShardCoverageRow = {
  shard_id: 2,
  bonded_count: 1,
  served_count: 0,
  freeze_height: 1000,
  join_scarcity_micro: 900_000,
  expected_profit_atomic: "5000000000",
};

const SAMPLE_LIST: ShardCoverageList = {
  as_of_height: 50_000,
  leaf_count: 77_976,
  frozen_count: 1,
  settled_epoch: 1,
  budget_atomic: "1",
  sigma_work_milli: 1,
  shards: [SAMPLE_ROW],
  unfinal_shards: [],
};

function mockCoverage(list: ShardCoverageList) {
  vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
    if (cmd === "list_shards") return list;
    if (cmd === "get_shard_view") {
      throw new Error("lazy PNG must not fetch on mount");
    }
    return null;
  }));
}

function renderShards() {
  return render(
    <MemoryRouter>
      <ShardPickerProvider>
        <Shards />
      </ShardPickerProvider>
    </MemoryRouter>,
  );
}

describe("Shards", () => {
  it("renders the heading and profit-led copy, not a fixture banner", async () => {
    mockCoverage({ ...SAMPLE_LIST, frozen_count: 0, shards: [] });
    renderShards();
    expect(screen.getByText("Shards")).toBeInTheDocument();
    expect(
      screen.getByText(/the network does not assign them/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Pre-archival preview/)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/No frozen shards yet/)).toBeInTheDocument();
    });
  });

  it("reads each shard's estimate on its own: one null row hides no other", async () => {
    const user = userEvent.setup();
    mockCoverage({
      ...SAMPLE_LIST,
      frozen_count: 2,
      shards: [SAMPLE_ROW, { ...SAMPLE_ROW, shard_id: 3, expected_profit_atomic: null }],
    });
    renderShards();
    await waitFor(() => {
      expect(screen.getByText("Shard #3")).toBeInTheDocument();
    });
    expect(screen.getByText("5.000000 SKL / epoch")).toBeInTheDocument();
    expect(screen.getByText("profit estimate unavailable")).toBeInTheDocument();
    // Selecting only the estimated shard totals it.
    await user.click(screen.getByRole("button", { name: /Shard #2/i }));
    expect(screen.getByText(/about 5\.000000 SKL \/ epoch/)).toBeInTheDocument();
  });

  it("lists profit, not regime or tier fields, and does not fetch PNGs on mount", async () => {
    mockCoverage(SAMPLE_LIST);
    renderShards();
    await waitFor(() => {
      expect(screen.getByText("Shard #2")).toBeInTheDocument();
    });
    expect(screen.getByText("5.000000 SKL / epoch")).toBeInTheDocument();
    expect(screen.queryByText("genesis")).not.toBeInTheDocument();
    expect(screen.queryByText(/Tier distribution/)).not.toBeInTheDocument();
    expect(
      vi.mocked(invoke).mock.calls.every((c) => c[0] !== "get_shard_view"),
    ).toBe(true);
  });

  it("toggles a card into session selection", async () => {
    const user = userEvent.setup();
    mockCoverage(SAMPLE_LIST);
    renderShards();
    const card = await screen.findByRole("button", { name: /Shard #2/i });
    await user.click(card);
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(screen.getByText(/1 of 4096 shards selected/)).toBeInTheDocument();
  });

  it("surfaces a backend error with retry and never substitutes fixtures", async () => {
    vi.mocked(invoke).mockRejectedValue("boom");
    renderShards();
    await waitFor(() => {
      expect(screen.getByText(/Could not load shard coverage/)).toBeInTheDocument();
      expect(screen.getByText(/boom/)).toBeInTheDocument();
    });
    expect(screen.getByText("Retry")).toBeInTheDocument();
    expect(screen.queryByText(/Genesis regime/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pre-archival preview/)).not.toBeInTheDocument();
  });

  it("keeps the list when one lazy render fails", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") {
        throw new Error("could not retrieve this shard");
      }
      return null;
    }));
    renderShards();
    const card = await screen.findByRole("button", { name: /Shard #2/i });
    await user.click(card);
    await waitFor(() => {
      expect(
        vi.mocked(invoke).mock.calls.some((c) => c[0] === "get_shard_view"),
      ).toBe(true);
    });
    expect(screen.getByText("Shard #2")).toBeInTheDocument();
    expect(screen.getByText("5.000000 SKL / epoch")).toBeInTheDocument();
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(await screen.findByLabelText("Could not draw")).toHaveAttribute(
      "title",
      "could not retrieve this shard",
    );
  });

  it("asks the wallet for the view by shard id and draws what comes back", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockImplementation(answering((cmd: string, args?: unknown) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") {
        expect(args).toEqual({ shardId: 2, size: 160 });
        return {
          view: {
            shard_id: 2,
            shard_hash: "00".repeat(32),
            archival_len: 10,
            block_count: 1,
            tx_count: 1,
            output_count: 2,
            coinbase_output_count: 1,
            time_range_seconds: 0,
            close_height: 1000,
          },
          png_base64: "iVBORw0KGgo=",
          recipe: {},
          cache_key: "k",
        };
      }
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    await waitFor(() => {
      expect(document.querySelector("img[src^='data:image/png;base64,']")).not.toBeNull();
    });
  });

  it.each([
    ["SHARD_STILL_OPEN", "Still open"],
    ["SHARD_NOT_FINAL", "Not final yet; check again"],
    ["SHARD_NO_HOLDER", "Nobody keeps this shard yet; check again"],
    ["SHARD_UNAVAILABLE", "Could not be retrieved; retry"],
    ["SHARD_VIEW_BUSY", "The node is busy; retry"],
    ["SHARD_NODE_TOR_DOWN", "Your node's Tor is not running; retry"],
    ["DAEMON_SYNCING", "Your node is still syncing; retry"],
    ["SHARD_VIEW_NOT_OFFERED", "Not offered by this daemon"],
  ])("shows %s as its own state, never an empty frame", async (code, label) => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") {
        return rejected({ code, message: `the wallet said ${code}` });
      }
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    expect(await screen.findByLabelText(label)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  // The three reasons a closed shard has no picture each say what to do:
  // wait for a block, wait for a holder, or try again with the whole account
  // of what was tried. Red edit: map SHARD_NOT_FINAL and SHARD_NO_HOLDER to
  // `unavailable`, as one state.
  it.each([
    [
      "SHARD_NOT_FINAL",
      { shard_id: 2, close_height: 868, final_height: 1588, current_height: 900, detail: "d" },
      /not final yet\. It can be drawn from block 1,588/,
    ],
    ["SHARD_NO_HOLDER", { shard_id: 2, detail: "d" }, /once\s+someone bonds it/],
    ["SHARD_VIEW_BUSY", { detail: "d" }, /fetching another shard/],
    ["SHARD_NODE_TOR_DOWN", { detail: "d" }, /Your node's Tor is not running, so it cannot fetch shards/],
    ["DAEMON_SYNCING", undefined, /still syncing with the network, so it cannot fetch shards yet/],
  ])("says on the card what ends %s", async (code, data, words) => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") return rejected({ code, message: "m", data });
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByText(/could not be fetched/)).toBeNull();
  });

  // Red edit: drop the summary, and the card says only that it failed.
  it("explains a failed fetch in full, in core's words", async () => {
    const user = userEvent.setup();
    const detail = "2 holders tried in 3 attempts: no answer in time; no answer in time; did not have the shard";
    const data = {
      shard_id: 2,
      holders: 2,
      attempts: 3,
      outcomes: ["timeout", "timeout", "missing"],
      detail,
    };
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") return rejected({ code: "SHARD_UNAVAILABLE", message: "m", data });
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    expect(
      await screen.findByText(`This shard could not be fetched: ${detail}. Try again later.`),
    ).toBeInTheDocument();
  });

  describe("shards closed and not final yet", () => {
    const UNFINAL: ShardCoverageList = {
      ...SAMPLE_LIST,
      as_of_height: 1500,
      frozen_count: 0,
      shards: [],
      unfinal_shards: [
        { shard_id: 1, closing_height: 900, final_height: 1620 },
        { shard_id: 0, closing_height: 868, final_height: 1588 },
      ],
    };

    /** The daemon as the page reads it: its status now, and its last health. */
    function daemon(status: { synced: boolean }, health: { synchronized: boolean; height: number }) {
      return { ...DAEMON, status: status as WalletStatus, health: health as ChainHealth };
    }
    const SYNCED = daemon({ synced: true }, { synchronized: true, height: 1500 });
    const SYNCING = daemon({ synced: false }, { synchronized: false, height: 1500 });

    const page = (state: DaemonState) => (
      <DaemonContext.Provider value={state}>
        <ShardPickerProvider>
          <Shards />
        </ShardPickerProvider>
      </DaemonContext.Provider>
    );

    async function renderUnfinal(list: ShardCoverageList, state: DaemonState) {
      let answer = list;
      vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
        if (cmd === "list_shards") return answer;
        if (cmd === "get_chain_constants") return { block_spacing: 120 };
        return null;
      }));
      const { rerender } = render(page(state));
      const waiting = await screen.findByRole("region", { name: "Closed, not final yet" });
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("get_chain_constants"));
      await settle();
      return {
        waiting,
        /** The daemon's state changes, and the list reads as `next` from here. */
        become: async (nextState: DaemonState, next: ShardCoverageList = answer) => {
          answer = next;
          await settle(() => rerender(page(nextState)));
        },
      };
    }

    const listReads = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "list_shards").length;

    // Red edits: start the list open; name the first row, not the soonest.
    it("gives them one line, and lists them when it is opened", async () => {
      const user = userEvent.setup();
      const { waiting } = await renderUnfinal(UNFINAL, SYNCED);
      await waitFor(() =>
        expect(waiting).toHaveTextContent(
          "2 shards closed, not final yet. The next is final from block 1,588, in about 3 hours.",
        ),
      );
      const summary = within(waiting).getByRole("button", { expanded: false });
      expect(within(waiting).queryByRole("listitem")).toBeNull();

      await user.click(summary);
      expect(summary).toHaveAttribute("aria-expanded", "true");
      expect(within(waiting).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
        "Shard #1 closed at block 900 and is final from block 1,620, in about 4 hours.",
        "Shard #0 closed at block 868 and is final from block 1,588, in about 3 hours.",
      ]);
      // A row is words, not a card to pick.
      expect(screen.queryByRole("button", { name: /Shard #0/i })).toBeNull();

      await user.click(summary);
      expect(within(waiting).queryByRole("listitem")).toBeNull();
    });

    it("says when a single one is final", async () => {
      const { waiting } = await renderUnfinal(
        { ...UNFINAL, unfinal_shards: UNFINAL.unfinal_shards.slice(1) },
        SYNCED,
      );
      expect(screen.getByText(/it can be kept once it is final/)).toBeInTheDocument();
      await waitFor(() =>
        expect(waiting).toHaveTextContent(
          "1 shard closed, not final yet. It is final from block 1,588, in about 3 hours.",
        ),
      );
    });

    // Red edit: drop the synced check, and a node catching up promises hours
    // for blocks it reads in minutes.
    it("gives the block and no time while the node is syncing", async () => {
      const user = userEvent.setup();
      const { waiting } = await renderUnfinal(UNFINAL, SYNCING);
      await user.click(within(waiting).getByRole("button"));
      expect(waiting).toHaveTextContent("The next is final from block 1,588.");
      expect(waiting).not.toHaveTextContent("in about");
    });

    // The page keeps the last health after the node goes. Red edit: read
    // synced from the health alone, and the time stays up.
    it("gives no time once the node has gone, and keeps the list", async () => {
      const { waiting, become } = await renderUnfinal(UNFINAL, SYNCED);
      expect(waiting).toHaveTextContent("in about 3 hours");
      await become(daemon({ synced: false }, { synchronized: true, height: 1500 }));
      expect(waiting).toHaveTextContent("The next is final from block 1,588.");
      expect(waiting).not.toHaveTextContent("in about");
      expect(listReads()).toBe(1);
    });

    // Red edit: read the list on arrival only, and it stays the one a node
    // still syncing gave.
    it("reads the list again when the node finishes syncing", async () => {
      const { waiting, become } = await renderUnfinal(UNFINAL, SYNCING);
      await become(daemon({ synced: true }, { synchronized: true, height: 2789 }), {
        ...UNFINAL,
        as_of_height: 2789,
        unfinal_shards: [{ shard_id: 40, closing_height: 2074, final_height: 2794 }],
      });
      expect(waiting).toHaveTextContent(
        "1 shard closed, not final yet. It is final from block 2,794, in about 10 minutes.",
      );
      expect(listReads()).toBe(2);
    });

    // Red edit: count from the list's own height, and an open page promises
    // the same wait for ever.
    it("counts the wait from the chain's height now, not the list's", async () => {
      const { waiting, become } = await renderUnfinal(UNFINAL, SYNCED);
      expect(waiting).toHaveTextContent("in about 3 hours");
      await become(daemon({ synced: true }, { synchronized: true, height: 1573 }));
      expect(waiting).toHaveTextContent("final from block 1,588, in about 30 minutes.");
      expect(listReads()).toBe(1);
    });
  });

  // Red edit: read a null count as 0, and an uncounted shard says nobody
  // serves it.
  it("says a served count the node has not made, and never shows it as zero", async () => {
    mockCoverage({
      ...SAMPLE_LIST,
      frozen_count: 2,
      shards: [SAMPLE_ROW, { ...SAMPLE_ROW, shard_id: 3, served_count: null }],
    });
    renderShards();
    const uncounted = await screen.findByRole("button", { name: /Shard #3/i });
    expect(within(uncounted).getByText("not counted yet")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /Shard #2/i })).getByText("0")).toBeInTheDocument();
  });

  // A frame shows only the answer to its own request. A retry is a new
  // request, so until it answers the frame is fetching, never the fault it
  // replaces. Red edit: show any answer, whatever request it answers.
  it("shows a retry as fetching until its own answer comes", async () => {
    const user = userEvent.setup();
    let views = 0;
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "list_shards") return Promise.resolve(SAMPLE_LIST);
      if (cmd === "get_shard_view") {
        views += 1;
        if (views === 1) {
          return rejected({ code: "SHARD_UNAVAILABLE", message: "no holder served it" });
        }
        return new Promise<never>(() => {});
      }
      return Promise.resolve(null);
    });
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    await user.click(await screen.findByLabelText("Could not be retrieved; retry"));
    expect(await screen.findByLabelText("Fetching")).toBeInTheDocument();
    expect(screen.queryByLabelText("Could not be retrieved; retry")).toBeNull();
  });

  it("retries a shard that could not be retrieved when asked", async () => {
    const user = userEvent.setup();
    let views = 0;
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") {
        views += 1;
        return rejected({ code: "SHARD_UNAVAILABLE", message: "no holder served it" });
      }
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    const retry = await screen.findByLabelText("Could not be retrieved; retry");
    await user.click(retry);
    await waitFor(() => expect(views).toBe(2));
    // Clicking the frame's retry does not toggle the card's selection.
    expect(screen.getByText("Selected")).toBeInTheDocument();
  });

  // A keyboard user retries with the frame's button the same as a mouse user,
  // and the card's own Enter/Space does not take the key from it. Red edit:
  // let the card's onKeyDown act on keys from the controls inside it.
  it.each([
    ["SHARD_UNAVAILABLE", "Could not be retrieved; retry", "{Enter}"],
    ["SHARD_VIEW_BUSY", "The node is busy; retry", " "],
    ["SHARD_NODE_TOR_DOWN", "Your node's Tor is not running; retry", "{Enter}"],
    ["DAEMON_SYNCING", "Your node is still syncing; retry", "{Enter}"],
    ["SHARD_NOT_FINAL", "Not final yet; check again", "{Enter}"],
    ["SHARD_NO_HOLDER", "Nobody keeps this shard yet; check again", " "],
  ])("retries %s from the keyboard without toggling the card", async (code, label, key) => {
    const user = userEvent.setup();
    let views = 0;
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return SAMPLE_LIST;
      if (cmd === "get_shard_view") {
        views += 1;
        return rejected({ code, message: "m" });
      }
      return null;
    }));
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Shard #2/i }));
    (await screen.findByLabelText(label)).focus();
    await user.keyboard(key);
    await waitFor(() => expect(views).toBe(2));
    expect(screen.getByText("Selected")).toBeInTheDocument();
  });

  it("drops session selection when coverage no longer lists the shard", async () => {
    const user = userEvent.setup();
    let list: ShardCoverageList = SAMPLE_LIST;
    vi.mocked(invoke).mockImplementation(answering((cmd: string) => {
      if (cmd === "list_shards") return list;
      if (cmd === "get_shard_view") {
        throw new Error("lazy PNG must not fetch on mount");
      }
      return null;
    }));
    renderShards();
    const card = await screen.findByRole("button", { name: /Shard #2/i });
    await user.click(card);
    expect(screen.getByText(/1 of 4096 shards selected/)).toBeInTheDocument();
    list = { ...SAMPLE_LIST, frozen_count: 0, shards: [] };
    await user.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => {
      expect(screen.getByText(/No frozen shards yet/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/shards selected/)).not.toBeInTheDocument();
  });
});
