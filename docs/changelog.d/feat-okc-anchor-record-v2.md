- **A refused address says what to do about it.** Paired with shekyl-core
  #2118. Core now gives every address it refuses one of eight classes, and
  the wallet shows one sentence for each, on Send, on the payment and
  reserve proof pages, and when checking a signed message: an address from
  an earlier version of Shekyl, an address for another network (naming the
  network the wallet is on), one with a mistake in it or cut short, one
  whose parts do not belong together and may have been changed (not to be
  paid), the short form that names a wallet but cannot be paid, one from a
  newer version, one written in capitals, and text that is not a Shekyl
  address. The address is checked against the wallet's own network before
  anything is built, and the short form is refused on Send instead of
  failing later. Each refusal carries the wallet contract's code for its
  class. Full addresses now carry the account's claim anchor and are 2,195
  characters on testnet, so their QR code is one size larger (version 35)
  at the same two pixels a module.
