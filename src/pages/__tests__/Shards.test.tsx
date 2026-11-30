import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ShardPickerProvider } from "../../context/ShardPickerContext";
import Shards from "../Shards";
import type { ShardCoverageList, ShardCoverageRow } from "../../types/shards";
import { answering, rejected } from "../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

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
      expect(screen.getByText(/No frozen archives yet/)).toBeInTheDocument();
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
      expect(screen.getByText("Archive #3")).toBeInTheDocument();
    });
    expect(screen.getByText("5.000000 SKL / epoch")).toBeInTheDocument();
    expect(screen.getByText("profit estimate unavailable")).toBeInTheDocument();
    // Selecting only the estimated shard totals it.
    await user.click(screen.getByRole("button", { name: /Archive #2/i }));
    expect(screen.getByText(/about 5\.000000 SKL \/ epoch/)).toBeInTheDocument();
  });

  it("lists profit, not regime or tier fields, and does not fetch PNGs on mount", async () => {
    mockCoverage(SAMPLE_LIST);
    renderShards();
    await waitFor(() => {
      expect(screen.getByText("Archive #2")).toBeInTheDocument();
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
    const card = await screen.findByRole("button", { name: /Archive #2/i });
    await user.click(card);
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(screen.getByText(/1 of 4096 archives selected/)).toBeInTheDocument();
  });

  it("surfaces a backend error with retry and never substitutes fixtures", async () => {
    vi.mocked(invoke).mockRejectedValue("boom");
    renderShards();
    await waitFor(() => {
      expect(screen.getByText(/Could not load archive coverage/)).toBeInTheDocument();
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
        throw new Error("could not retrieve this archive");
      }
      return null;
    }));
    renderShards();
    const card = await screen.findByRole("button", { name: /Archive #2/i });
    await user.click(card);
    await waitFor(() => {
      expect(
        vi.mocked(invoke).mock.calls.some((c) => c[0] === "get_shard_view"),
      ).toBe(true);
    });
    expect(screen.getByText("Archive #2")).toBeInTheDocument();
    expect(screen.getByText("5.000000 SKL / epoch")).toBeInTheDocument();
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(await screen.findByLabelText("Could not draw")).toHaveAttribute(
      "title",
      "could not retrieve this archive",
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
    await user.click(await screen.findByRole("button", { name: /Archive #2/i }));
    await waitFor(() => {
      expect(document.querySelector("img[src^='data:image/png;base64,']")).not.toBeNull();
    });
  });

  it.each([
    ["SHARD_STILL_OPEN", "Still open"],
    ["SHARD_UNAVAILABLE", "Could not be retrieved; retry"],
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
    await user.click(await screen.findByRole("button", { name: /Archive #2/i }));
    expect(await screen.findByLabelText(label)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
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
          return Promise.reject({ code: "SHARD_UNAVAILABLE", message: "no holder served it" });
        }
        return new Promise<never>(() => {});
      }
      return Promise.resolve(null);
    });
    renderShards();
    await user.click(await screen.findByRole("button", { name: /Archive #2/i }));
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
    await user.click(await screen.findByRole("button", { name: /Archive #2/i }));
    const retry = await screen.findByLabelText("Could not be retrieved; retry");
    await user.click(retry);
    await waitFor(() => expect(views).toBe(2));
    // Clicking the frame's retry does not toggle the card's selection.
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
    const card = await screen.findByRole("button", { name: /Archive #2/i });
    await user.click(card);
    expect(screen.getByText(/1 of 4096 archives selected/)).toBeInTheDocument();
    list = { ...SAMPLE_LIST, frozen_count: 0, shards: [] };
    await user.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => {
      expect(screen.getByText(/No frozen archives yet/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/archives selected/)).not.toBeInTheDocument();
  });
});
