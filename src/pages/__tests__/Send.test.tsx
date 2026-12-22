import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import Send from "../Send";
import { TorContext } from "../../context/torState";
import type { TorRead } from "../../types/tor";
import type { BuiltPendingTx, FeeTierQuote, SendError, SubmitResult } from "../../types/send";
import { VERDICT_NOT_SAVED } from "../../types/send";
import { rejected } from "../../test/tauri";
import { DaemonContext, type DaemonState } from "../../context/daemonState";
import type { WalletStatus } from "../../types/daemon";

const QUOTE: FeeTierQuote = {
  economy: "100000000",
  standard: "200000000",
  high: "400000000",
  tree_depth: 6,
};
const BUILT: BuiltPendingTx = { pending_tx_id: "42", fee: "250000000", content_gen: 0 };
const REBUILT: BuiltPendingTx = { pending_tx_id: "43", fee: "250000001", content_gen: 0 };
const ACCEPTED: SubmitResult = {
  tx_hash: "ab".repeat(32),
  verdict: "ACCEPTED",
  verdict_saved: true,
  confirmed_height: null,
};
const MISMATCH: SendError = { code: "CONTENT_GEN_MISMATCH", message: "content generation mismatch", reservation: "held" };
const AMBIGUOUS: SendError = { code: "SUBMIT_AMBIGUOUS", message: "daemon submit ambiguous", reservation: "in-flight" };
const DISCARD_FAILED: SendError = { code: "INTERNAL_ERROR", message: "discard transaction: io", reservation: "held" };
const NOT_SAVED: SendError = {
  code: "SAVE_NOT_WRITABLE",
  message: "the send was not saved, so it was not sent — the wallet's folder is not writable; make it writable for this account and submit again, or discard the send",
  reservation: "held",
};

type Handler = (args?: Record<string, unknown>) => unknown;

/** Route `invoke` by command name; unrouted commands reject loudly. */
function route(handlers: Record<string, Handler>) {
  vi.mocked(invoke).mockImplementation((cmd, args) => {
    const h = handlers[cmd];
    if (!h) return Promise.reject(new Error(`unrouted invoke ${String(cmd)}`));
    // A handler fails a command with rejected(...); a throw becomes a
    // rejection too, as in an async function.
    return new Promise((resolve) => resolve(h(args as Record<string, unknown>)));
  });
}

const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd);
const user = () => userEvent.setup();

async function fillForm(u: ReturnType<typeof userEvent.setup>, amount = "1.5") {
  await u.type(screen.getByLabelText(/recipient address/i), "shekyl1abc123");
  await u.type(screen.getByPlaceholderText("0.0000"), amount);
}

async function reachReview(u: ReturnType<typeof userEvent.setup>, amount?: string) {
  await fillForm(u, amount);
  await u.click(screen.getByRole("button", { name: /review/i }));
  await screen.findByTestId("review");
}

