import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { abbreviatedAddress } from "../../lib/addressDisplay";
import Receive from "../Receive";
import type { PaymentRequest } from "../../types/receiving";
import { rejected } from "../../test/tauri";

const MOCK_ADDRESS = "SKL1mock_account0_subaddr0...placeholder";
const PENDING_URI = `shekyl:${MOCK_ADDRESS}?amount=1500000000&label=Invoice%201042&rid=42&expiry=1700003600`;
const PENDING: PaymentRequest = {
  id: "42",
  label: "Invoice 1042",
  amount: "1500000000",
  created_at: 1_700_000_000,
  expiry: 1_700_003_600,
  state: "PENDING",
  uri: PENDING_URI,
};
const PAID: PaymentRequest = {
  id: "43",
  label: "",
  amount: "9007199254740993",
  created_at: 1_700_000_100,
  state: "MATCHED",
  matched_tx_hash: "ab".repeat(32),
  matched_output_index: 0,
  uri: `shekyl:${MOCK_ADDRESS}?amount=9007199254740993&rid=43`,
};

type Handler = (args?: Record<string, unknown>) => unknown;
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

const BASE: Record<string, Handler> = {
  get_primary_address: () => ({ address: MOCK_ADDRESS }),
  list_payment_requests: () => ({ payment_requests: [] }),
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  route(BASE);
});

describe("Receive page", () => {
  it("renders the page title", async () => {
    render(<Receive />);
    expect(screen.getByText("Receive SKL")).toBeInTheDocument();
    // The list's read settles after the title paints. Wait for it so the
    // update is not left hanging when the test ends.
    expect(await screen.findByText("No payment requests yet.")).toBeInTheDocument();
  });

  it("shows a short reading of the address until the pointer is over it", async () => {
    render(<Receive />);
    const short = abbreviatedAddress(MOCK_ADDRESS);
    expect(await screen.findByText(short)).toBeInTheDocument();
    expect(screen.queryByText(MOCK_ADDRESS)).not.toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByTestId("address-text"));
    expect(screen.getByText(MOCK_ADDRESS)).toBeInTheDocument();
  });

  it("copies the whole address from the right-click menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, writable: true, configurable: true });
    render(<Receive />);
    fireEvent.contextMenu(await screen.findByTestId("address-text"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(MOCK_ADDRESS);
    });
  });

  it("says so when the clipboard refuses, instead of pretending it copied", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, writable: true, configurable: true });
    render(<Receive />);
    fireEvent.contextMenu(await screen.findByTestId("address-text"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/copy failed/i);
    expect(screen.getByText(MOCK_ADDRESS)).toBeInTheDocument();
    // The button's "failed" state clears. The address stays, so it can be selected.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100));
    });
    expect(screen.getByText(MOCK_ADDRESS)).toBeInTheDocument();
  });

  it("shows 'No wallet open' when address is empty, and no request panels", () => {
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    render(<Receive />);
    expect(screen.getAllByText("No wallet open").length).toBeGreaterThan(0);
    expect(screen.queryByRole("form", { name: /request a payment/i })).not.toBeInTheDocument();
  });
});

