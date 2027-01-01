- **A staking action past its end date shows as being checked** (the GUI
  half of shekyl-core #2135). When a stake, reward claim, return of
  staking funds or stake release is past the last block it could go
  through by, but the staking scan has not reached that block, the
  Staking page says "checking whether it went through", with the wallet's
  sentence and the block that decides it. An action the scan has passed
  without finding it now says "did not go through", with the wallet's
  sentence for what happens next, and no longer says it is still to be
  decided.
