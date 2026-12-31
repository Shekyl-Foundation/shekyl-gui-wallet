import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import TxKeysNotice from "../TxKeysNotice";
import { answering, rejected, settle } from "../../../test/tauri";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("TxKeysNotice", () => {
  it("shows the wallet's sentence when a sent payment cannot be proved", async () => {
    vi.mocked(invoke).mockImplementation(
      answering(() => ({
        state: "missing",
        unprovable_count: 2,
        words: "This wallet cannot prove the 2 payments it sent.",
      })),
    );
    render(<TxKeysNotice />);
    expect(
      await screen.findByText("This wallet cannot prove the 2 payments it sent."),
    ).toHaveAttribute("role", "status");
    expect(invoke).toHaveBeenCalledWith("get_tx_keys_status");
  });

  it.each([
    ["the file holds every key", () => ({ state: "present", unprovable_count: 0, words: null })],
    ["the wallet cannot say", () => null],
    ["the read is refused", () => rejected({ code: -29001, message: "no wallet" })],
  ])("says nothing when %s", async (_case, answer) => {
    vi.mocked(invoke).mockImplementation(answering(answer));
    const { container } = render(<TxKeysNotice />);
    await settle();
    expect(container).toBeEmptyDOMElement();
  });
});
