import { useState } from "react";
import {
  BookOpen,
  Pickaxe,
  Coins,
  ShieldCheck,
  HelpCircle,
} from "lucide-react";

import CollapsibleSection from "../components/CollapsibleSection";
import { BIP39_RECOVERY_PHRASE_WORD_COUNT } from "../constants/wallet";
import { COLLECT_ASK } from "../lib/collectWords";
import { coinbaseLockText } from "../lib/format";
import { useChainConstants } from "../hooks/useChainConstants";
import GlossaryList, { type GlossaryEntry } from "../components/help/GlossaryList";
import { MultisigHelpSection } from "../components/multisig";

interface SectionProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  id: string;
  children: React.ReactNode;
  open: string | null;
  onToggle: (id: string) => void;
}

function Section({ icon, title, id, children, open, onToggle }: SectionProps) {
  return (
    <CollapsibleSection
      icon={icon}
      title={title}
      open={open === id}
      onToggle={() => onToggle(id)}
    >
      {children}
    </CollapsibleSection>
  );
}

export default function Help() {
  const constants = useChainConstants();
  const lockWindow = coinbaseLockText(constants);
  const [open, setOpen] = useState<string | null>("getting-started");

  function toggle(id: string) {
    setOpen((prev) => (prev === id ? null : id));
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <HelpCircle className="h-6 w-6 text-gold-400" />
        <h1 className="text-xl font-bold text-white">Help Center</h1>
      </div>

      <Section
        icon={BookOpen}
        title="Getting Started"
        id="getting-started"
        open={open}
        onToggle={toggle}
      >
        <div className="space-y-3">
          <div>
            <h4 className="font-semibold text-white">What is Shekyl?</h4>
            <p>
              Shekyl (SKL) is a privacy-focused cryptocurrency with
              post-quantum security. It uses FCMP++ (Full-Chain Membership
              Proofs) to hide the real input among every output on the chain,
              and hybrid cryptographic signatures to protect against future
              quantum computing threats.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Connecting to the Daemon</h4>
            <p>
              The wallet connects to a <code>shekyld</code> daemon to read
              blockchain data. By default it starts the daemon it carries, on
              this computer, on the network chosen in{" "}
              <strong>Settings &gt; Network</strong>; switching network
              restarts it on that network. You can point the wallet at another
              daemon in <strong>Settings &gt; Daemon Connection</strong>.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Creating a Wallet</h4>
            <p>
              On first launch, click <strong>Create New Wallet</strong> on the
              Welcome screen. Choose a name and password, then carefully save
              your {BIP39_RECOVERY_PHRASE_WORD_COUNT}-word recovery phrase.
              You'll need to confirm 4 random words from your phrase before
              proceeding. This phrase is the only way to recover your funds if
              you lose access. Your wallet is automatically protected by hybrid
              PQC signatures.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">
              Opening a wallet from another folder
            </h4>
            <p>
              When the app opens on the Welcome screen because its folder has
              no wallet, open <strong>Advanced: wallet file location</strong>{" "}
              and choose the folder that holds the wallet. Unlock shows it.
              Nothing is restored.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Importing a Wallet</h4>
            <p>
              Import uses the recovery phrase only. On the Welcome screen,
              click <strong>Import Existing Wallet</strong> and enter the{" "}
              {BIP39_RECOVERY_PHRASE_WORD_COUNT}-word recovery phrase from when
              the wallet was created. The first block to scan is optional:
              leave it at 0 to scan from the beginning.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Sending and Receiving</h4>
            <p>
              To receive SKL, go to the <strong>Receive</strong> page and share
              your address. To send, use the <strong>Send</strong> page with
              the recipient's address and the amount. Transactions use
              full-chain membership proofs (FCMP++) to hide the real input
              among every output on the chain — far stronger than traditional
              ring signatures.
            </p>
          </div>
        </div>
      </Section>

      <Section
        icon={Pickaxe}
        title="Mining Guide"
        id="mining"
        open={open}
        onToggle={toggle}
      >
        <div className="space-y-3">
          <div>
            <h4 className="font-semibold text-white">What is Mining?</h4>
            <p>
              Mining is the process of using your computer's CPU to solve
              cryptographic puzzles that secure the Shekyl network. Miners who
              find valid solutions earn block rewards in SKL. Shekyl uses the{" "}
              <strong>RandomX</strong> proof-of-work algorithm, which is
              optimized for general-purpose CPUs rather than specialized
              hardware.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">How to Mine</h4>
            <p>
              Go to the <strong>Mining</strong> page and click{" "}
              <strong>Use this wallet&apos;s address</strong>. The node
              restarts so its reward is paid to the open wallet. Then choose
              how many CPU threads to use and click <strong>Start Mining</strong>.
              More threads means more hash rate but higher CPU usage.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Block Rewards</h4>
            <p>
              When you mine a block, you receive the block reward plus
              transaction fees. However, mined coins are locked
              {lockWindow === null ? (
                " for a fixed number of blocks "
              ) : (
                <>
                  {" "}
                  for <strong>{lockWindow}</strong>{" "}
                </>
              )}
              before they become spendable. This lock period is a consensus
              rule that prevents double-spending during chain
              reorganizations.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Requirements</h4>
            <p>
              The wallet&apos;s own node mines for it. A node on another
              computer, or this computer&apos;s node run as a service, mines
              for this wallet only once its operator gives the wallet the
              mining grant: the Mining page shows the command they run. Solo
              mining on mainnet with a single CPU is unlikely to find blocks
              frequently, but it contributes to network decentralization and
              security.
            </p>
          </div>
        </div>
      </Section>

      <Section
        icon={Coins}
        title="Staking Guide"
        id="staking"
        open={open}
        onToggle={toggle}
      >
        <div className="space-y-3">
          <div>
            <h4 className="font-semibold text-white">
              What is Staking in Shekyl?
            </h4>
            <p>
              Staking is <strong>archival participation</strong>, not a
              tier-lock yield product. A staker posts collateral, holds
              chain-history shards as useful work, and earns archival rewards.
              You keep custody of principal keys; the protocol&apos;s bond and
              cooldown rules govern when collateral can return.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Status in this wallet</h4>
            <p>
              The old tier-and-claim flow was retired with the protocol
              rewrite. On the Engine backend, the Staking page asks what to
              commit: an amount, disk space, or shards you choose. Read the
              terms, then agree with your password. The wallet fetches the
              shards first and sends the SKL once it has them all; until then
              you can cancel and nothing is sent. Close the wallet
              before that and it asks for your agreement again. You can unstake
              (the wallet releases the bond when its cooldown ends, then brings
              the funds back by itself, and it can do that only while it is
              open). {COLLECT_ASK} The
              Staking page lists the chain's
              frozen shards, the same ones as the Shards page, and shows{" "}
              <strong>network-wide</strong> stats when a daemon is connected.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">What stays outside this wallet</h4>
            <p>
              Running a node for other people — an onion service, and answering
              challenges — is an operator&apos;s job, documented separately.
              This wallet does not run those duties.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Operator caution</h4>
            <p>
              Collateral release uses a multi-epoch cooldown. Do not drop a
              shard expecting to fund another immediately, and do not batch
              multiple activations on one schedule. See shekyl-core&apos;s{" "}
              <span className="font-mono">STAKER_OPERATOR_GUIDE.md</span>.
            </p>
          </div>
        </div>
      </Section>

      <MultisigHelpSection open={open} onToggle={toggle} />

      <Section
        icon={ShieldCheck}
        title="Security and Privacy"
        id="pqc"
        open={open}
        onToggle={toggle}
      >
        <div className="space-y-3">
          <div>
            <h4 className="font-semibold text-white">Three Layers of Protection</h4>
            <p>
              Every Shekyl transaction is protected by three independent
              cryptographic layers:
            </p>
            <ol className="mt-2 list-inside list-decimal space-y-1 text-purple-200">
              <li>
                <strong>Membership proof (FCMP++)</strong> — proves your input
                is one of the entire chain's outputs without revealing which
                one. The anonymity set is the full UTXO set, not a small ring.
              </li>
              <li>
                <strong>Spend authorization (Ed25519 + ML-DSA-65)</strong> —
                hybrid classical and post-quantum signatures ensure only you
                can spend your funds, even against future quantum computers.
              </li>
              <li>
                <strong>Amount privacy (Bulletproofs+)</strong> — transaction
                amounts are hidden behind zero-knowledge range proofs.
              </li>
            </ol>
          </div>
          <div>
            <h4 className="font-semibold text-white">
              FCMP++ — Full-Chain Membership Proofs
            </h4>
            <p>
              Traditional ring signatures hide a transaction's real input among
              a small set of decoys (typically 16). FCMP++ eliminates that
              limitation — it proves membership in a{" "}
              <strong>curve tree</strong> built over every output on the chain.
              The anonymity set grows with every block, and no observer can
              narrow down which output was actually spent.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">Why PQC Matters</h4>
            <p>
              Future quantum computers could break the elliptic-curve
              cryptography (like Ed25519) that most cryptocurrencies rely on.
              A sufficiently powerful quantum computer could derive your
              private key from your public key, potentially stealing funds.
              Shekyl addresses this threat proactively with hybrid signatures.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">
              What "Hybrid" Means
            </h4>
            <p>
              The hybrid approach is a belt-and-suspenders strategy. The
              classical Ed25519 component provides proven, battle-tested
              security. The ML-DSA-65 component provides quantum resistance.
              Neither alone is a single point of failure — an attacker would
              need to break <em>both</em> schemes simultaneously.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-white">
              Coinbase Transactions
            </h4>
            <p>
              Mining (coinbase) transactions do not require PQC signatures —
              they are generated by the consensus protocol itself and don't
              involve spending existing outputs. Only user-initiated spend
              transactions carry hybrid PQC authentication.
            </p>
          </div>
        </div>
      </Section>

      <Section
        icon={HelpCircle}
        title="Glossary"
        id="glossary"
        open={open}
        onToggle={toggle}
      >
        <GlossaryList entries={GLOSSARY} />
      </Section>
    </div>
  );
}

