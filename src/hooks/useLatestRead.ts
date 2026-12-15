import { useCallback, useEffect, useRef } from "react";

/**
 * A read on a beat, where the latest read is the only one that counts.
 *
 * `read(current)` reads once and shows its answer only while `current()`
 * holds. The hook reads at once, then reads again `beatMs` after each answer.
 * The returned `readNow` reads at once too: on focus, on a retry, after an
 * action. Every read, the beat's or `readNow`'s:
 *
 * - numbers out the read before it, so an older answer never lands after a
 *   newer one and paints over it;
 * - clears the pending beat, so the beat never numbers out the read just
 *   asked for;
 * - asks for the next read only once it has answered and is still the latest,
 *   so a read slower than the beat is still shown (on a fixed interval each
 *   slow answer would be numbered out by the read begun behind it, for ever).
 *
 * When `read` changes (its query changed) or the component unmounts, the
 * read in flight stops counting and the beat stops. A new `read` reads at
 * once. `readNow` keeps one identity for the component's life and always
 * reads with the current `read`.
 */
export function useLatestRead(
  read: (current: () => boolean) => Promise<void>,
  beatMs: number,
): () => void {
  const readNowRef = useRef<() => void>(() => {});

  useEffect(() => {
    let closed = false;
    let latest = 0;
    let beat: ReturnType<typeof setTimeout> | undefined;
    const readNow = () => {
      if (closed) return;
      const mine = ++latest;
      clearTimeout(beat);
      const current = () => !closed && mine === latest;
      const next = () => {
        if (current()) beat = setTimeout(readNow, beatMs);
      };
      read(current).then(next, next);
    };
    readNowRef.current = readNow;
    readNow();
    return () => {
      closed = true;
      clearTimeout(beat);
    };
  }, [read, beatMs]);

  // One identity for the component's life; it reads with the current `read`.
  return useCallback(() => readNowRef.current(), []);
}
