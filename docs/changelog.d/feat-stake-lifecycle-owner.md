- **A staking action past its end date shows as being checked** (the GUI
  half of shekyl-core #2135). When a stake, reward claim, return of
  staking funds or stake release is past the last block it could go
  through by, but the staking scan has not reached that block, the
  Staking page says "checking whether it went through", with the wallet's
  sentence and the block that decides it. An action the scan has passed
  without finding it now says "did not go through", with the wallet's
  sentence for what happens next, and no longer says it is still to be
  decided.
- **Staking records that did not load are said as such.** When the
  wallet's open could not read its staking records, or found them
  disagreeing, the Staking page shows the wallet's sentence for it, and no
  longer says it is retrying on the next refresh or offers a cancel the
  wallet would refuse. No file path reaches the page. Every staking
  action is refused with the same sentence; the rest of the wallet works.
