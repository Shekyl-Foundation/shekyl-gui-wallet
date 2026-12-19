import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatSkl, parseSkl, SKL_DECIMALS } from "../../lib/format";
import { ProofNoticeLine, type ProofNotice } from "./notice";
import { useProofRun } from "./useProofRun";
import { useDaemon } from "../../context/useDaemon";
import { addressPlaceholder } from "../../lib/addressDisplay";

interface ReserveCheck {
  valid: boolean;
  total?: string;
  spent?: string;
  output_count?: number;
}

function checkedReserve(result: ReserveCheck): ProofNotice {
  if (!result.valid) {
    return { kind: "fault", text: "This reserve proof does not check out." };
  }
  if (result.total === undefined || result.spent === undefined) {
    return { kind: "ready", text: "This reserve proof checks out." };
  }
  const outputs =
    result.output_count === undefined
      ? ""
      : result.output_count === 1
        ? " across 1 output"
        : ` across ${result.output_count} outputs`;
  return {
    kind: "ready",
    text:
      `This reserve proof checks out. It covers ${formatSkl(result.total, SKL_DECIMALS)} SKL, ` +
      `of which ${formatSkl(result.spent, SKL_DECIMALS)} SKL is already spent${outputs}.`,
  };
}

/** Prove or check one reserve. Its fields are not the payment panel's. */
export default function ReserveProof() {
  const addressPrefix = useDaemon().status?.address_prefix;
  const [amount, setAmount] = useState("");
  const [address, setAddress] = useState("");
  const [message, setMessage] = useState("");
  const [proof, setProof] = useState("");
  const { notice, busy, edit, run } = useProofRun(setProof);

  return (
    <div className="card space-y-2">
      <p className="text-xs font-semibold text-purple-200">Reserve</p>
      <p className="text-xs text-purple-300">
        A reserve proof shows that an address holds funds. It reveals amounts,
        and lets the holder see when those outputs are spent. Share it only
        with the person who must see it.
      </p>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-purple-200" htmlFor="reserve-amount">
          Amount (SKL) <span className="text-purple-400">(empty proves the whole balance)</span>
        </label>
        <input
          id="reserve-amount"
          className="input"
          inputMode="decimal"
          placeholder="0.0000"
          value={amount}
          onChange={edit(setAmount)}
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-purple-200" htmlFor="reserve-message">
          Message <span className="text-purple-400">(optional)</span>
        </label>
        <input
          id="reserve-message"
          className="input"
          value={message}
          onChange={edit(setMessage)}
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-purple-200" htmlFor="reserve-address">
          Address <span className="text-purple-400">(for checking)</span>
        </label>
        <input
          id="reserve-address"
          className="input"
          placeholder={addressPlaceholder(addressPrefix)}
          value={address}
          onChange={edit(setAddress)}
        />
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const atomic = amount.trim().length === 0 ? undefined : parseSkl(amount).toString();
              const result = await invoke<{ proof: string; total: string; output_count: number }>(
                "get_reserve_proof",
                { amount: atomic, message },
              );
              const outputs = result.output_count === 1 ? "1 output" : `${result.output_count} outputs`;
              return {
                proof: result.proof,
                notice: {
                  kind: "ready",
                  text: `Reserve proof created for ${formatSkl(result.total, SKL_DECIMALS)} SKL across ${outputs}.`,
                },
              };
            })
          }
        >
          Prove reserve
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || address.length === 0 || proof.length === 0}
          onClick={() =>
            void run(async () => {
              const result = await invoke<ReserveCheck>("check_reserve_proof", {
                address,
                proof,
                message,
              });
              return { notice: checkedReserve(result) };
            })
          }
        >
          Check reserve
        </button>
      </div>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-purple-200" htmlFor="reserve-proof">
          Reserve proof
        </label>
        <textarea
          id="reserve-proof"
          className="input min-h-28 font-mono text-xs"
          value={proof}
          onChange={edit(setProof)}
        />
      </div>
      <ProofNoticeLine notice={notice} />
    </div>
  );
}
