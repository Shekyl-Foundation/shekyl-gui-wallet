import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import StakeForm from "../StakeForm";
import { DaemonContext, type DaemonState } from "../../../context/daemonState";
import { ShardPickerProvider } from "../../../context/ShardPickerContext";
import { useShardPicker } from "../../../context/useShardPicker";
import { answering, rejected } from "../../../test/tauri";
import type { StakeQuote } from "../../../types/staking";

const QUOTE: StakeQuote = {
  shard_ids: [3, 11],
  storage_bytes: 6_000_000,
  bond: "1500000000",
  post_fee: "400000000",
  release_fee: "4100000000",
  amount: "6000000000",
  cover_min: "1",
  cover_max: "749999999",
  cooldown_epochs: 2,
  epoch_blocks: 10_000,
  slash_missed_epochs: 3,
  slash_window_epochs: 5,
  expected_pay: null,
  admissible_height: null,
};

const SENT = { slot: 0, funding_tx: "ab".repeat(32), shard_ids: [3, 11], state: "pending" };

const daemon = {
  health: { height: 1_000, synchronized: true, block_spacing: 120 },
  status: { synced: true },
} as unknown as DaemonState;

/** The gallery's part: a card for shard 7 and one for shard 2. */
function Cards() {
  const { toggle } = useShardPicker();
  return (
    <>
      <button onClick={() => toggle(7, null)}>card 7</button>
      <button onClick={() => toggle(2, null)}>card 2</button>
    </>
  );
}

function renderForm(onStaked: () => void = () => {}) {
  return render(
    <DaemonContext.Provider value={daemon}>
      <ShardPickerProvider>
        <StakeForm onStaked={onStaked} />
        <Cards />
      </ShardPickerProvider>
    </DaemonContext.Provider>,
  );
}

/** Answers `get_stake_quote` and `stake`, and records what each was asked. */
function wallet(answers: { quote?: () => unknown; stake?: () => unknown } = {}) {
  const asked = { quotes: [] as unknown[], stakes: [] as unknown[] };
  vi.mocked(invoke).mockImplementation(
    answering((cmd: string, args?: unknown) => {
      switch (cmd) {
        case "get_chain_constants":
          return { coinbase_lock_window: 60, block_spacing: 120 };
        case "get_stake_quote":
          asked.quotes.push(args);
          return (answers.quote ?? (() => QUOTE))();
        case "stake":
          asked.stakes.push(args);
          return (answers.stake ?? (() => SENT))();
        default:
          return rejected(`unexpected command ${cmd}`);
      }
    }),
  );
  return asked;
}

