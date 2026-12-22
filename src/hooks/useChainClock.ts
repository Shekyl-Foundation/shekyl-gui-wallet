import { useDaemon } from "../context/useDaemon";
import { useChainConstants } from "./useChainConstants";
import type { ChainClock } from "../lib/stakeRefusal";

/** The chain's height and pace, for words that turn a block into a wait. */
export function useChainClock(): ChainClock {
  const { health, status } = useDaemon();
  const constants = useChainConstants();
  const synced = status?.synced === true && health?.synchronized === true;
  return {
    height: synced ? health.height : null,
    blockSpacing: constants?.block_spacing ?? null,
  };
}
