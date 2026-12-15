import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import PaymentRequestList from "../PaymentRequestList";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PaymentRequestList", () => {
  /**
   * A read slower than the beat is still shown, and no read is asked for
   * while one is in flight (Copilot on GUI #130). Red edit: read on a fixed
   * `setInterval` with the numbering kept: each slow answer is numbered out
   * by the read begun behind it, and the list never leaves "Loading".
   */
  it("shows a read slower than its beat, and never reads over one in flight", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockImplementation((cmd: string) =>
      cmd === "list_payment_requests"
        ? new Promise((done) => setTimeout(() => done({ payment_requests: [] }), 20_000))
        : Promise.resolve(null),
    );
    render(<PaymentRequestList version={0} onShowLink={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    expect(
      vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "list_payment_requests"),
    ).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByText("No payment requests yet.")).toBeInTheDocument();
  });
});
