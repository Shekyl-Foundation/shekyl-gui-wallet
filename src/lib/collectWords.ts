/**
 * What the Staking card and Help say Collect does. The wallet also
 * collects by itself while it is open; Collect asks for the same funds
 * at once, after the release confirms.
 */
export const COLLECT_ASK =
  "Collect asks for the released funds at once, after the release confirms. The wallet also does this by itself while it is open.";

/**
 * Funds one pass did not take. A sentence of its own, under the pass:
 * a pass the node has not checked yet still says not to send that
 * transaction again. `another_pool_remains` is the contract's flag for
 * this fact.
 */
export const COLLECT_FUNDS_REMAIN =
  "Some released funds are not collected yet. The wallet collects them by itself while it is open, or you can collect again once this pass confirms.";
