/**
 * The wallet answers from chain state only at the node's tip (shekyl-core's
 * catch-up gate). While it is further behind, or while its node is still
 * synchronizing, a read or an action that needs the chain is refused with
 * the contract's `WALLET_BEHIND` or `DAEMON_SYNCING`. Neither is a fault:
 * the wallet is catching up on its own and the answer comes once it has
 * (rule 82). A page shows these words in place of the figure or the
 * result, without a "try again", and keeps reading on its beat. A wallet
 * whose scans are failing is refused with that failure's own code instead,
 * and a page shows it as any other fault.
 */
export type CatchingUp =
  | { kind: "behind"; blocksBehind: number }
  | { kind: "node-syncing" };

/** The contract code for a node that is still synchronizing. */
export const DAEMON_SYNCING = "DAEMON_SYNCING";

/** The contract code for a wallet that is still catching the node's tip. */
export const WALLET_BEHIND = "WALLET_BEHIND";

/** The gate's refusal in `err`, or `null` for any other failure. */
export function catchingUp(err: unknown): CatchingUp | null {
  if (typeof err !== "object" || err === null) return null;
  const { code, data } = err as { code?: unknown; data?: unknown };
  if (code === DAEMON_SYNCING) return { kind: "node-syncing" };
  if (code !== WALLET_BEHIND) return null;
  const blocksBehind = (data as { blocks_behind?: unknown } | undefined)?.blocks_behind;
  return typeof blocksBehind === "number" && Number.isSafeInteger(blocksBehind) && blocksBehind > 0
    ? { kind: "behind", blocksBehind }
    : null;
}

/** What the page says while the wallet catches up. */
export function catchingUpWords(state: CatchingUp): string {
  if (state.kind === "node-syncing") {
    return "Your node is still syncing with the network. The wallet answers once it has caught up.";
  }
  const blocks = state.blocksBehind === 1 ? "1 block" : `${state.blocksBehind.toLocaleString("en-US")} blocks`;
  return `The wallet is catching up with the network: ${blocks} to go. This answers once it has.`;
}
