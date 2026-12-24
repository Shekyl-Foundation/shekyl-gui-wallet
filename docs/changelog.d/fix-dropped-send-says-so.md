- **A send that never reached the chain says that it is over and unpaid.**
  A dropped send read "Your funds are spendable again", which was false when
  it ended because another send spent one of its coins. A failed or dropped
  send now says, under its row as well as on hover, that it never reached the
  chain, that the recipient was not paid by it, and to send again if you
  still mean to pay: the words shekyl-cli uses. A send whose coins the wallet
  can no longer see (after a rescan from above them, or a reorg) used to read
  Dropped, though it may have paid the recipient. It now reads Unwatched, and
  says to ask the recipient before you pay again. A send you had given up
  reads Unwatched too while those coins stay out of view, and Abandoned again
  once a later scan holds them. Paired with shekyl-core #2002.
