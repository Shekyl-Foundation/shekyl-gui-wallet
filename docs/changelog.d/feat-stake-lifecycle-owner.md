- **A staking action past its end date shows as being checked** (the GUI
  half of shekyl-core #2135). When the wallet is past the last block that
  could include a stake, reward claim, return of staking funds or stake
  release, but the staking scan has not reached it, the Staking page says
  "checking whether it was included", with the wallet's sentence and the
  block that decides it. An action the scan has passed without finding it
  now says "was not included", and no longer says it is still to be
  decided.
