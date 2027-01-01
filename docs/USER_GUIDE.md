# Shekyl Wallet User Guide

Welcome to the Shekyl Wallet! This guide walks you through everything you
need to know to use the wallet, even if you've never touched a cryptocurrency
wallet before. We'll explain the "why" along with the "how," so you can feel
confident about what's happening with your money at every step.

---

## Table of Contents

1. [What Is Shekyl?](#what-is-shekyl)
2. [Before You Start: The Daemon](#before-you-start-the-daemon)
3. [Installing the Wallet](#installing-the-wallet)
4. [Your First Launch](#your-first-launch)
5. [The Dashboard](#the-dashboard)
6. [Creating a Wallet](#creating-a-wallet)
7. [Importing / Restoring a Wallet](#importing--restoring-a-wallet)
8. [Your Recovery Phrase -- Read This Carefully](#your-recovery-phrase--read-this-carefully)
9. [Receiving SKL](#receiving-skl)
10. [Sending SKL](#sending-skl)
11. [Transaction History](#transaction-history)
12. [Mining: Earning SKL with Your Computer](#mining-earning-skl-with-your-computer)
13. [Staking: Archival Participation](#staking-archival-participation)
14. [PQC Multisig: Shared Control of Funds](#pqc-multisig-shared-control-of-funds)
15. [Chain Health: What's Happening on the Network](#chain-health-whats-happening-on-the-network)
16. [Settings and Network Switching](#settings-and-network-switching)
17. [Understanding Post-Quantum Security](#understanding-post-quantum-security)
18. [Staying Safe](#staying-safe)
19. [Troubleshooting](#troubleshooting)
20. [Glossary](#glossary)
21. [Getting More Help](#getting-more-help)

---

## What Is Shekyl?

Shekyl (ticker: **SKL**) is a cryptocurrency -- digital money that exists on a
decentralized network of computers rather than in a bank. What makes Shekyl
special:

- **Privacy by default.** When you send SKL, each transaction proves that the
  spent outputs exist somewhere in the entire UTXO set using an FCMP++
  membership proof. Unlike ring signatures (used by other CryptoNote coins),
  which select a small number of decoys, FCMP++ provides an anonymity set
  equal to every output on the blockchain. This happens automatically -- you
  don't need to do anything special.

- **Post-quantum security.** Most cryptocurrencies use math that future quantum
  computers could eventually break. Shekyl already protects every transaction
  with two layers of cryptography: one classical and one quantum-resistant.
  It's like having two locks on your front door, each requiring a completely
  different kind of key.

- **Fair mining.** Shekyl uses an algorithm called RandomX that's designed to
  run on ordinary CPUs -- the processor already in your laptop or desktop.
  You don't need to buy expensive specialized hardware to participate.

---

## Before You Start: The Daemon

Here's the one thing that catches most newcomers: the Shekyl Wallet doesn't
contain the entire blockchain itself. Instead, it talks to a separate program
called the **daemon** (`shekyld`), which does the heavy lifting of
connecting to the network, downloading blocks, and verifying transactions.

Think of it this way:

- The **daemon** is like the engine of a car. It does all the hard work.
- The **wallet** is the dashboard and steering wheel. It gives you a friendly
  way to control everything.

You need the daemon running before the wallet can do anything useful. If you
haven't set up the daemon yet, visit the
[shekyl-core documentation](https://github.com/Shekyl-Foundation/shekyl-core)
for instructions. The short version:

1. Download `shekyld` for your platform.
2. Run it. It will start downloading the blockchain (this takes a while the
   first time).
3. Leave it running in the background.

The wallet will automatically connect to the daemon on your local machine. You
can check the connection status in the top-right corner of the wallet -- a
green indicator means you're connected.

---

## Installing the Wallet

Detailed installation instructions for every platform (Linux, Windows, macOS)
are in the separate [INSTALLATION.md](INSTALLATION.md) file. The short version:

1. Go to the
   [Releases page](https://github.com/Shekyl-Foundation/shekyl-gui-wallet/releases).
2. Download the file for your operating system.
3. Run the installer (Windows/macOS) or make the AppImage executable (Linux).

That's it -- no terminal commands required to get started.

---

## Your First Launch

When you open the wallet for the first time, it does three things automatically:

1. **Initializes the wallet bridge** -- the wallet sets up its internal
   connection to the cryptographic engine that manages your wallet files and
   talks to the daemon. This all happens inside the wallet itself; no
   separate background process is started. You'll briefly see a loading
   screen with the Shekyl logo.

2. **Scans for existing wallets** -- the wallet ensures the folder of the
   network it is on exists (creating it if needed) and checks for `.keys`
   files. Each network keeps its wallets in its own folder:
   - **Linux, FreeBSD and macOS**: `~/.shekyl/wallets/<network>/`
   - **Windows**: `%LOCALAPPDATA%\Shekyl\wallets\<network>\`

   Choosing another network on the bar at the top lists that network's
   wallets.

   **Advanced: wallet file location**, on the Welcome, Create, Import,
   and Unlock screens, points at a different folder (for example, an
   encrypted volume). The folder is created if it doesn't exist yet.
   The app then reads that one folder for every network, and the bar
   no longer switches folders, until you choose **Reset to default**
   there. To move a wallet you already have, see
   [Moving a wallet](#moving-a-wallet).

3. **Routes you to the right screen**:
   - **No wallet found**: You'll see the **Welcome** screen with two options:
     "Create New Wallet" or "Import Existing Wallet."
   - **One wallet found**: You'll see the **Unlock** screen asking for your
     password.
   - **Multiple wallets found**: You'll see a wallet picker followed by the
     Unlock screen.

The main Dashboard with sidebar, send, receive, staking, and other features
only becomes accessible after a wallet is successfully opened.

**If the wallet bridge fails to initialize**, you'll see an error message
with details. This is rare and usually indicates a corrupted installation --
reinstalling the wallet from the official release page resolves it in
almost all cases.

---

## The Dashboard

The Dashboard is your home screen. Here's what you'll find:

- **Balance Card** -- Shows your balance, what you can spend right now
  (**Available**), what is pending (committed to a send that is still
  confirming), what is staked, and the staking rewards you have received and
  not yet spent. If the wallet cannot read its staking state, those two
  figures say **Unavailable** rather than showing a zero that would be wrong.
  Right after you open a wallet, some of your money may show under Spendable
  as **still syncing**: it is in your balance, but the wallet is still
  catching up on what it needs to spend it, so a send leaves it out until
  then. If the balance itself cannot be read, the card says so and offers
  **Try again**.

- **Quick Actions** -- Four buttons that take you to the most common tasks:
  Send, Receive, Staking, and History.

- **Chain Health** (compact view) -- A snapshot of the network's vital signs:
  how many coins are staked, the emission rate, the burn rate, and more. This
  only appears when you're connected to the daemon.

---

## Creating a Wallet

If this is your first time, you'll see the Welcome screen. Click
**Create New Wallet** to start the setup wizard:

1. **Name and password.** Choose a name (just a label for you -- it doesn't
   appear on the blockchain) and a strong password. Spaces in the name are
   converted to underscores on disk, so "My Wallet" is saved as
   `My_Wallet.keys`. A strength indicator helps you pick something secure.
   This password encrypts your wallet file. If someone steals your
   computer, they can't open the wallet without it.

2. **Recovery phrase.** The wallet generates a **24-word BIP-39 English
   recovery phrase** and displays it in a numbered grid. This is the same on
   every network, testnet included. It is the most important thing you'll
   encounter. Read the next section carefully. You can also copy it to your clipboard, but **write it
   down on paper immediately**.

3. **Confirmation.** To make sure you actually saved the backup, the wallet
   asks you to enter 4 randomly chosen words. This prevents accidentally
   clicking through without saving.

4. **Done.** Your wallet is created and ready to use. You'll see your address
   and a confirmation that it's protected by hybrid PQC signatures. If the
   address cannot be read, the wallet still exists: open it and copy the
   address from Receive. Click "Open Wallet" to enter the main app.

Your wallet is automatically a **v3 wallet** with full post-quantum key
material (Ed25519 + ML-DSA-65). No extra steps are needed for PQC protection.

---

## Importing / Restoring a Wallet

If you already have a wallet -- perhaps from a previous installation, a
backup, or the CLI tools -- you can import it instead of creating a new one.

### Restoring from a recovery phrase

1. On the Welcome screen, click **Import Existing Wallet**.
2. Enter your **24 words** in the text area. The wallet checks the word count
   before restore.
3. Choose a **password** for the wallet file.
4. Set a **restore height** (optional but recommended). This is the block
   height at which your wallet was first created. If you know it, enter it --
   the wallet will skip scanning blocks before that height, which is much
   faster. If you don't know it, leave it blank and the wallet will scan from
   the beginning (this can take a long time).
5. Click **Restore from Recovery Phrase**. The wallet derives your keys and
   scans the chain from your restore height, then opens.

The seed backup is the only restore path. Shekyl's quantum-resistant keys
are all derived from it, so there is no separate spend key or view key to
import, and the phrase takes no extra passphrase. Restore on the network the
wallet was created for: the same 24 words on another network open a
different, empty wallet, not yours.

### Why restore height matters

The wallet needs to scan every block from your creation height to find your
transactions. If you set the restore height too high, the wallet will miss
transactions that happened before that height (your balance will appear
lower than expected). If you set it too low (or leave it blank), the wallet
will scan unnecessary blocks, which just takes longer but won't miss
anything.

If you're unsure, it's always safer to set the height too low rather than
too high. For CLI-equivalent commands, see the
[CLI User Guide](https://github.com/Shekyl-Foundation/shekyl-core/blob/main/docs/USER_GUIDE.md#wallet-basics-shekyl-wallet-cli).

---

## Your Recovery Phrase -- Read This Carefully

When your wallet is created, you'll be shown 24 words. These words *are* your
wallet. Anyone who has these words can access your funds from any computer,
even years from now. This is both powerful and dangerous.

**What you MUST do:**

- Write the words down on paper. Yes, physical paper.
- Store that paper somewhere safe -- a lockbox, a safe, a safety deposit box.
- Consider making a second copy and storing it in a different location.

**What you must NEVER do:**

- Don't take a screenshot.
- Don't save them in a text file, email, or cloud drive.
- Don't share them with anyone. Ever. No legitimate support person will ever
  ask for your seed words.

**Why this matters:** If your computer breaks, gets stolen, or the wallet
software is deleted, your seed words are the *only* way to recover your funds.
No company, no foundation, no developer can recover them for you. This is
both the freedom and the responsibility of owning cryptocurrency.

If you lose your seed words and your wallet file, your SKL is gone permanently.
There is no "forgot password" button.

---

## Receiving SKL

Getting SKL sent to you is the easiest part:

1. Click **Receive** in the sidebar.
2. You'll see your **address** -- a long string starting with `shekyl1:`. This
   is your Bech32m-encoded address (~1,870 characters total). It contains both
   classical and post-quantum key material. The wallet displays the classical
   segment by default; the PQC segment is handled internally. Nobody can steal
   funds by knowing your address alone.
3. Click the **copy button** next to the address to copy it to your clipboard.
4. Share this address with the person or service sending you SKL.

A QR code will also be displayed, which is handy if someone wants to scan it
from their phone.

### Asking for a specific amount: payment requests

Shekyl has one address and no sub-addresses. To ask for a specific amount,
make a **payment request**: below your address, enter the **amount**, a
**label** (it is written on the link, so the payer will see it), and how long
the request stays open, then click **Create payment link**. The wallet stores
the request and shows a `shekyl:` **payment link** as a QR code and text.
Send that link to whoever is paying you. You can show a pending request's
link again from the list on the same page.

The list reads each request as **Awaiting payment**, **Paid**, **Expired**, or
**Cancelled**. A request moves to **Expired** on its own when the time you
chose runs out. A payment made from the link does **not** mark the request
paid yet: the wallet that pastes the link fills in the address and amount,
and that is all.

If someone sends *you* a payment link, paste it into the **Recipient Address**
field on the Send page. The wallet fills in the address and amount and shows
the link's label so you can check both before you review. Review stays
unavailable until that link has been read, so the figures you confirm are the
ones the link filled in.

**Privacy note:** Shekyl uses **stealth addresses**, which means every
transaction to you creates a unique one-time destination on the blockchain.
Even if you give the same address to two different people, an outside observer
can't tell that both payments went to you.

---

## Sending SKL

1. Click **Send** in the sidebar.
2. Paste the **recipient's address** (starts with `shekyl1:`) into the
   "Recipient Address" field.
3. Enter the **amount** in SKL.
4. Click **Send**.

The wallet will automatically:

- Select which of your coins to spend (picking from your unlocked balance).
- Construct an FCMP++ membership proof for each spent output, proving it exists
  somewhere in the full UTXO set without revealing which specific output is
  being spent. The anonymity set is the entire blockchain, not a handful of
  decoys.
- Sign the transaction with both classical *and* quantum-resistant signatures
  (one `pqc_auth` proof per input being spent).
- Broadcast it to the network via the daemon.

**Fees:** A small transaction fee is deducted automatically. The fee goes to
miners who include your transaction in a block.

**Confirmation:** Your transaction is considered confirmed after it's included
in a block. The recipient will see it as "pending" until enough blocks have
been mined on top of it (typically 10 confirmations for full assurance).

---

## Transaction History

Click **Transactions** in the sidebar to see a list of all your past
transactions -- both sent and received. The tabs above the list narrow it
to **Received** or **Sent**, and the state menu to one state (Pending,
Confirmed, Spent, …). **From block** keeps only transactions confirmed at
or after a block height (sends not yet on chain stay listed), and the
**Request** menu narrows receives by how they matched your payment
requests; it applies to receives only, so it goes away on the Sent tab.
Changing a filter loads that view on its own; an empty result means
nothing matched, which is different from a wallet that has no history
yet. A receive that arrived against one of your payment requests names
the request on its row. Paying a payment link from the Send page carries
the request's id inside the payment, encrypted, so the payee's wallet can
match it.

Each entry shows:

- The transaction hash (a unique ID).
- The amount and direction (incoming or outgoing).
- The fee on outgoing sends.
- The block height it was confirmed in (omitted until the send is on chain).
- Whether it is confirmed, still pending, spent (a receive you later spent),
  failed (the network refused it, so it never reached the chain), dropped
  (it never reached the chain and now never will), or unwatched (the wallet
  can no longer see the coins the send spent, so it cannot tell whether the
  send reached the chain). The recipient of a failed or dropped send was not
  paid by it; its row says so, and to send again if you still mean to pay. An
  unwatched send may have paid the recipient: its row says to ask the
  recipient before you pay again.

Outgoing history comes from the wallet's own send journal — records written
when you dispatch a payment — so failed and dropped sends stay visible
instead of disappearing from the list. Change returned to you on a send
appears as a separate incoming row.

### Proving a payment or a reserve

The Proofs page makes two kinds of proof for someone else to check:

- A **payment proof** shows that a transaction paid an address.
- A **reserve proof** shows that your wallet holds funds.

**To make one**, fill in the fields and choose Prove. The wallet asks where to
save the proof, and writes a new file that only your account on your computer
can read. It never replaces a file that is already there, and it never opens
the file. Send that file to the person who asked for it, and to nobody else:
the page says what each kind of proof reveals.

**To check one**, fill in the same address and message the prover used (and the
transaction id, for a payment), choose Check, and pick the file you were sent.
If the wallet says the proof is damaged, a character changed on the way; ask
for the file again, sent as an attachment.

**To prove a payment you sent**, the wallet needs that payment's key. It keeps
those keys in a file of its own beside the wallet file, the `.wallet.txkeys`
file. Restoring from your recovery phrase brings your funds back, but not
those keys: only a copy of that file does. Copy it with your wallet after you
send. If the file is missing, or holds no key for a payment, the Proofs page
says how many sent payments the wallet cannot prove and which copy to put
back. If the file cannot be read, the page says the wallet sends nothing
until it can. When a sent payment cannot be proved as well, the page says
how many.

---

## Mining: Earning SKL with Your Computer

Mining is how new SKL enters circulation, and it's how the network stays
secure. When you mine, your computer works on mathematical puzzles. If it
solves one, you earn the **block reward** -- newly created SKL -- plus any
transaction fees from that block.

### How to start mining

1. Click **Mining** in the sidebar.
2. Enter your **SKL address** (the same one from the Receive page). This is
   where your mining rewards will be sent.
3. Choose how many **CPU threads** to use. The slider goes from 1 to however
   many your computer supports.
   - **More threads = faster mining** but uses more of your CPU. Your computer
     may feel slower while mining.
   - Start with half your available threads and see how it feels. You can
     always adjust later.
4. Optionally check **Background Mining**. This tells the miner to run at low
   priority so your normal computer use isn't affected. Recommended if you want
   to mine while working.
5. Click **Start Mining**.

### What you'll see while mining

- **Status**: "Mining" (green) or "Idle" (gray).
- **Hash Rate**: How many puzzles per second your CPU is attempting. Higher is
  better, but don't worry if the number seems small -- that's normal for CPU
  mining.
- **Algorithm**: RandomX -- Shekyl's mining algorithm, designed for regular
  CPUs.
- **Network Mining** section: Shows the current difficulty (how hard the
  puzzles are), the block reward, and the target block time (120 seconds).

### Will I actually find a block?

Honestly? On mainnet, solo mining with a single CPU is a bit like buying a
lottery ticket -- the network difficulty is shared across all miners, and a
single computer represents a tiny fraction. But every block you *do* find is
100% yours, and your mining contributes to the network's health and
decentralization. On testnet, blocks come much more easily because there are
fewer miners.

### The 60-block lock

When you mine a block, the reward is **locked for 60 blocks** (about 2 hours).
This is a safety rule -- it prevents issues if the network temporarily
reorganizes the chain. After 60 blocks, the reward becomes part of your
spendable balance.

### Background mining

With the "Background Mining" checkbox enabled, the miner runs at the lowest
CPU priority. You probably won't notice it's running. This is a great way to
contribute to the network while going about your day.

### Important requirement

The node mines to the address it was started with (its `mine-address`); the
Mining page shows that address and cannot change it. The node the wallet
starts for you does not let the wallet control mining, and the Mining page
says so. To mine from the wallet, connect it to a node you run yourself,
started with your mining address.

---

## Staking: Archival Participation

Staking in Shekyl is **archival participation**, not a simple lock-and-claim
yield product and not delegated proof-of-stake. A staker posts collateral,
holds frozen segments of chain history (**shards**) as useful work, and earns
archival rewards under protocol rules.

### Status in this wallet build

Staking runs on the Engine wallet backend, from the Staking page:

- **Stake** — say what to commit: an amount of SKL, an amount of disk
  space, or shards you choose from the list. The wallet shows the terms,
  including at least how much leaves your balance (the funding fee is the
  least a send pays, and a privacy amount is taken on top), and you agree
  with your password. The stake is on the shards and the amount those terms
  named. The wallet saves the stake and fetches the shards it must keep.
  When it has them all it sends the SKL, and it posts the bond some time
  after that send confirms, or later when a shard has no price yet. Keep the
  wallet open meanwhile. If you close it before the SKL is sent, it
  shows the terms and asks for your agreement again. If the amount cannot pay
  for a bond and the fees of sending it, posting it, releasing it and
  collecting it, the wallet says how much more is needed. If no shard has
  closed, none is final, or none has a price yet, it says which.
- **Cancel this stake**, under Your stake, ends a stake before its SKL is
  sent. Nothing leaves the wallet. It works while your node is away.
- **Your stake** shows your staked balance — bonded collateral (confirmed
  and pending shown separately), rewards received and still unspent — plus
  each staked output with its slot, amount, and unlock height, and how far
  the persona scan has synced.
- **Unstake** is permanent. A stake whose SKL was sent and whose bond was not
  posted yet is withdrawn and its funds come back; a serving stake stops
  being served, and the wallet releases it by itself when its cooldown ends,
  then brings the funds back. It can do that only while it is open. Neither
  sends a transaction at the moment you click.
- **Collect** asks for the released funds at once, after the release
  confirms. The wallet also does this by itself while it is open.
- **Rewards** stay with the stake while it serves. The wallet brings them
  back with the released funds when the stake ends; there is no way to take
  them out earlier.
- You can read **network-wide** stats (stake ratio, emission share, pool
  balances) when a daemon is connected.

The retired lock-tier / claim-rewards model is gone.

The dashboard **Staked** balance field stays at zero on purpose: personal
archival stake is shown only on the Staking page (**Your stake**), as three
distinct figures (bonded confirmed, bonded pending, rewards unspent). The
dashboard does not invent a single summed "staked" total from those legs —
that is dual-source honesty, not a silent failure to load stakes.

If the Your stake panel says **"Staking state could not be read"**, that is
a read fault (for example a corrupted staking file), not an empty stake —
the wallet never shows "nothing staked" over a failed read. It retries on
the next refresh.

Desktop scope is **principal-side** actions. Full operator duties (onion
service, answering challenges) are for node operators; see shekyl-core
`docs/STAKER_OPERATOR_GUIDE.md`.

### Operator footguns

- Freeing collateral takes a **multi-epoch release cooldown**. Do not drop a
  shard expecting to fund a different shard immediately.
- Do not batch or schedule several stakes on a shared clock — that can
  link funding events together.
- Let the wallet handle timing delays; do not hand-roll bond-post schedules.

### Network stats on the Staking page

When connected, gauges show network stake ratio, staker emission share, total
staked, and reward-pool balance. These are **chain metrics**, not your
personal yield and not an APY guarantee.

---

## PQC Multisig: Shared Control of Funds

Multisig (multi-signature) lets you require **M out of N** people to approve
a transaction before it can be sent. This is useful for treasuries, joint
accounts, staking security, and escrow.

Shekyl's multisig uses the same hybrid post-quantum signatures as regular
transactions (Ed25519 + ML-DSA-65), with a maximum of 7 participants.

### Setting up a multisig group

1. Click **Multisig** in the sidebar.
2. In the **Setup** tab, enter:
   - **N (total participants)**: The total number of people in the group.
   - **M (required signatures)**: How many must approve each transaction.
   - **Participant public keys**: Each participant shares their public key.
     Enter all N public keys.
3. Click **Create Group**.

Common configurations: 2-of-3 for day-to-day treasuries, 3-of-5 for larger
funds, 2-of-3 for escrow (buyer, seller, arbitrator).

### Signing a transaction

All multisig signing happens through file exchange -- the wallet never needs
to communicate directly with other participants.

1. **Coordinator builds the transaction.** One participant (the coordinator)
   creates the transaction and clicks **Export Signing Request**. This
   downloads a JSON file.
2. **Share the file.** The coordinator sends the signing request file to the
   other required signers (via email, encrypted messenger, USB drive, etc.).
3. **Each signer reviews and signs.** Each signer opens the signing request
   in their wallet, reviews the transaction details, and clicks **Sign**.
   This produces a partial signature file that they send back to the
   coordinator.
4. **Coordinator assembles and broadcasts.** Once the coordinator has
   collected M signed responses, they click **Assemble & Broadcast**. The
   wallet combines the partial signatures and submits the transaction to the
   network.

### Size impact

Each additional signer adds approximately 5.3 KB to the transaction. A
2-of-3 multisig transaction is about 12.5 KB, and a 5-of-7 is about 30 KB.

### Multisig for staking

When archival staking ships in the wallet, multisig will be the recommended
way to protect long-lived staker capital (staking and unstaking each become
multi-party decisions). That path is not wired in this build yet.

For the file-based multisig workflow reference, see the
[CLI User Guide](https://github.com/Shekyl-Foundation/shekyl-core/blob/main/docs/USER_GUIDE.md#pqc-multisig).

---

## Chain Health: What's Happening on the Network

Click **Chain Health** in the sidebar for a full dashboard of network
statistics. Think of this as the "vital signs" monitor for the Shekyl network.

Here's what each metric means:

- **Stake Ratio**: The percentage of circulating SKL that's currently staked.
  A healthy network has broad staking participation.

- **Release Tempo**: A dynamic multiplier that adjusts how many new coins are
  created per block. Higher network activity can push this up slightly.

- **Burn Rate**: A small percentage of each transaction fee is permanently
  destroyed ("burned"), reducing the total supply over time.

- **Emission Share**: How much of new coin creation goes to stakers vs. miners.

- **Supply Progress**: How far along we are in Shekyl's total coin emission
  schedule. Unlike fiat currency, the total supply of SKL is mathematically
  limited.

- **Network Stats**: Block height (how many blocks exist), hash rate (total
  mining power), last block reward, transaction pool size, and the daemon
  version.

The Dashboard shows a compact version of this panel. The full Chain Health page
gives you everything.

---

## Settings and Network Switching

The **Settings** page lets you configure your wallet.

### Network selection

Shekyl has three networks:

- **MainNet** -- The real network. Real money. This is what you use normally.
- **TestNet** -- A practice network with fake coins. Use this to learn without
  risking real money. You'll see an amber banner across the top of the wallet
  when you're on testnet. Test coins come from mining: see the **Mining**
  page.
- **StageNet** -- A pre-release testing network used by developers.

Click the network buttons to switch. The wallet will automatically update the
daemon connection URL.

### Daemon connection

If your daemon is running on a different computer or a non-standard port, you
can change the URL here. Click **Save & Reconnect** after making changes.

### Security and Privacy

This section shows the Security Panel -- a detailed overview of Shekyl's
three-layer protection model: membership proof (FCMP++), spend authorization
(Ed25519 + ML-DSA-65), and amount privacy (Bulletproofs+). You'll see live
statistics including the anonymity set size, curve tree depth, and tree root.

### Wallet management

You can change your wallet password or close the wallet from here.

---

## Understanding Post-Quantum Security

You might have noticed a small green shield badge in the wallet header showing
something like "3-layer — 142.8K outputs." Here's what that means, in plain
language.

### The problem

Most cryptocurrencies secure transactions using math based on "elliptic
curves" (Ed25519 is one such system). Today's computers can't break this math
in any reasonable time. But scientists believe that **quantum computers** --
a fundamentally different type of computer being developed in labs around
the world -- could eventually crack it.

Nobody knows exactly when quantum computers will be powerful enough to pose a
real threat. It might be 10 years, it might be 30. But cryptocurrency
addresses are public, and blockchains are permanent. If someone records your
public key today and cracks it in 2045, they could steal your funds.

### Shekyl's solution

Shekyl doesn't wait for the problem. Every time you spend SKL, the transaction
is signed with **two** different signatures:

1. **Ed25519** -- A battle-tested classical signature. Secure against all
   known attacks with today's computers.
2. **ML-DSA-65** -- A post-quantum signature standardized by NIST (the U.S.
   National Institute of Standards and Technology). Designed to resist both
   classical and quantum attacks.

Both signatures must be valid for a transaction to go through. This "hybrid"
approach means:

- If Ed25519 is somehow broken, ML-DSA-65 still protects you.
- If ML-DSA-65 turns out to have a flaw, Ed25519 still protects you.
- An attacker would need to break *both* simultaneously. That's like needing
  to pick two completely different kinds of lock on the same door, at the same
  time.

### What's coming next

Shekyl's core privacy primitive -- FCMP++ full-chain membership proofs -- is
stable from genesis and already provides far stronger anonymity than ring
signatures. Future upgrades may include compact threshold multisig via
lattice-based schemes and potential ML-KEM algorithm upgrades, but the
FCMP++ anonymity foundation does not change.

Per-output PQC keys (via hybrid X25519 + ML-KEM-768 KEM) already protect
transaction outputs against quantum harvesting from day one.

### You don't need to do anything

This all happens automatically. You don't need to enable anything, click
any buttons, or understand the math. The wallet handles it behind the scenes.
The green shield badge is just there to let you know you're protected.

Click the badge to open the Help Center for more details.

---

## Staying Safe

Cryptocurrency gives you full control of your money, which means full
responsibility too. Here are the essentials:

### Protect your recovery phrase

We covered this earlier, but it bears repeating: your 24-word recovery phrase
is the master key to everything. Store it offline, in a safe place, and never
share it. No legitimate person will ever ask for it.

### Use a strong wallet password

Your wallet file is encrypted with your password. Use something long and
unique -- a passphrase of four or five random words works well.

### Keep your software updated

Download wallet updates only from the
[official GitHub releases page](https://github.com/Shekyl-Foundation/shekyl-gui-wallet/releases).
Verify the download hash if you want to be extra cautious (instructions in
[INSTALLATION.md](INSTALLATION.md)).

### Be careful with addresses

Always double-check the recipient address before sending. Cryptocurrency
transactions are irreversible. If you send to the wrong address, there's no
way to get the coins back.

### Use testnet first

If you're new to crypto, spend some time on **TestNet** first. Go to
**Settings**, switch to TestNet, mine a few test coins on the **Mining** page,
and practice sending, receiving, mining, and staking. It all works exactly like
mainnet but with fake coins, so there's zero risk.

### Lock or close your wallet

If you step away from your computer, close the wallet or lock your screen.
An open wallet on an unlocked computer is an open wallet.

### Moving a wallet

A wallet is more than its `<name>.wallet` file. It is exactly the names
in this table. A name that only starts the same way, such as
`<name>.wallet2.wallet`, is another wallet's:

| Name | What it holds |
|---|---|
| `<name>.wallet.keys` | the wallet's keys, sealed by your password |
| `<name>.wallet` | the wallet's records |
| `<name>.wallet.txkeys` | the keys that prove your payments |
| `<name>.wallet.pscan` | a staker's scan progress |
| `<name>.wallet.pending` | a staking step not yet sent |
| `<name>.wallet.outcomes` | how your staking steps ended |
| `<name>.wallet.multisig` | a group wallet's signing records |
| `<name>.wallet.pstore` | what a staker serves to the network |
| `<name>.wallet.curvetree` | the chain data your sends need |
| `<name>.wallet.tor` (a folder) | the wallet's own Tor state |

A wallet has only the ones it uses. To move a wallet to another folder or
name:

1. Close it: choose **Close Wallet** in Settings, or quit the app.
2. Check that no name in the table, with the new `<name>`, is already at
   the new place. If one is, it belongs to another wallet: choose another
   name, and never move onto it.
3. Rename or move **every** name in the table that is there, giving each
   the same new `<name>`.
4. Open the app again. Leave the bar at the top on the network this
   wallet uses. On another network the wallet refuses to open.

   If the files are still in the folder the app was using, Unlock
   lists the wallet under its name. Do not choose a folder.

   If the files are in another folder, open **Advanced: wallet file
   location** and choose that folder. An empty old folder opens the
   Welcome screen; a folder that still holds another wallet opens
   Unlock. Either screen has the disclosure. Unlock then shows the
   moved wallet. The app keeps the chosen folder for every network
   until you choose **Reset to default** in that same disclosure.

If this wallet stakes, it answers for its shards only while it is open.
Keep the move short, and open it again as soon as its files are in place.

Never copy a wallet to move it: two copies are two wallets that each keep
records the other never sees. If you leave `<name>.wallet.txkeys` behind,
the wallet opens but cannot prove the payments it sent until the file is
back beside it.

---

## Troubleshooting

### Daemon won't connect

- With no node named in **Settings**, the wallet reads this computer's
  node: the one it starts, or this computer's service node if one runs on
  the network. Nothing needs typing for either.
- **The wallet and the daemon must be the same network.** A mainnet
  wallet pointed at a testnet daemon (or the other way around) is
  refused, with a message that names both sides. Point **Settings** at a
  daemon on the same network as the wallet, or switch the wallet's
  network to match.
- **To use a node on another computer**, its operator gives you two
  things, and you give them one:
  1. The node's bundle. They export it on the node's computer with
     `shekyl-cli rpc bundle show`; for a wallet that is not on mainnet,
     `--network` names its network first (`shekyl-cli --network testnet
     rpc bundle show`). You import the file in **Settings**
     with "Import the node's bundle…". It proves the node you reach is
     that node. To replace it, import again; while a wallet is open on
     that node, close the wallet first.
  2. Its address and port. For an onion address, also enter the SOCKS
     proxy your Tor listens on (for example `127.0.0.1:9050`).
  3. In return, the command shown under "This wallet's key". The
     operator runs it on the node's computer to let this wallet in. Then
     press "Connect again".

  Until the operator has run that command, the wallet says so and shows
  the command again; it does not keep asking the node.
- **Mining on a node on another computer** needs the operator to give
  this wallet the mining grant too. The Mining page names it and shows
  the exact command; press "Connect again" once it has run.
- **This computer's service node** lets the wallet in the same way: its
  operator runs the command shown under "This wallet's key".

### The header says "Clock behind"

A node refuses blocks dated too far ahead of its own clock. When that clock
is behind, every new block looks like one of those, and the chain in your
wallet stands still. A line under the header says about how far behind the
clock appears to be, and which computer it is on. Correct the date and time
there. The line goes away by itself, usually within a minute.

### Wallet bridge fails to initialize

The wallet's internal bridge sets up the wallet engine when the app starts.
If this fails:

- This is rare and usually indicates a corrupted installation -- reinstalling
  the wallet from the official release page resolves it in almost all cases.
- On Linux, check file permissions on the wallet data directory.
- Look at the wallet log file for specific error messages.

### Balance shows 0 after restoring

- If you restored from a seed and set the restore height too high, the wallet
  missed transactions that happened before that height. Close the wallet,
  re-import with a lower restore height (or no height at all).
- Make sure the daemon is fully synchronised before checking your balance.
  Look for the green "Connected" indicator in the top-right corner.

### Transaction stuck as pending

- The daemon might not be fully synced. Wait for synchronisation to complete.
- Check your network connection.
- If the transaction has been pending for a very long time, it may end
  without reaching the chain. Its row then reads Dropped: the recipient was
  not paid by it, and you can send again if you still mean to pay.

### General advice

- **Check logs:** The wallet writes logs alongside your wallet file. Look for
  error messages or warnings.
- **Restart the wallet:** Closing and reopening often resolves transient
  issues.
- **Update software:** Make sure you're running the latest version from the
  [releases page](https://github.com/Shekyl-Foundation/shekyl-gui-wallet/releases).

For more detailed CLI-level troubleshooting (rescan, pop_blocks, log levels),
see the
[CLI User Guide](https://github.com/Shekyl-Foundation/shekyl-core/blob/main/docs/USER_GUIDE.md#troubleshooting).

---

## Glossary

| Term | Meaning |
|------|---------|
| **Address** | Your Bech32m-encoded public identifier for receiving SKL. Starts with `shekyl1:` and contains both classical (~103 char) and PQC (~1,750 char) key segments. The wallet shows a compact form by default. Safe to share -- nobody can steal funds by knowing your address. |
| **Atomic Unit** | The smallest unit of SKL. 1 SKL = 1,000,000,000 atomic units. The wallet handles conversion for you. |
| **Block** | A bundle of transactions added to the blockchain roughly every 2 minutes. |
| **Block Height** | The sequential number of a block, starting from 0. Higher number = more recent. |
| **Block Reward** | New SKL created and given to the miner who finds a valid block. |
| **Burn Rate** | The percentage of transaction fees permanently destroyed, reducing supply. |
| **Daemon** | The background program (`shekyld`) that connects to the Shekyl network. Your wallet talks to the daemon. |
| **Difficulty** | A measure of how hard mining puzzles are. Adjusts automatically to keep blocks arriving every ~2 minutes. |
| **Emission** | The schedule by which new SKL is created and distributed. The total supply is capped. |
| **Emission Era** | Named phases in the emission schedule (e.g., Foundation, Growth), each with different characteristics. |
| **Hash Rate** | The speed at which your CPU attempts mining puzzles. Measured in hashes per second (H/s). |
| **Hybrid Signature** | Two signatures on every transaction: one classical (Ed25519) and one quantum-resistant (ML-DSA-65). |
| **Recovery Phrase** | The 24 BIP-39 English words that can fully restore your wallet. Treat these like a master password you can never change. |
| **ML-DSA-65** | A quantum-resistant signature algorithm standardized by NIST. Part of Shekyl's hybrid protection. |
| **Privacy** | Shekyl hides who sends to whom using FCMP++ full-chain membership proofs, stealth addresses, and per-output PQC keys (hybrid X25519 + ML-KEM-768). This is automatic. |
| **RandomX** | Shekyl's mining algorithm. Runs efficiently on regular CPUs. |
| **Release Multiplier** | A dynamic factor that adjusts block emission based on network activity. |
| **FCMP++ Membership Proof** | A zero-knowledge proof that the spent output exists in the full UTXO set, without revealing which specific output is being spent. Provides much stronger privacy than the ring signatures used by other CryptoNote coins -- the anonymity set is every output on the blockchain. |
| **Stake Ratio** | The percentage of circulating supply currently locked in staking. |
| **Staking** | Archival participation: post collateral, hold chain-history shards as useful work, earn archival rewards. Personal actions not yet available in this wallet build. |
| **Stealth Address** | A one-time address generated for each transaction so only the sender and receiver know the destination. |
| **Transaction Fee** | A small amount of SKL paid to miners for including your transaction in a block. |

---

## Getting More Help

- **In-wallet Help Center**: Click **Help** in the sidebar for quick-reference
  guides on mining, staking, and post-quantum cryptography.

- **Installation issues**: See [INSTALLATION.md](INSTALLATION.md) for
  platform-specific troubleshooting.

- **Source code and development**: Visit the
  [GitHub repository](https://github.com/Shekyl-Foundation/shekyl-gui-wallet).

- **Daemon setup**: See the
  [shekyl-core documentation](https://github.com/Shekyl-Foundation/shekyl-core).

---

*This guide is for Shekyl Wallet 3.1.x-alpha. Wallet creation, opening,
import, sending, receiving, and staking run on the in-process Engine
backend -- no separate wallet-rpc process is required.
Mining and chain health features work when connected to a running `shekyld`
daemon.*