/** A lowercase string as long as a full address (2,144 characters). */
const FULL_ADDRESS = ("tshekyl1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(70)).slice(0, 2144);

/** The page's QR codes (lucide's icons are 24-unit SVGs). */
const qrCodes = (root: HTMLElement) =>
  Array.from(root.querySelectorAll("svg")).filter((s) => s.getAttribute("viewBox") !== "0 0 24 24");

/**
 * **The address's code can be read off the screen.** A full address at L
 * with its 4-module quiet zone is 161 cells, drawn at two CSS pixels a
 * module or more. Dev drew it at M with no quiet zone, 173 cells in 192
 * pixels: 1.1 a module, which decoders could not read from a screenshot.
 * Red edit: put `level="M" marginSize={0} size={192}` back.
 */
describe("Receive — the address as a QR code", () => {
  it("is drawn at L with its quiet zone, two pixels a module or more", async () => {
    route({ ...BASE, get_primary_address: () => ({ address: FULL_ADDRESS }) });
    const { container } = render(<Receive />);
    await screen.findByRole("form", { name: /request a payment/i });
    const [code] = qrCodes(container);
    expect(code.getAttribute("viewBox")).toBe("0 0 161 161");
    expect(Number(code.getAttribute("width")) / 161).toBeGreaterThanOrEqual(2);
  });

  /**
   * **A payment link too long for any QR code says so, and the link is
   * still there to copy; the window does not go blank.** A long label
   * pushes the link past version 40, where the encoder throws; dev had
   * nothing to catch it. Red edit: render `QRCodeSVG` without the
   * `FitsInACode` boundary.
   */
  it("says a link is too long for a code and keeps the link to copy", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const label = encodeURIComponent("€".repeat(256));
    const uri = `shekyl:${FULL_ADDRESS}?amount=1500000000&label=${label}&rid=42`;
    const u = userEvent.setup();
    route({ ...BASE, create_payment_request: () => ({ id: "42", uri }) });
    render(<Receive />);
    await screen.findByRole("form", { name: /request a payment/i });
    await u.type(screen.getByLabelText(/amount \(skl\)/i), "1.5");
    await u.click(screen.getByRole("button", { name: /create payment link/i }));
    const card = await screen.findByTestId("payment-link");
    expect(within(card).getByRole("status")).toHaveTextContent(/too long to show as a QR code/i);
    expect(qrCodes(card)).toHaveLength(0);
    expect(within(card).getByTitle("Copy payment link")).toBeInTheDocument();
    expect(screen.getByText("Receive SKL")).toBeInTheDocument();
    quiet.mockRestore();
  });
});