const confirm = (u: ReturnType<typeof userEvent.setup>) =>
  u.click(screen.getByRole("button", { name: /confirm and send/i }));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("Send page", () => {
  it("shows the three tier quotes from one fetch, and the form", async () => {
    route({ get_default_fee_priority: () => QUOTE });
    render(<Send />);
    expect(screen.getByText("Send SKL")).toBeInTheDocument();
    expect(await screen.findByText("≈ 0.200000 SKL")).toBeInTheDocument();
    expect(screen.getByText("≈ 0.100000 SKL")).toBeInTheDocument();
    expect(screen.getByText("≈ 0.400000 SKL")).toBeInTheDocument();
    expect(calls("get_default_fee_priority")).toHaveLength(1);
  });

  it("never builds a transaction while the user is typing", async () => {
    route({ get_default_fee_priority: () => QUOTE });
    render(<Send />);
    await fillForm(user());
    await new Promise((r) => setTimeout(r, 800)); // longer than any debounce the old page had
    expect(calls("build_pending_tx")).toHaveLength(0);
  });

  it("Review builds exactly once with the chosen tier and shows the exact fee", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT });
    const u = user();
    render(<Send />);
    await u.click(screen.getByRole("radio", { name: /^high/i }));
    await reachReview(u);
    expect(calls("build_pending_tx")).toEqual([
      ["build_pending_tx", { address: "shekyl1abc123", amount: "1500000000", priority: "high" }],
    ]);
    expect(screen.getByTestId("exact-fee")).toHaveTextContent("0.250000000 SKL");
    expect(screen.getByTestId("total")).toHaveTextContent("1.750000000 SKL");
  });

  it("carries amounts above 2^53 atomic units to Rust losslessly", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT });
    const u = user();
    render(<Send />);
    await reachReview(u, "9007199.254740993");
    expect(calls("build_pending_tx")[0][1]).toMatchObject({ amount: "9007199254740993" });
  });

  it("renders fees that differ by one atomic unit differently", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => REBUILT });
    const u = user();
    render(<Send />);
    await reachReview(u);
    expect(screen.getByTestId("exact-fee")).toHaveTextContent("0.250000001 SKL");
  });

  it("Confirm submits that reservation with its content_gen and shows the verdict", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, submit_pending_tx: () => ACCEPTED });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(await screen.findByText("Transaction accepted by your node.")).toBeInTheDocument();
    expect(calls("submit_pending_tx")).toEqual([["submit_pending_tx", { pendingTxId: "42", seenGen: 0 }]]);
    expect(calls("discard_pending_tx")).toHaveLength(0);
  });

  it("a send whose verdict was not saved says so beside the verdict", async () => {
    const unsaved: SubmitResult = { ...ACCEPTED, verdict_saved: false };
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, submit_pending_tx: () => unsaved });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(
      await screen.findByText((text) =>
        text.startsWith(`Transaction accepted by your node. ${VERDICT_NOT_SAVED}`),
      ),
    ).toBeInTheDocument();
  });

  it("Cancel discards the reservation and returns to the form", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, discard_pending_tx: () => undefined });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await u.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId("review")).not.toBeInTheDocument());
    expect(calls("discard_pending_tx")).toEqual([["discard_pending_tx", { pendingTxId: "42" }]]);
    expect(screen.getByRole("button", { name: /review/i })).toBeInTheDocument();
  });

  it("a failed discard keeps the reservation owned: review stays, the failure shows, Cancel retries", async () => {
    let discards = 0;
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      discard_pending_tx: () => {
        discards += 1;
        if (discards === 1) return rejected(DISCARD_FAILED);
        return undefined;
      },
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await u.click(screen.getByRole("button", { name: /cancel/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be released/);
    expect(screen.getByTestId("review")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId("review")).not.toBeInTheDocument());
    expect(calls("discard_pending_tx")).toHaveLength(2);
  });

  it("nothing can act on a reservation while its discard is in flight", async () => {
    let releaseDiscard: () => void = () => {};
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      discard_pending_tx: () => new Promise<void>((resolve) => (releaseDiscard = resolve)),
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await u.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /confirm and send/i })).toBeDisabled());
    await u.click(screen.getByRole("button", { name: /confirm and send/i }));
    expect(calls("submit_pending_tx")).toHaveLength(0);
    releaseDiscard();
    await waitFor(() => expect(screen.queryByTestId("review")).not.toBeInTheDocument());
    expect(calls("submit_pending_tx")).toHaveLength(0);
    expect(calls("discard_pending_tx")).toHaveLength(1);
  });

  it("a content change discards, rebuilds once, and never resubmits the stale generation", async () => {
    let submits = 0;
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => (calls("build_pending_tx").length === 1 ? BUILT : REBUILT),
      discard_pending_tx: () => undefined,
      submit_pending_tx: () => {
        submits += 1;
        if (submits === 1) return rejected(MISMATCH);
        return ACCEPTED;
      },
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    await screen.findByRole("status");
    await waitFor(() => expect(screen.getByTestId("exact-fee")).toHaveTextContent("0.250000001 SKL"));
    expect(calls("submit_pending_tx")).toHaveLength(1);
    expect(calls("discard_pending_tx")).toEqual([["discard_pending_tx", { pendingTxId: "42" }]]);
    expect(calls("build_pending_tx")).toHaveLength(2);
    await confirm(u);
    expect(await screen.findByText("Transaction accepted by your node.")).toBeInTheDocument();
    expect(calls("submit_pending_tx")[1][1]).toEqual({ pendingTxId: "43", seenGen: 0 });
  });

  it("a content change whose discard fails never stacks a second reservation", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      discard_pending_tx: () => {
        return rejected(DISCARD_FAILED);
      },
      submit_pending_tx: () => {
        return rejected(MISMATCH);
      },
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be released/);
    expect(screen.getByTestId("review")).toBeInTheDocument();
    expect(calls("build_pending_tx")).toHaveLength(1);
    expect(calls("submit_pending_tx")).toHaveLength(1);
  });

  it("leaving the page while reviewing discards the reservation", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, discard_pending_tx: () => undefined });
    const u = user();
    const view = render(<Send />);
    await reachReview(u);
    view.unmount();
    await waitFor(() => expect(calls("discard_pending_tx")).toEqual([["discard_pending_tx", { pendingTxId: "42" }]]));
  });

  it("a build failure is shown and nothing is discarded", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => {
        return rejected({ code: "INSUFFICIENT_FUNDS", message: "insufficient funds", reservation: "gone" });
      },
    });
    const u = user();
    render(<Send />);
    await fillForm(u);
    await u.click(screen.getByRole("button", { name: /review/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("insufficient funds");
    expect(calls("discard_pending_tx")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /review/i })).toBeInTheDocument();
  });

  it("an amount with more precision than an atomic unit is refused by the form before any build", async () => {
    route({ get_default_fee_priority: () => QUOTE });
    const u = user();
    render(<Send />);
    await fillForm(u, "0.0000000001");
    expect(screen.getByPlaceholderText("0.0000")).toBeInvalid();
    await u.click(screen.getByRole("button", { name: /review/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("build_pending_tx")).toHaveLength(0);
    expect(screen.queryByTestId("review")).not.toBeInTheDocument();
  });

  it("a pasted payment link fills the address and amount through parse_uri, and says so", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      parse_uri: (args) => {
        expect(args).toEqual({ uri: "shekyl:shekyl1abc123?amount=1500000000&label=Rent&rid=42" });
        return { address: "shekyl1abc123", amount: "1500000000", label: "Rent", rid: "42" };
      },
      build_pending_tx: () => BUILT,
    });
    const u = user();
    render(<Send />);
    await u.click(screen.getByLabelText(/recipient address/i));
    await u.paste("shekyl:shekyl1abc123?amount=1500000000&label=Rent&rid=42");
    await waitFor(() => expect(screen.getByLabelText(/recipient address/i)).toHaveValue("shekyl1abc123"));
    expect(screen.getByPlaceholderText("0.0000")).toHaveValue("1.500000000");
    expect(screen.getByTestId("link-notice")).toHaveTextContent(/"Rent".*request 42/);
    await u.click(screen.getByRole("button", { name: /review/i }));
    await screen.findByTestId("review");
    expect(calls("build_pending_tx")[0][1]).toMatchObject({ address: "shekyl1abc123", amount: "1500000000", rid: "42" });
  });

  it("an address edited by hand after a link answers no request", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      parse_uri: () => ({ address: "shekyl1abc123", amount: "1500000000", rid: "42" }),
      build_pending_tx: () => BUILT,
    });
    const u = user();
    render(<Send />);
    const field = screen.getByLabelText(/recipient address/i);
    await u.click(field);
    await u.paste("shekyl:shekyl1abc123?amount=1500000000&rid=42");
    await waitFor(() => expect(field).toHaveValue("shekyl1abc123"));
    await u.type(field, "4");
    await u.click(screen.getByRole("button", { name: /review/i }));
    await screen.findByTestId("review");
    expect(calls("build_pending_tx")[0][1]).toMatchObject({ address: "shekyl1abc1234", rid: undefined });
  });

  it("review waits until the payment link has been read, then builds that address and amount", async () => {
    let resolveParse: (value: unknown) => void = () => {};
    route({
      get_default_fee_priority: () => QUOTE,
      parse_uri: () => new Promise((resolve) => (resolveParse = resolve)),
      build_pending_tx: () => BUILT,
    });
    const u = user();
    render(<Send />);
    const field = screen.getByLabelText(/recipient address/i);
    await u.click(field);
    await u.type(field, "shekyl1old");
    await u.type(screen.getByPlaceholderText("0.0000"), "1");
    await u.clear(field);
    await u.paste("shekyl:shekyl1new?amount=2000000000");
    expect(field).toHaveValue("shekyl:shekyl1new?amount=2000000000");
    expect(screen.getByRole("button", { name: /reading link/i })).toBeDisabled();
    fireEvent.submit(field.closest("form")!);
    expect(calls("build_pending_tx")).toHaveLength(0);
    resolveParse({ address: "shekyl1new", amount: "2000000000", label: "Rent" });
    await waitFor(() => expect(field).toHaveValue("shekyl1new"));
    expect(screen.getByPlaceholderText("0.0000")).toHaveValue("2.000000000");
    await u.click(screen.getByRole("button", { name: /^review$/i }));
    await screen.findByTestId("review");
    expect(calls("build_pending_tx")[0][1]).toMatchObject({ address: "shekyl1new", amount: "2000000000" });
  });

  it("a parse that resolves for an older paste never overwrites a newer one", async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    let parses = 0;
    route({
      get_default_fee_priority: () => QUOTE,
      parse_uri: () => {
        parses += 1;
        if (parses === 1) return new Promise((resolve) => (resolveFirst = resolve));
        return { address: "shekyl1second", amount: "2000000000" };
      },
    });
    const u = user();
    render(<Send />);
    const field = screen.getByLabelText(/recipient address/i);
    await u.click(field);
    await u.paste("shekyl:shekyl1first?amount=1000000000");
    await u.clear(field);
    await u.paste("shekyl:shekyl1second?amount=2000000000");
    await waitFor(() => expect(field).toHaveValue("shekyl1second"));
    resolveFirst({ address: "shekyl1first", amount: "1000000000" });
    await new Promise((r) => setTimeout(r, 20));
    expect(field).toHaveValue("shekyl1second");
    expect(screen.getByPlaceholderText("0.0000")).toHaveValue("2.000000000");
  });

  it("a malformed payment link is refused and the field keeps what was typed", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      parse_uri: () => {
        return rejected("invalid payment URI: missing or empty address in payment URI");
      },
    });
    const u = user();
    render(<Send />);
    await u.click(screen.getByLabelText(/recipient address/i));
    await u.paste("shekyl:");
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid payment URI/);
    expect(screen.getByLabelText(/recipient address/i)).toHaveValue("shekyl:");
    expect(screen.queryByTestId("link-notice")).not.toBeInTheDocument();
  });

  /**
   * A send that was not saved sent nothing, and its reservation is still
   * the page's (finding on #74): the page stays in review with it, so
   * Confirm submits the same reservation again and Cancel releases it.
   * Red edit: treat `held` as in flight (the handle is dropped and the
   * inputs stay locked with nothing to release them).
   */
  it("keeps a held reservation under review, to confirm again or cancel", async () => {
    let submits = 0;
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      submit_pending_tx: () => {
        submits += 1;
        if (submits === 1) return rejected(NOT_SAVED);
        return ACCEPTED;
      },
      discard_pending_tx: () => ({}),
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nothing was sent\. Confirm to try again/);
    expect(screen.getByTestId("review")).toBeInTheDocument();
    expect(calls("discard_pending_tx")).toHaveLength(0);
    await confirm(u);
    expect(await screen.findByText("Transaction accepted by your node.")).toBeInTheDocument();
    expect(calls("submit_pending_tx")).toEqual([
      ["submit_pending_tx", { pendingTxId: "42", seenGen: 0 }],
      ["submit_pending_tx", { pendingTxId: "42", seenGen: 0 }],
    ]);
    expect(calls("build_pending_tx")).toHaveLength(1);
  });

  /**
   * As met on testnet: the wallet was behind, the node refused the send,
   * and the page read "submit rejected Nothing was sent. Confirm to try
   * again". Red edit: pass the page the general advice only.
   */
  it("tells a send refused over an old view of the chain to wait, and keeps it", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      submit_pending_tx: () =>
        rejected({
          code: "SUBMIT_REJECTED",
          message: "submit rejected",
          reservation: "held",
          data: { verdict: "rejected", cause: "stale_root" },
        }),
      discard_pending_tx: () => ({}),
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Submit rejected. Nothing was sent. Wait until the top of the wallet says Synced, then confirm again",
    );
    expect(screen.getByTestId("review")).toBeInTheDocument();
    expect(calls("discard_pending_tx")).toHaveLength(0);
  });

  it("cancels a held reservation by releasing it", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      submit_pending_tx: () => {
        return rejected(NOT_SAVED);
      },
      discard_pending_tx: () => ({}),
    });
    const u = user();
    render(<Send />);
    await reachReview(u);
    await confirm(u);
    await screen.findByRole("alert");
    await u.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() =>
      expect(calls("discard_pending_tx")).toEqual([["discard_pending_tx", { pendingTxId: "42" }]]),
    );
  });

  it("a reservation in flight is never discarded by the page", async () => {
    route({
      get_default_fee_priority: () => QUOTE,
      build_pending_tx: () => BUILT,
      submit_pending_tx: () => {
        return rejected(AMBIGUOUS);
      },
    });
    const u = user();
    const view = render(<Send />);
    await reachReview(u);
    await confirm(u);
    expect(await screen.findByRole("alert")).toHaveTextContent(/check Transactions/);
    view.unmount();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("discard_pending_tx")).toHaveLength(0);
  });
});

