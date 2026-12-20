import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import PaymentProof from "../PaymentProof";
import { answering, rejected } from "../../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

/** The panel with a transaction id and an address typed. */
async function filled() {
  const user = userEvent.setup();
  const view = render(<PaymentProof />);
  await user.type(screen.getByLabelText("Transaction id"), "ab");
  await user.type(screen.getByLabelText("Address"), "addr");
  return { user, ...view };
}

describe("PaymentProof", () => {
  it("says where the proof was saved and what sharing it reveals, and shows no proof", async () => {
    vi.mocked(invoke).mockImplementation(
      answering(() => ({ path: "/proofs/payment.txt", direction: "OUTBOUND" })),
    );
    const { user, container } = await filled();
    await user.click(screen.getByRole("button", { name: "Prove payment" }));
    expect(
      await screen.findByText(
        /a payment this wallet sent saved to \/proofs\/payment\.txt\. Share it only .* reveals the transaction key\./,
      ),
    ).toHaveClass("text-emerald-200");
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("names no file to the wallet: the dialog is the wallet's", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => ({ valid: false })));
    const { user } = await filled();
    await user.click(screen.getByRole("button", { name: "Check payment" }));
    await screen.findByText(/does not check out/);
    expect(invoke).toHaveBeenCalledWith("check_tx_proof", { txid: "ab", address: "addr", message: "" });
  });

  it.each([
    ["Prove payment", { path: null, direction: "OUTBOUND" }],
    ["Check payment", null],
  ])("says nothing when the dialog of %s is closed", async (name, answer) => {
    vi.mocked(invoke).mockImplementation(answering(() => answer));
    const { user, container } = await filled();
    await user.click(screen.getByRole("button", { name }));
    expect(screen.getByRole("button", { name })).toBeEnabled();
    expect(container.querySelector(".text-emerald-200, .text-red-300")).toBeNull();
  });

  it("shows a proof that does not check out as a fault", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => ({ valid: false })));
    const { user } = await filled();
    await user.click(screen.getByRole("button", { name: "Check payment" }));
    const notice = await screen.findByText("This payment proof does not check out.");
    expect(notice).toHaveClass("text-red-300");
    expect(notice).not.toHaveClass("text-emerald-200");
  });

  it("says why a file is not the proof asked for", async () => {
    const message = "That file cannot be checked: this is a reserve proof, not a payment proof";
    vi.mocked(invoke).mockImplementation(answering(() => rejected({ code: "PROOF_MALFORMED", message })));
    const { user } = await filled();
    await user.click(screen.getByRole("button", { name: "Check payment" }));
    expect(await screen.findByText(message)).toHaveClass("text-red-300");
  });

  it("drops a passing check when an input changes", async () => {
    vi.mocked(invoke).mockImplementation(
      answering(() => ({ valid: true, received: "1000000000", confirmations: 1 })),
    );
    const { user } = await filled();
    await user.click(screen.getByRole("button", { name: "Check payment" }));
    expect(await screen.findByText(/checks out/)).toHaveClass("text-emerald-200");
    await user.type(screen.getByLabelText("Transaction id"), "c");
    expect(screen.queryByText(/checks out/)).not.toBeInTheDocument();
  });
});
