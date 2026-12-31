- **The Proofs page says which sent payments the wallet cannot prove**
  (the GUI half of shekyl-core #2157). The wallet keeps each sent
  payment's key in its own `.wallet.txkeys` file. When that file is
  missing or holds no key for a payment, the page says how many sent
  payments cannot be proved and which copy of the file to put back. When
  the file cannot be read, the page says the wallet sends nothing until it
  can. A refused payment proof, and a wallet name whose
  transaction-key file belongs to another wallet, are said in the
  wallet's own words. The user guide says to copy the file after
  sending.
