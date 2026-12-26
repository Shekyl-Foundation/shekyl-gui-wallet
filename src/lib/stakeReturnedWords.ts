import type { StakeReturnedTransfer } from "../types/transfers";

/**
 * How a returned stake reads in the history. The wallet sends a stake back to itself on its own,
 * so its row never reads as money sent and never asks the user to send anything again: a return
 * that did not reach the chain leaves the stake where it was, and the wallet tries again by
 * itself while it is open: the retry runs on chain advances, so a closed wallet does not retry. Nothing here names how the return is made (rule 81).
 */
export const STAKE_RETURNED_TITLE = "Stake returned";

type StakeReturnedState = StakeReturnedTransfer["state"];

/**
 * The sentence under the title. `fee` is already formatted, with its unit. `held`: the node is
 * holding its own transactions until Tor carries them, so a pending return waits there.
 */
export function stakeReturnedDetail(state: StakeReturnedState, fee: string, held: boolean): string {
  if (state === "PENDING" && held) {
    return `Your node is holding this return until Tor carries it. It will not go out over the open network. Network fee: ${fee}.`;
  }
  switch (state) {
    case "CONFIRMED":
      return `Your stake came back to this wallet. Network fee: ${fee}.`;
    case "PENDING":
      return `Your stake is on its way back to this wallet. Network fee: ${fee}.`;
    case "FAILED":
    case "DROPPED":
      return "This return did not reach the chain. Your stake is still yours, and the wallet sends it back again on its own while it is open.";
    case "ABANDONED":
      return "You told the wallet to stop tracking this return. If the network confirms it later, it will show as Confirmed. If it never does, the wallet sends your stake back again on its own while it is open.";
    case "UNWATCHED":
      return "This wallet can no longer see the stake this return moved, so it cannot tell whether the return reached the chain. Once it sees it again, this row shows where the return stands.";
  }
}