describe("Send — what the node's Tor state meant for an accepted send", () => {
  const torRead = (sends: TorRead["sends"]): TorRead => ({
    shown: true,
    text: "core's words",
    sends,
    names_clock: false,
    fixes: [],
  });

  /**
   * The sentence beside an accepted send is of the node as it was when the
   * person confirmed (finding on #73). The node then reads differently: a
   * send that was held when confirmed is still said to have been held, and
   * a later "offline" never makes one that went out read as not gone out.
   * Red edit: pass the live reading to `verdictLine` (the line follows the
   * node after the send).
   */
  it("keeps the reading the person confirmed against", async () => {
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, submit_pending_tx: () => ACCEPTED });
    const u = user();
    const page = (sends: TorRead["sends"]) => (
      <TorContext.Provider value={{ read: torRead(sends), error: null, refresh: () => {} }}>
        <Send />
      </TorContext.Provider>
    );
    const { rerender } = render(page("held"));
    await reachReview(u);
    await confirm(u);
    const held = /Your node was holding its own transactions when it took this one/;
    expect(await screen.findByText(held)).toBeInTheDocument();
    rerender(page("offline"));
    expect(screen.getByText(held)).toBeInTheDocument();
    expect(screen.queryByText(/offline/)).toBeNull();
    rerender(page("hidden"));
    expect(screen.getByText(held)).toBeInTheDocument();
  });

  /**
   * A send the node has taken but not checked yet (core #1944) reads as
   * delivered, not as a failure, and says what the node's Tor state meant
   * for it as an accepted send does. Red edit: drop `QUEUED` from
   * `tookIt` in `verdictLine` (the Tor sentence goes).
   */
  it("a send the node holds to check later reads as delivered, with the Tor reading", async () => {
    const queued: SubmitResult = { ...ACCEPTED, verdict: "QUEUED" };
    route({ get_default_fee_priority: () => QUOTE, build_pending_tx: () => BUILT, submit_pending_tx: () => queued });
    const u = user();
    render(
      <TorContext.Provider value={{ read: torRead("held"), error: null, refresh: () => {} }}>
        <Send />
      </TorContext.Provider>,
    );
    await reachReview(u);
    await confirm(u);
    const line = await screen.findByText(/^Transaction delivered to your node\./);
    expect(line).toHaveTextContent("you don't need to send it again.");
    expect(line).toHaveTextContent("Your node was holding its own transactions when it took this one");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls("discard_pending_tx")).toHaveLength(0);
  });
});