const seeTerms = () => screen.getByRole("button", { name: "See the terms" });
const terms = () => screen.findByRole("region", { name: "The terms of this stake" });

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("StakeForm", () => {
  it("asks for a quote by amount, disk space or chosen shards, each alone", async () => {
    const user = userEvent.setup();
    const asked = wallet();
    renderForm();
    expect(seeTerms()).toBeDisabled();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    await terms();

    await user.click(screen.getByRole("radio", { name: /Disk space/ }));
    await user.type(screen.getByLabelText("Disk space to offer (GB)"), "0.01");
    await user.click(seeTerms());
    await terms();

    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    expect(seeTerms()).toBeDisabled();
    await user.click(screen.getByText("card 7"));
    await user.click(screen.getByText("card 2"));
    expect(screen.getByText(/2 shards chosen/)).toBeInTheDocument();
    await user.click(seeTerms());
    await terms();

    expect(asked.quotes).toEqual([
      { choice: { amount: "6500000000" } },
      { choice: { storage_bytes: 10_000_000 } },
      { choice: { shard_ids: [2, 7] } },
    ]);
    expect(asked.stakes).toEqual([]);
  });

  /**
   * The wallet draws afresh on every call, so the stake must name the shards
   * and the amount the person read. Red edit: send the typed amount.
   */
  it("stakes the quote's own shards and amount, not what was typed", async () => {
    const user = userEvent.setup();
    const asked = wallet();
    const onStaked = vi.fn();
    renderForm(onStaked);
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByText(/Stake sent \(slot 0/)).toBeInTheDocument();
    expect(screen.getByText("3, 11")).toBeInTheDocument();
    expect(asked.stakes).toEqual([{ shardIds: [3, 11], amount: "6000000000", password: "pw" }]);
    expect(onStaked).toHaveBeenCalledOnce();
  });

  it("shows every term the person agrees to", async () => {
    const user = userEvent.setup();
    wallet();
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    const shown = await terms();
    await waitFor(() => expect(shown).toHaveTextContent(/2 epochs \(about 28 days\)/));
    for (const words of [
      /0\.006 GB on this computer/,
      /2 shards/,
      /1\.5 SKL is locked/,
      /0\.4 SKL to post the bond, and 4\.1 SKL to release it/,
      /6 SKL, plus a privacy amount between 0\.000000001 and 0\.749999999 SKL/,
      /misses 3 of its last 5 checked epochs loses its share/,
      /returns change to this wallet/,
    ]) {
      expect(shown).toHaveTextContent(words);
    }
    expect(shown).not.toHaveTextContent(/has no price yet/);
  });

  // Red edit: default a null pay to zero.
  it("says the pay is not known, never zero, and when a bond can be posted", async () => {
    const user = userEvent.setup();
    let quote: StakeQuote = { ...QUOTE, admissible_height: 20_000 };
    wallet({ quote: () => quote });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    const shown = await terms();
    expect(within(shown).getByText("Not known yet.")).toBeInTheDocument();
    expect(shown).toHaveTextContent(/cannot be posted before block 20,000/);

    quote = { ...QUOTE, expected_pay: "20000000" };
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(seeTerms());
    expect(await terms()).toHaveTextContent(/About 0\.02 SKL in 1 epoch/);
  });

  // Red edit: keep the quote whatever the choice is now.
  it("puts the terms away when the chosen shards change under them", async () => {
    const user = userEvent.setup();
    wallet();
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.click(screen.getByText("card 2"));
    expect(screen.queryByRole("region", { name: "The terms of this stake" })).not.toBeInTheDocument();
    expect(seeTerms()).toBeEnabled();
  });

  // Red edit: leave the selection, and the next stake names the same set.
  it("forgets the chosen shards once they are staked", async () => {
    const user = userEvent.setup();
    wallet();
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByText(/Stake sent/)).toBeInTheDocument();
    expect(screen.getByText(/Click a shard in the list below/)).toBeInTheDocument();
  });

  // Red edit: keep the old terms, and the person retries into the same refusal.
  it("asks for new terms when the fee rose, and keeps them for a wrong password", async () => {
    const user = userEvent.setup();
    let refusal: string | object = "incorrect password";
    wallet({ stake: () => rejected(refusal) });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect password");
    await terms();

    refusal = {
      code: "STAKE_AMOUNT_CANNOT_BOND",
      message: "atomic units",
      data: { required: "7000000000", shortfall: "1000000000" },
    };
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/now needs 7 SKL/));
    expect(seeTerms()).toBeEnabled();
  });

  // A second stake is a second send. Red edit: drop the busy check and the
  // disabled button.
  it("sends one stake for a double click", async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    const asked = wallet({ stake: () => new Promise((resolve) => (answer = resolve)) });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.dblClick(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(asked.stakes).toHaveLength(1);
    answer(SENT);
    expect(await screen.findByText(/Stake sent/)).toBeInTheDocument();
    expect(asked.stakes).toHaveLength(1);
  });

  /** SL-D12: nothing that names a bond's shards is logged. */
  it("writes no quote, stake or refusal to the console", async () => {
    const user = userEvent.setup();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    wallet({ stake: () => rejected({ code: "SHARD_NOT_FINAL", message: "shard 3", data: { shard_id: 3, final_height: 5 } }) });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "6.5");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Shard 3/);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
