- **A stake that comes back reads as "Stake returned" in the history.**
  The wallet returns a stake to itself on its own, as a send from the
  stake's keys to its own address. That row showed as money sent, with a
  fee, and the stake's own outputs showed again as receives. It is now one
  row, "Stake returned", showing what arrived and the network fee. The
  Received filter keeps it, and the Sent filter does not. A return that
  did not reach the chain says the stake is still the user's and that the
  wallet sends it back again on its own while it is open; it never asks
  the user to send anything again. Builds on shekyl-core #2060.
