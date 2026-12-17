import { catchingUp, catchingUpWords } from "./catchingUp";

/**
 * One way to read an error for a person. Tauri rejects commands with the
 * Rust `String` (or a serialized struct), tests throw plain strings, and
 * browser APIs throw `Error`s; `String(err)` renders the second kind as
 * `[object Object]`. This reads each shape for its message. The catch-up
 * gate's refusal reads as the wallet catching up, not as a fault.
 */
export function describeError(err: unknown): string {
  const waiting = catchingUp(err);
  if (waiting) return catchingUpWords(waiting);
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "object" && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
    try {
      return JSON.stringify(err);
    } catch {
      /* fall through */
    }
  }
  return String(err);
}

/**
 * The sentence of a wallet contract refusal (`{ code, message }`), or `null`
 * for anything else. Core writes it for a person, with the remedy, so a page
 * that keeps other failures' text off the screen still shows this one.
 */
export function contractSentence(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return typeof code === "string" && typeof message === "string" && message.trim() !== "" ? message : null;
}
