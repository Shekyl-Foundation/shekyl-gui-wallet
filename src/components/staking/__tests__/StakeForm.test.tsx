import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import StakeForm from "../StakeForm";
import { DaemonContext, type DaemonState } from "../../../context/daemonState";
import { ShardPickerProvider } from "../../../context/ShardPickerContext";
import { useShardPicker } from "../../../context/useShardPicker";
import WIRE from "../../../test/stakeWire.json";
import { answering, rejected } from "../../../test/tauri";
import type { StakeQuote } from "../../../types/staking";

/** Read by the back end's tests too, against the contract's own types. */
const QUOTE: StakeQuote = WIRE.quote;

const SAVED = WIRE.stake;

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

/** Answers `stake_quote` and `stake`, and records what each was asked. */
function wallet(answers: { quote?: () => unknown; stake?: () => unknown } = {}) {
  const asked = { quotes: [] as unknown[], stakes: [] as unknown[] };
  vi.mocked(invoke).mockImplementation(
    answering((cmd: string, args?: unknown) => {
      switch (cmd) {
        case "get_chain_constants":
          return { coinbase_lock_window: 60, block_spacing: 120 };
        case "stake_quote":
          asked.quotes.push(args);
          return (answers.quote ?? (() => QUOTE))();
        case "stake":
          asked.stakes.push(args);
          return (answers.stake ?? (() => SAVED))();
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
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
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

    expect(asked.quotes).toEqual(WIRE.choices.map((choice) => ({ choice })));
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
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByText(/Stake saved \(slot 0/)).toBeInTheDocument();
    expect(screen.getByText("3, 11")).toBeInTheDocument();
    expect(asked.stakes).toEqual([{ shard: [3, 11], amount: "8600000000", password: "pw" }]);
    expect(onStaked).toHaveBeenCalledOnce();
  });

  it("shows every term the person agrees to", async () => {
    const user = userEvent.setup();
    wallet();
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
    await user.click(seeTerms());
    const shown = await terms();
    await waitFor(() => expect(shown).toHaveTextContent(/20,000 blocks \(about 28 days\) has passed, counted from the start of the last epoch you served/));
    for (const words of [
      /0\.006 GB on this computer/,
      /2 shards/,
      /Takes at least 8\.61 SKL from your balance/,
      /It is sent once all of those shards are on this computer\. Until then you can cancel/,
      /Bond 1\.5 SKL: comes back when you stop, with any rewards/,
      /Fees about 7\.11 SKL: not returned/,
      /privacy amount of up to 0\.749999999 SKL, drawn at random, is taken on top\. It comes back/,
      /misses 3 of its last 5 checked epochs loses its share/,
      /returns change to this wallet/,
    ]) {
      expect(shown).toHaveTextContent(words);
    }
    expect(shown).not.toHaveTextContent(/has no price yet/);
  });

  /** The terms are longer than the window. Red edit: put the answer above them. */
  it("answers a stake under the button that asked, and brings it into view", async () => {
    const user = userEvent.setup();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    let stake: () => unknown = () => rejected("incorrect password");
    wallet({ quote: () => ({ ...QUOTE, admissible_height: 20_000 }), stake: () => stake() });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
    await user.click(seeTerms());
    const shown = await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    const refusal = await screen.findByRole("alert");
    expect(shown.compareDocumentPosition(refusal)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(scrolled.mock.contexts).toEqual([refusal]);

    stake = () => SAVED;
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(await screen.findByText(/Stake saved/)).toHaveTextContent(
      /Nothing has been sent yet.*then posts the bond some time after block 20,000, in about 26 days\./,
    );
    expect(scrolled).toHaveBeenCalledTimes(2);
    scrolled.mockRestore();
  });

  // Red edit: default a null pay to zero.
  it("says the pay is not known, never zero, and when a bond can be posted", async () => {
    const user = userEvent.setup();
    let quote: StakeQuote = { ...QUOTE, admissible_height: 20_000 };
    wallet({ quote: () => quote });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
    await user.click(seeTerms());
    const shown = await terms();
    expect(within(shown).getByText("Not known yet.")).toBeInTheDocument();
    expect(shown).toHaveTextContent(/cannot be posted before block 20,000/);

    quote = { ...QUOTE, profit: "20000000" };
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(seeTerms());
    expect(await terms()).toHaveTextContent(/About 0\.02 SKL in 1 epoch \(about 14 days\)/);
  });

  // Red edit: keep the quote and show it again when the selection returns.
  it("drops the terms when the chosen shards change, and does not bring them back", async () => {
    const user = userEvent.setup();
    const asked = wallet();
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.click(screen.getByText("card 2"));
    expect(screen.queryByRole("region", { name: "The terms of this stake" })).not.toBeInTheDocument();
    expect(seeTerms()).toBeEnabled();
    await user.click(screen.getByText("card 2"));
    expect(screen.queryByRole("region", { name: "The terms of this stake" })).not.toBeInTheDocument();
    expect(asked.quotes).toHaveLength(1);
    await user.click(seeTerms());
    await terms();
    expect(asked.quotes).toHaveLength(2);
  });

  // Red edit: derive the terms from the live selection, and a click during
  // the send unmounts them.
  it("keeps the terms of a stake that is still being sent", async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    const asked = wallet({ stake: () => new Promise((resolve) => (answer = resolve)) });
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    await user.click(screen.getByText("card 2"));
    expect(screen.getByRole("region", { name: "The terms of this stake" })).toBeInTheDocument();
    // No second stake can be asked for while this one is in flight.
    expect(screen.getByRole("button", { name: "Stake on these terms" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "See the terms" })).not.toBeInTheDocument();
    expect(asked.stakes).toHaveLength(1);
    answer(SAVED);
    expect(await screen.findByText(/Stake saved/)).toBeInTheDocument();
  });

  // Red edit: forget the stake in flight when the chosen shards change.
  it("shows a refusal that arrives after the chosen shards changed", async () => {
    const user = userEvent.setup();
    let refuse: (reason: unknown) => void = () => {};
    wallet({ stake: () => new Promise((_, reject) => (refuse = reject)) });
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByRole("button", { name: "Stake on these terms" }));
    await user.click(screen.getByText("card 2"));
    refuse("incorrect password");
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect password");
    // Those terms were for the old choice, so they go once the answer is in.
    expect(seeTerms()).toBeEnabled();
  });

  /**
   * Undoing the gallery returns to the quoted shards. Red edit: show those
   * terms again, password and all, with no new quote.
   */
  it("does not bring the terms or the password back when the quoted shards return", async () => {
    const user = userEvent.setup();
    const asked = wallet();
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.click(screen.getByText("card 2"));
    await user.click(screen.getByText("card 2"));
    expect(screen.queryByRole("region", { name: "The terms of this stake" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Wallet password")).not.toBeInTheDocument();
    expect(seeTerms()).toBeEnabled();
    expect(asked.quotes).toHaveLength(1);
  });

  /**
   * A quote that was already asked can still arrive after the person has
   * left that choice and come back. Red edit: show it.
   */
  it("ignores terms that arrive after the chosen shards left and came back", async () => {
    const user = userEvent.setup();
    let finish: (quote: StakeQuote) => void = () => {};
    wallet({
      quote: () =>
        new Promise<StakeQuote>((resolve) => {
          finish = resolve;
        }),
    });
    renderForm();
    await user.click(screen.getByRole("radio", { name: /Shards I choose/ }));
    await user.click(screen.getByText("card 7"));
    await user.click(seeTerms());
    expect(screen.getByRole("button", { name: /Working out the terms/ })).toBeDisabled();
    await user.click(screen.getByText("card 2"));
    await user.click(screen.getByText("card 2"));
    finish(QUOTE);
    await waitFor(() => expect(seeTerms()).toBeEnabled());
    expect(screen.queryByRole("region", { name: "The terms of this stake" })).not.toBeInTheDocument();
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
    expect(await screen.findByText(/Stake saved/)).toBeInTheDocument();
    expect(screen.getByText(/Click a shard in the list below/)).toBeInTheDocument();
  });

  // Red edit: keep the old terms, and the person retries into the same refusal.
  it("asks for new terms when the fee rose, and keeps them for a wrong password", async () => {
    const user = userEvent.setup();
    let refusal: string | object = "incorrect password";
    wallet({ stake: () => rejected(refusal) });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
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
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
    await user.click(seeTerms());
    await terms();
    await user.type(screen.getByLabelText("Wallet password"), "pw");
    await user.dblClick(screen.getByRole("button", { name: "Stake on these terms" }));
    expect(asked.stakes).toHaveLength(1);
    answer(SAVED);
    expect(await screen.findByText(/Stake saved/)).toBeInTheDocument();
    expect(asked.stakes).toHaveLength(1);
  });

  /** SL-D12: nothing that names a bond's shards is logged. */
  it("writes no quote, stake or refusal to the console", async () => {
    const user = userEvent.setup();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    wallet({ stake: () => rejected({ code: "SHARD_NOT_FINAL", message: "shard 3", data: { shard_id: 3, final_height: 5 } }) });
    renderForm();
    await user.type(screen.getByLabelText("Amount to stake (SKL)"), "9");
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
