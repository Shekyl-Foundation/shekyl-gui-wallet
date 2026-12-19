import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ReserveProof from "../ReserveProof";
import { answering, settle } from "../../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

const CHECKED = { valid: true, total: "1000000000", spent: "0", output_count: 1 };
const SAVED = { path: "/proofs/reserve.txt", total: "1000000000", output_count: 2 };

describe("ReserveProof", () => {
  it("says where the proof was saved, and shows no proof", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => SAVED));
    const user = userEvent.setup();
    const { container } = render(<ReserveProof />);
    await user.click(screen.getByRole("button", { name: "Prove reserve" }));
    expect(await screen.findByText(/across 2 outputs saved to \/proofs\/reserve\.txt\./)).toHaveClass(
      "text-emerald-200",
    );
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("names no file to the wallet: the dialog is the wallet's", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => CHECKED));
    const user = userEvent.setup();
    render(<ReserveProof />);
    await user.type(screen.getByLabelText(/Address/), "addr");
    await user.type(screen.getByLabelText(/Message/), "hello");
    await user.click(screen.getByRole("button", { name: "Check reserve" }));
    await screen.findByText(/checks out/);
    expect(invoke).toHaveBeenCalledWith("check_reserve_proof", { address: "addr", message: "hello" });
  });

  it.each([
    ["Prove reserve", { ...SAVED, path: null }],
    ["Check reserve", null],
  ])("says nothing when the dialog of %s is closed", async (name, answer) => {
    vi.mocked(invoke).mockImplementation(answering(() => answer));
    const user = userEvent.setup();
    const { container } = render(<ReserveProof />);
    await user.type(screen.getByLabelText(/Address/), "addr");
    await user.click(screen.getByRole("button", { name }));
    expect(screen.getByRole("button", { name })).toBeEnabled();
    expect(container.querySelector(".text-emerald-200, .text-red-300")).toBeNull();
  });

  it("drops a passing check when a field changes", async () => {
    vi.mocked(invoke).mockImplementation(answering(() => CHECKED));
    const user = userEvent.setup();
    render(<ReserveProof />);
    await user.type(screen.getByLabelText(/Address/), "addr");
    await user.click(screen.getByRole("button", { name: "Check reserve" }));
    expect(await screen.findByText(/checks out/)).toHaveClass("text-emerald-200");
    await user.type(screen.getByLabelText(/Address/), "x");
    expect(screen.queryByText(/checks out/)).not.toBeInTheDocument();
  });

  it.each([
    ["still says where a proof was saved", "Prove reserve", SAVED, /saved to \/proofs\/reserve\.txt/, true],
    ["drops a check", "Check reserve", CHECKED, /checks out/, false],
  ])("%s when a field changed meanwhile", async (_what, name, answer, words, shown) => {
    let finish: (value: unknown) => void = () => {};
    vi.mocked(invoke).mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<ReserveProof />);
    await user.type(screen.getByLabelText(/Address/), "addr");
    await user.click(screen.getByRole("button", { name }));
    await user.type(screen.getByLabelText(/Message/), "late");
    await settle(() => finish(answer));
    expect(screen.queryAllByText(words)).toHaveLength(shown ? 1 : 0);
  });
});
