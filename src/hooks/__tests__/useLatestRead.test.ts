import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLatestRead } from "../useLatestRead";

const BEAT_MS = 1_000;

/** A read that answers when the test says so, and remembers whether it counted. */
function reads() {
  const started: { current: () => boolean; answer: () => Promise<void> }[] = [];
  const counted: boolean[] = [];
  const read = vi.fn((current: () => boolean) => {
    const index = started.length;
    return new Promise<void>((done) => {
      started.push({
        current,
        answer: () =>
          act(async () => {
            counted[index] = current();
            done();
            await Promise.resolve();
          }),
      });
    });
  });
  return { read, started, counted };
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useLatestRead", () => {
  /**
   * A read asked for now (an act, a focus, a retry) clears the pending beat,
   * so the beat never numbers it out (Copilot on GUI #131). Red edit: drop
   * the `clearTimeout` in `readNow`: the beat falls due mid-read, starts a
   * read, and the asked-for read's answer does not count.
   */
  it("never lets the beat number out a read asked for now", async () => {
    const { read, started, counted } = reads();
    const { result } = renderHook(() => useLatestRead(read, BEAT_MS));
    await started[0].answer();
    await wait(BEAT_MS / 2);
    act(() => result.current());
    expect(started).toHaveLength(2);
    await wait(BEAT_MS * 2);
    expect(started).toHaveLength(2);
    await started[1].answer();
    expect(counted).toEqual([true, true]);
    await wait(BEAT_MS);
    expect(started).toHaveLength(3);
  });

  /**
   * A read numbered out by a newer one does not count when it answers, and
   * starts no beat of its own: one answering late, while the beat's read is
   * in flight, would set a beat over that read. Red edit: schedule the next
   * beat whether or not the read is the latest.
   */
  it("counts only the latest read, and a stale answer starts no beat", async () => {
    const { read, started, counted } = reads();
    const { result } = renderHook(() => useLatestRead(read, BEAT_MS));
    act(() => result.current());
    await started[1].answer();
    await wait(BEAT_MS);
    expect(started).toHaveLength(3);
    await started[0].answer();
    await wait(BEAT_MS * 3);
    expect(started).toHaveLength(3);
    await started[2].answer();
    expect(counted).toEqual([false, true, true]);
  });

  /** Nothing counts or beats once the owner is gone. */
  it("stops on unmount", async () => {
    const { read, started, counted } = reads();
    const { unmount } = renderHook(() => useLatestRead(read, BEAT_MS));
    unmount();
    await started[0].answer();
    expect(counted).toEqual([false]);
    await wait(BEAT_MS * 3);
    expect(started).toHaveLength(1);
  });
});