/**
 * **Send offers Review only for an amount the wallet will send, and says
 * why at the field as it is typed.** Zero, a negative and a word each show
 * their reason under the amount and leave Review disabled; Enter in the
 * field builds nothing either. An empty field holds Review back without a
 * reason; a valid amount offers it. Red edit: drop the amount check from
 * Review's `disabled` (Review is offered for "0").
 */
describe("Send — the amount, read as it is typed", () => {
  const review = () => screen.getByRole("button", { name: /review/i });
  const amountField = () => screen.getByLabelText(/amount \(skl\)/i);

  it.each([
    ["0", "The amount must be more than zero."],
    ["-1", "Type an amount in SKL, such as 1.5."],
    ["abc", "Type an amount in SKL, such as 1.5."],
    ["1.0000000001", "An amount has at most 9 digits after the point."],
  ])("%s is refused at the field and offers no Review", async (typed, words) => {
    route({ get_default_fee_priority: () => QUOTE });
    const u = user();
    render(<Send />);
    await u.type(screen.getByLabelText(/recipient address/i), "shekyl1abc123");
    await u.type(amountField(), typed);
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    expect(review()).toBeDisabled();
    fireEvent.submit(amountField().closest("form")!);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("build_pending_tx")).toHaveLength(0);
  });

  it("an empty amount holds Review back without a reason, and a valid one offers it", async () => {
    route({ get_default_fee_priority: () => QUOTE });
    const u = user();
    render(<Send />);
    await u.type(screen.getByLabelText(/recipient address/i), "shekyl1abc123");
    expect(review()).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
    await u.type(amountField(), "1.5");
    expect(review()).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

/**
 * **The address field shows the start of an address on the wallet's own
 * network, with the prefix core gave the status.** On testnet it reads
 * "tshekyl1...", on mainnet "shekyl1..."; before the status is known it
 * names what it wants. Red edit: put the
 * fixed "shekyl1..." placeholder back.
 */
describe("Send — the address placeholder follows the network", () => {
  function onNetwork(network: string | null, addressPrefix = "") {
    const status: WalletStatus | null =
      network === null
        ? null
        : {
            connected: true,
            wallet_open: true,
            wallet_name: "w",
            remote_endpoint: null,
            network,
            address_prefix: addressPrefix,
            synced: true,
            catching_up: false,
            refusal: null,
          };
    const value: DaemonState = {
      health: null,
      pqc: null,
      security: null,
      status,
      connected: true,
      hasEverConnected: true,
      waitingSeconds: 0,
      loading: false,
      error: null,
      refresh: () => {},
    };
    route({ get_default_fee_priority: () => QUOTE });
    render(
      <DaemonContext.Provider value={value}>
        <Send />
      </DaemonContext.Provider>,
    );
    return screen.getByLabelText(/recipient address/i);
  }

  it.each([
    ["testnet", "tshekyl", "tshekyl1..."],
    ["mainnet", "shekyl", "shekyl1..."],
  ])("on %s it reads the status's prefix", (network, prefix, placeholder) => {
    expect(onNetwork(network, prefix)).toHaveAttribute("placeholder", placeholder);
  });

  it("before the network is known it suggests no network's prefix", () => {
    expect(onNetwork(null)).toHaveAttribute("placeholder", "Paste an address");
  });
});
