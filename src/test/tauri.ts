import { act } from "@testing-library/react";

/**
 * What a Tauri command's failure is, as the front end receives it. `invoke`
 * rejects with the command's own error value, unchanged: a string, or a
 * structured object such as `{ code, message }`. Never an `Error`. The app's
 * handling (`describeError`, `frameFromRefusal`, `asOpenRefusal`) reads
 * exactly these shapes, so a test fails a command with one of them.
 */
export type CommandRejection = string | object;

/** A command that fails with `value`, as `invoke` delivers it. */
export function rejected(value: CommandRejection): Promise<never> {
  return Promise.reject(value);
}

/**
 * An `invoke` mock that answers each call from `answer`, called at once.
 * `answer` returns the command's value, or `rejected(...)` for a failure.
 * A throw from `answer` becomes a rejection, as it does in an async
 * function, so `invoke` never throws where the app awaits it.
 */
export function answering<A extends unknown[]>(
  answer: (...args: A) => unknown,
): (...args: A) => Promise<unknown> {
  return (...args) => new Promise((resolve) => resolve(answer(...args)));
}

/** Runs `step` inside `act`, then lets what it resolved settle. */
export async function settle(step: () => void = () => {}): Promise<void> {
  await act(async () => {
    step();
    await Promise.resolve();
  });
}
