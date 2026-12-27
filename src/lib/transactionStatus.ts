import type { TransferState, UnspendableReason } from "../types/transfers";

/**
 * How each contract `Transfer.state` reads on the Transactions page (rule 82: no arm collapsed).
 * `failed`, `dropped` and `unwatched` are the CLI's words (shekyl-core #2002): a send that ended unpaid
 * says so, and never claims what its coins are now. A dropped send may have ended because another
 * send spent one of its coins. An unwatched send is not known to have ended: the wallet can no
 * longer see the coins it spent, so its words never say the recipient was not paid or to send
 * again, which could make a user pay twice.
 */
const STATE_META: Record<TransferState, { label: string; className: string; title?: string }> = {
  "confirmed": { label: "Confirmed", className: "text-purple-400" },
  "pending": { label: "Pending", className: "text-amber-400" },
  "failed": {
    label: "Failed",
    className: "text-red-400",
    title:
      "The network refused this send, so it never reached the chain. The recipient was not paid by it, and none of your balance is held for it. Send it again if you still mean to pay.",
  },
  "dropped": {
    label: "Dropped",
    className: "text-orange-400",
    title:
      "This send never reached the chain and now never will. The recipient was not paid by it, and none of your balance is held for it any more. Send it again if you still mean to pay.",
  },
  "abandoned": {
    label: "Abandoned",
    className: "text-orange-300",
    title:
      "You told the wallet to stop tracking this send. If the network confirms it later, it will show as Confirmed.",
  },
  "unwatched": {
    label: "Unwatched",
    className: "text-yellow-300",
    title:
      "This wallet can no longer see the coins this send spent, so it cannot tell whether the send reached the chain. It may have paid the recipient. Ask the recipient before you pay again. None of your balance is held for it.",
  },
  "spent": { label: "Spent", className: "text-purple-500" },
  "unspendable": {
    label: "Unspendable",
    className: "text-purple-500",
    title: "Received on chain, but this wallet can never spend it. It is counted in no balance.",
  },
};

/** Which check on a received-but-unspendable output failed, in ordinary language. */
const UNSPENDABLE_TITLE: Record<UnspendableReason, string> = {
  "pqc-leaf-mismatch":
    "Received on chain, but it was not created for this wallet, so it can never be spent. It is counted in no balance.",
  "pqc-leaf-entry-absent":
    "Received on chain, but the transaction is missing what a spend needs, so this wallet can never spend it. It is counted in no balance.",
  "multisig-entry-absent":
    "Received on chain, but the transaction has no record this group can spend, so this wallet can never spend it. It is counted in no balance.",
  "multisig-group-size":
    "Received on chain, but it was built for a different group, so this wallet can never spend it. It is counted in no balance.",
  "multisig-hashes-undecryptable":
    "Received on chain, but this wallet cannot open the group's record, so it can never spend it. It is counted in no balance.",
  "multisig-member-decap":
    "Received on chain, but this wallet cannot open its part of the payment, so it can never spend it. It is counted in no balance.",
  "multisig-member-key-hash":
    "Received on chain, but the payment names a different key for this wallet, so it can never spend it. It is counted in no balance.",
  "multisig-duplicate-key-hash":
    "Received on chain, but the payment repeats a member of this group, so this wallet can never spend it. It is counted in no balance.",
  "multisig-leaf-mismatch":
    "Received on chain, but the record does not match this group, so this wallet can never spend it. It is counted in no balance.",
};

export function statusLabel(state: TransferState): string {
  return STATE_META[state].label;
}

/** The list's word for a state this page knows. Anything else stays as given. */
export function readStatus(state: string): string {
  if (Object.hasOwn(STATE_META, state)) return statusLabel(state as TransferState);
  return state;
}

export function statusClass(state: TransferState): string {
  return STATE_META[state].className;
}

/** `reason` selects the unspendable sentence. Other states ignore it. */
export function statusTitle(state: TransferState, reason?: UnspendableReason): string | undefined {
  if (state === "unspendable" && reason !== undefined) {
    return UNSPENDABLE_TITLE[reason];
  }
  return STATE_META[state].title;
}

/** The states whose sentence the user has to act on: a send that ended unpaid, or one the wallet cannot judge. */
const NOTICE_STATES: ReadonlySet<TransferState> = new Set(["failed", "dropped", "unwatched"]);

/**
 * The sentence a row shows under itself, for a send the user has to act on: one that ended
 * without reaching the chain, or one the wallet can no longer see. It is not left to a hover.
 * `undefined` for every other state.
 */
export function rowNotice(state: TransferState): string | undefined {
  return NOTICE_STATES.has(state) ? STATE_META[state].title : undefined;
}
