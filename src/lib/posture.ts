import type { TorRead } from "../types/tor";

/** Whether the header shows the node's Tor text: whenever a send would not leave hidden. */
export function postureShown(read: TorRead | null): read is TorRead {
  return read !== null && read.sends !== "hidden";
}
