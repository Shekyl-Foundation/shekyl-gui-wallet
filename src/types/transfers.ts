/**
 * The wallet contract's `get_transfers` vocabulary (`wallet_rpc.yaml`,
 * `Transfer`), limited to the fields this GUI projects. Atomic amounts are
 * decimal strings; format with `formatSkl`.
 */

/**
 * The contract's `Transfer.direction`, and `stake-returned`, which it does not have yet: a stake
 * coming back to this wallet, the send the wallet makes on its own from the stake's keys to its
 * own address. As a filter, `incoming` keeps it too.
 */
export type TransferDirection = "incoming" | "outgoing" | "stake-returned";

/** `Transfer.state`. Every arm the projection emits has its own label. */
export type TransferState =
  | "pending"
  | "confirmed"
  | "spent"
  | "unspendable"
  | "failed"
  | "dropped"
  | "abandoned"
  | "unwatched";

/** `Transfer.unspendable_reason`. Present exactly when `state` is `unspendable`. */
export type UnspendableReason =
  | "pqc-leaf-mismatch"
  | "pqc-leaf-entry-absent"
  | "multisig-entry-absent"
  | "multisig-group-size"
  | "multisig-hashes-undecryptable"
  | "multisig-member-decap"
  | "multisig-member-key-hash"
  | "multisig-duplicate-key-hash"
  | "multisig-leaf-mismatch";

/**
 * Which payment request an incoming transfer arrived against.
 * Each arm carries only the fields the contract defines for that kind.
 */
export type ReceiveAttribution =
  | { kind: "unattributed" }
  | { kind: "matched"; request_id: string }
  | { kind: "manual-match"; request_id: string }
  | { kind: "label-unknown"; echoed_label_hash: string }
  | { kind: "disputed"; dispute_reason: "wrong-label" | "wrong-amount" | "other" };

/** `GetTransfersParams.attribution`: a `ReceiveAttribution` kind without its payload. */
export type ReceiveAttributionKind = ReceiveAttribution["kind"];

interface TransferShared {
  /** Unique per wallet: `{tx_hash}:{output_index}` incoming, bare `{tx_hash}` outgoing. */
  id: string;
  /** Not unique across rows: a send and its change output share one hash. */
  tx_hash: string;
  amount: string;
  fee: string;
  /** Inclusion height; absent exactly when the transaction is not on chain. */
  block_height?: number;
}

type IncomingSettlement =
  | { state: "unspendable"; unspendable_reason: UnspendableReason }
  | { state: Exclude<TransferState, "unspendable"> };

/** A receive. Attribution is always present; `unattributed` is a kind, not a missing field. */
export type IncomingTransfer = TransferShared & {
  direction: "incoming";
  attribution: ReceiveAttribution;
} & IncomingSettlement;

/** A send. No attribution: the contract omits the field rather than inventing `unattributed`. */
export type OutgoingTransfer = TransferShared & {
  direction: "outgoing";
  state: Exclude<TransferState, "unspendable">;
};

/**
 * A stake that came back. `amount` is what arrived, after `fee`; its outputs are not listed again
 * as receives. Its states are a send's: it is on its way, landed, or did not reach the chain.
 */
export type StakeReturnedTransfer = TransferShared & {
  direction: "stake-returned";
  state: Exclude<TransferState, "unspendable" | "spent">;
};

/** A row the projection can emit. */
export type Transfer = IncomingTransfer | OutgoingTransfer | StakeReturnedTransfer;

/** `get_transfers` result. */
export interface Transfers {
  transfers: Transfer[];
}
