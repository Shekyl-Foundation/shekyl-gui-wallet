import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

/** The wallet's transaction-key file, as `get_tx_keys_status` reports it. */
export interface TxKeysStatus {
  state: "present" | "missing" | "damaged";
  unprovable_count: number;
  /** The wallet's sentence; null when every sent payment can be proved. */
  words: string | null;
}

/**
 * Which sent payments this wallet cannot prove, and why (IG-Q143: a
 * wallet-status fact shown on the proofs screen, with no alarm). Shows
 * nothing when the file holds every key, and nothing when the wallet
 * cannot say: an unread status is not a sentence.
 */
export default function TxKeysNotice() {
  const [words, setWords] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    invoke<TxKeysStatus | null>("get_tx_keys_status").then(
      (status) => {
        if (current) setWords(status?.words ?? null);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);

  if (words === null) return null;
  return (
    <p role="status" className="text-xs text-amber-200">
      {words}
    </p>
  );
}