describe("Payment requests", () => {
  it("creates a request with the contract's parameters and shows its link", async () => {
    const u = userEvent.setup();
    let created: Record<string, unknown> | undefined;
    route({
      ...BASE,
      create_payment_request: (args) => {
        created = args;
        return { id: "42", uri: `shekyl:${MOCK_ADDRESS}?amount=1500000000&label=Invoice%201042&rid=42` };
      },
    });
    render(<Receive />);
    await screen.findByRole("form", { name: /request a payment/i });
    await u.type(screen.getByLabelText(/amount \(skl\)/i), "1.5");
    await u.type(screen.getByLabelText(/^label/i), "Invoice 1042");
    await u.selectOptions(screen.getByLabelText(/expires/i), "24h");
    const before = Math.floor(Date.now() / 1000);
    await u.click(screen.getByRole("button", { name: /create payment link/i }));
    await screen.findByTestId("payment-link");
    expect(created).toMatchObject({ label: "Invoice 1042", amount: "1500000000" });
    const expiry = created?.expiry as number;
    expect(expiry).toBeGreaterThanOrEqual(before + 24 * 3600);
    expect(expiry).toBeLessThanOrEqual(before + 24 * 3600 + 5);
    expect(screen.getByText(/rid=42/)).toBeInTheDocument();
    // The list refetches so the new request appears without a reload.
    expect(calls("list_payment_requests").length).toBeGreaterThanOrEqual(2);
  });

  it("refuses an amount finer than an atomic unit before any call", async () => {
    const u = userEvent.setup();
    render(<Receive />);
    await screen.findByRole("form", { name: /request a payment/i });
    await u.type(screen.getByLabelText(/amount \(skl\)/i), "0.0000000001");
    await u.click(screen.getByRole("button", { name: /create payment link/i }));
    expect(calls("create_payment_request")).toHaveLength(0);
  });

  /**
   * **"Create payment link" is offered only for an amount the wallet will
   * ask for, and the field says why as it is typed.** Zero, a negative and
   * a word each show their reason under the amount and leave the button
   * disabled; Enter in the field creates nothing. A valid amount clears
   * the reason and offers the button. Red edit: in `RequestPaymentForm`,
   * offer the button for any non-empty amount, as before.
   */
  it.each([
    ["0", "The amount must be more than zero."],
    ["-1", "Type an amount in SKL, such as 1.5."],
    ["abc", "Type an amount in SKL, such as 1.5."],
  ])("refuses %s at the field and offers no link", async (typed, words) => {
    const u = userEvent.setup();
    render(<Receive />);
    const form = await screen.findByRole("form", { name: /request a payment/i });
    const amount = screen.getByLabelText(/amount \(skl\)/i);
    await u.type(amount, typed);
    expect(within(form).getByRole("alert")).toHaveTextContent(words);
    expect(amount).toHaveAttribute("aria-invalid", "true");
    const create = screen.getByRole("button", { name: /create payment link/i });
    expect(create).toBeDisabled();
    fireEvent.submit(form);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("create_payment_request")).toHaveLength(0);
    await u.clear(amount);
    await u.type(amount, "1.5");
    expect(within(form).queryByRole("alert")).toBeNull();
    expect(create).toBeEnabled();
  });

  it("lists requests with their state, exact amounts and a link for pending ones", async () => {
    const u = userEvent.setup();
    let listed: Record<string, unknown> | undefined;
    route({
      ...BASE,
      list_payment_requests: (args) => {
        listed = args;
        return { payment_requests: [PENDING, PAID] };
      },
    });
    render(<Receive />);
    expect(await screen.findByText("Invoice 1042")).toBeInTheDocument();
    expect(listed).toEqual({ filter: "ALL" });
    const pendingRow = screen.getByText("Invoice 1042").closest("li")!;
    const paidRow = screen.getByText("Request 43").closest("li")!;
    expect(within(pendingRow).getByText("Awaiting payment")).toBeInTheDocument();
    expect(within(pendingRow).getByText("1.500000000 SKL")).toBeInTheDocument();
    expect(within(paidRow).getByText("Paid")).toBeInTheDocument();
    expect(within(paidRow).getByText("9007199.254740993 SKL")).toBeInTheDocument();

    await u.click(screen.getByRole("button", { name: /show payment link for invoice 1042/i }));
    const link = await screen.findByTestId("payment-link");
    expect(link).not.toHaveTextContent(PENDING_URI);
    fireEvent.mouseEnter(within(link).getByTestId("address-text"));
    expect(link).toHaveTextContent(PENDING_URI);
    expect(calls("make_uri")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /show payment link for request 43/i })).not.toBeInTheDocument();
  });

  it("keeps the whole payment link selectable after a failed copy resets", async () => {
    const u = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      writable: true,
      configurable: true,
    });
    route({
      ...BASE,
      list_payment_requests: () => ({ payment_requests: [PENDING] }),
    });
    render(<Receive />);
    await u.click(await screen.findByRole("button", { name: /show payment link for invoice 1042/i }));
    const link = await screen.findByTestId("payment-link");
    await u.click(within(link).getByRole("button", { name: "Copy payment link" }));
    expect(await within(link).findByRole("alert")).toHaveTextContent(/copy failed/i);
    expect(link).toHaveTextContent(PENDING_URI);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100));
    });
    expect(link).toHaveTextContent(PENDING_URI);
  });

  it("a failed list is a fault, not a loading line that never ends", async () => {
    route({
      ...BASE,
      list_payment_requests: () => {
        return rejected("could not read payment requests");
      },
    });
    render(<Receive />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not read payment requests");
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(screen.queryByText("No payment requests yet.")).not.toBeInTheDocument();
  });

  it("a slow list for the previous filter cannot overwrite the one on screen", async () => {
    let resolveAll: (value: unknown) => void = () => {};
    route({
      ...BASE,
      list_payment_requests: (args) => {
        if (args?.filter === "ALL") return new Promise((resolve) => (resolveAll = resolve));
        return { payment_requests: [{ ...PENDING, label: "From pending" }] };
      },
    });
    const u = userEvent.setup();
    render(<Receive />);
    await u.click(await screen.findByRole("tab", { name: "Pending" }));
    expect(await screen.findByText("From pending")).toBeInTheDocument();
    resolveAll({ payment_requests: [{ ...PENDING, label: "From all" }] });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("From all")).not.toBeInTheDocument();
    expect(screen.getByText("From pending")).toBeInTheDocument();
  });

  it("filters by the contract's names", async () => {
    const u = userEvent.setup();
    const filters: unknown[] = [];
    route({
      ...BASE,
      list_payment_requests: (args) => {
        filters.push(args?.filter);
        return { payment_requests: [] };
      },
    });
    render(<Receive />);
    await screen.findByRole("tab", { name: "Pending" });
    await u.click(screen.getByRole("tab", { name: "Pending" }));
    await u.click(screen.getByRole("tab", { name: "Paid" }));
    await waitFor(() => expect(filters).toEqual(["ALL", "PENDING", "MATCHED"]));
  });
});