const GLOSSARY: GlossaryEntry[] = [
  {
    term: "Atomic Unit",
    definition:
      "The smallest indivisible unit of SKL. 1 SKL = 1,000,000,000 atomic units (9 decimal places).",
  },
  {
    term: "Block count",
    definition:
      "How many blocks the chain holds: one more than the newest block's number, because numbering starts at 0.",
  },
  {
    term: "Block number",
    definition:
      "A block's own number in the chain, counted from 0, the genesis block. The top of the wallet shows the newest block's number; a synced wallet shows the same number as its node.",
  },
  {
    term: "Difficulty",
    definition:
      "A measure of how hard it is to mine a block. Adjusts automatically to keep blocks at the chain's target spacing.",
  },
  {
    term: "Emission Era",
    definition:
      "Named phases of the coin supply schedule (e.g., Foundation, Growth). Each era has different emission characteristics.",
  },
  {
    term: "Group ID",
    feature: "multisig",
    definition:
      "A cryptographic hash that uniquely identifies a multisig group. Derived from the sorted participant public keys and the M/N threshold. All participants should verify their Group ID matches.",
  },
  {
    term: "Hash Rate",
    definition:
      "The number of cryptographic hashes your CPU computes per second when mining. Measured in H/s, KH/s, MH/s, etc.",
  },
  {
    term: "M-of-N",
    feature: "multisig",
    definition:
      "A multisig threshold where M signatures from N total participants are required to authorize a transaction. For example, 2-of-3 means any two of the three key holders must sign.",
  },
  {
    term: "ML-DSA-65",
    definition:
      "A NIST-standardized post-quantum digital signature algorithm (formerly Dilithium). Used alongside Ed25519 in Shekyl's hybrid scheme.",
  },
  {
    term: "Multisig",
    feature: "multisig",
    definition:
      "A wallet requiring multiple private keys to authorize a transaction. Provides shared custody and eliminates single points of failure.",
  },
  {
    term: "RandomX",
    definition:
      "A proof-of-work algorithm optimized for general-purpose CPUs, making mining accessible without specialized hardware.",
  },
  {
    term: "Release Multiplier",
    definition:
      "A dynamic factor that adjusts block emission based on network activity. Higher activity means slightly more coins released per block.",
  },
  {
    term: "Scheme Downgrade Attack",
    feature: "multisig",
    definition:
      "An attack where an adversary tries to spend a multisig-protected output using a cheaper single-signer scheme. Shekyl prevents this by binding each output to its expected signature scheme on-chain.",
  },
  {
    term: "FCMP++",
    definition:
      "Full-Chain Membership Proofs. A privacy technique that proves a transaction input is one of the entire chain's outputs without revealing which one. Replaces ring signatures, providing a much larger anonymity set.",
  },
  {
    term: "Curve Tree",
    definition:
      "A Merkle-like hash tree built over all outputs on the chain, using alternating Helios and Selene elliptic curve layers. Used by FCMP++ to efficiently prove membership.",
  },
  {
    term: "Ring Signature",
    definition:
      "A legacy privacy technique where a transaction is signed alongside a small set of decoy inputs. Replaced by FCMP++ in Shekyl, which uses the entire output set rather than a small ring.",
  },
  {
    term: "Stake Ratio",
    definition:
      "The percentage of circulating supply that is currently staked. Higher ratios indicate strong network participation.",
  },
  {
    term: "Stealth Address",
    definition:
      "A one-time address generated for each transaction, ensuring that only the sender and receiver know the destination.",
  },
];
