import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import StakeTerms from "./StakeTerms";
import {
  beginQuote,
  beginStake,
  choiceMoved,
  COMPOSE,
  edited,
  quoteAnswered,
  quoteRefused,
  stakeSettled,
  type StakePhase,
  type StakeSettlement,
} from "./stakePhase";
import { useDaemon } from "../../context/useDaemon";
import { useShardPicker } from "../../context/useShardPicker";
import { useChainConstants } from "../../hooks/useChainConstants";
import { checkAmount } from "../../lib/format";
import { blockWithWait, refusalCode, stakeRefusalWords } from "../../lib/stakeRefusal";
import { checkGigabytes } from "../../lib/storage";
import { STAKE_AMOUNT_CANNOT_BOND, type StakeChoice, type StakeQuote, type StakeResult } from "../../types/staking";

type Way = "amount" | "storage" | "shards";

const WAYS: ReadonlyArray<{ way: Way; name: string; says: string }> = [
  { way: "amount", name: "An amount", says: "The wallet chooses as many shards as your SKL covers." },
  { way: "storage", name: "Disk space", says: "The wallet chooses as many shards as fit, and works out the SKL." },
  { way: "shards", name: "Shards I choose", says: "You pick the shards, and the wallet works out the SKL." },
];

function intoView(answer: HTMLElement | null) {
  answer?.scrollIntoView({ block: "nearest" });
}

/**
 * The Stake card's form: say what to commit in one of the contract's three
 * ways, read the terms, then stake on them (shekyl-core
 * `MARKET_STAKE_ENTRY.md` SL-D9, SL-D10).
 *
 * A quote belongs to the choice it answered, and a different choice drops
 * it, a shard picked or dropped in the list below included. Coming back to
 * the same shards asks again: the terms are a reading of the chain, not a
 * cache. A stake already sent keeps the quote it was sent on until the call
 * settles, and it sends that quote's own shards and amount.
 *
 * Nothing here writes to the console: a request and its replies name the
 * shards of a bond (SL-D12).
 */
export default function StakeForm({ onStaked }: { onStaked: () => void }) {
  const { health, status } = useDaemon();
  const constants = useChainConstants();
  const { selectedIds, selectedCount, clear } = useShardPicker();

  const [way, setWay] = useState<Way>("amount");
  const [amountText, setAmountText] = useState("");
  const [storageText, setStorageText] = useState("");
  const [phase, setPhase] = useState<StakePhase>(COMPOSE);

  const synced = status?.synced === true && health?.synchronized === true;
  const clock = {
    height: synced ? health.height : null,
    blockSpacing: constants?.block_spacing ?? null,
  };

  const amount = checkAmount(amountText);
  const storage = checkGigabytes(storageText);
  let choice: StakeChoice | null = null;
  if (way === "amount" && amount.atomic !== null) choice = { amount: amount.atomic.toString() };
  if (way === "storage" && storage.bytes !== null) choice = { archival_size: storage.bytes };
  if (way === "shards" && selectedCount > 0) {
    choice = { shard: [...selectedIds].sort((a, b) => a - b) };
  }
  // The shard list lives outside this form, so a pick there changes
  // `choice` with no event here. Drop a quote during render, as the page
  // drops its drainable figure when staking turns on or off. A stake in
  // flight is not dropped: `choiceMoved` leaves that phase alone.
  const moved = choiceMoved(phase, choice);
  if (moved !== phase) setPhase(moved);
  const shown = moved;

  const quote = shown.kind === "terms" || shown.kind === "staking" ? shown.quote : null;
  const fault = shown.kind === "compose" || shown.kind === "terms" ? shown.fault : null;
  const sent = shown.kind === "sent" ? shown : null;
  const quoting = shown.kind === "quoting";
  const staking = shown.kind === "staking";

  const edit = (apply: () => void) => {
    apply();
    setPhase((current) => edited(current));
  };

  const onQuote = async () => {
    if (choice === null || shown.kind === "quoting" || shown.kind === "staking") return;
    const submitted = choice;
    setPhase(beginQuote(submitted));
    try {
      const answer = await invoke<StakeQuote>("stake_quote", { choice: submitted });
      setPhase((current) => quoteAnswered(current, submitted, answer));
    } catch (e) {
      const words = stakeRefusalWords(e, "quote", clock);
      setPhase((current) => quoteRefused(current, submitted, words));
    }
  };

  const onStake = async (password: string) => {
    if (shown.kind !== "terms") return;
    const submitted = shown.quote;
    setPhase(beginStake(shown));
    try {
      const result = await invoke<StakeResult>("stake", {
        shard: submitted.shard,
        amount: submitted.amount,
        password,
      });
      const settlement: StakeSettlement = {
        kind: "sent",
        result,
        bondFrom: submitted.admissible_height,
      };
      setPhase((current) => stakeSettled(current, settlement));
      setAmountText("");
      setStorageText("");
      // A second stake on the same shards could tie its persona to this one.
      clear();
      onStaked();
    } catch (e) {
      const words = stakeRefusalWords(e, "stake", clock);
      // These terms can no longer be had: only new ones can go on.
      const settlement: StakeSettlement =
        refusalCode(e) === STAKE_AMOUNT_CANNOT_BOND ? { kind: "drop", fault: words } : { kind: "keep", fault: words };
      setPhase((current) => stakeSettled(current, settlement));
    }
  };

  const words = way === "amount" ? amount.words : way === "storage" ? storage.words : null;

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={quoting || staking}>
        <legend className="text-xs font-medium text-purple-200">What do you want to stake?</legend>
        {WAYS.map((w) => (
          <label key={w.way} className="flex cursor-pointer items-start gap-2 text-xs text-purple-200">
            <input
              type="radio"
              name="stake-way"
              className="mt-0.5"
              checked={way === w.way}
              onChange={() => edit(() => setWay(w.way))}
            />
            <span>
              <span className="font-semibold text-purple-100">{w.name}</span>
              <span className="block text-purple-300">{w.says}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {way === "amount" && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-purple-200" htmlFor="stake-amount">
            Amount to stake (SKL)
          </label>
          <input
            id="stake-amount"
            className="input"
            inputMode="decimal"
            placeholder="Amount (SKL)"
            value={amountText}
            onChange={(e) => edit(() => setAmountText(e.target.value))}
            disabled={quoting || staking}
          />
        </div>
      )}
      {way === "storage" && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-purple-200" htmlFor="stake-storage">
            Disk space to offer (GB)
          </label>
          <input
            id="stake-storage"
            className="input"
            inputMode="decimal"
            placeholder="Size (GB)"
            value={storageText}
            onChange={(e) => edit(() => setStorageText(e.target.value))}
            disabled={quoting || staking}
          />
        </div>
      )}
      {way === "shards" && (
        <p className="text-xs text-purple-200">
          {selectedCount === 0 ? (
            "Click a shard in the list below, or on the Shards page, to choose it. Click it again to take it out."
          ) : (
            <>
              {selectedCount.toLocaleString("en-US")} {selectedCount === 1 ? "shard" : "shards"} chosen.{" "}
              <button type="button" className="underline" disabled={quoting || staking} onClick={() => edit(clear)}>
                Clear
              </button>
            </>
          )}
        </p>
      )}

      {words && <p className="text-xs text-amber-200">{words}</p>}
      {quote !== null ? (
        <StakeTerms
          quote={quote}
          clock={clock}
          staking={staking}
          onStake={(password) => void onStake(password)}
          onBack={() => setPhase(COMPOSE)}
        />
      ) : (
        <button
          type="button"
          className="btn btn-primary w-full"
          disabled={choice === null || quoting || staking}
          onClick={() => void onQuote()}
        >
          {quoting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Working out the terms…
            </>
          ) : (
            "See the terms"
          )}
        </button>
      )}

      {/* Under the button that asked, and brought into view: the terms are
          longer than the window. */}
      {fault && (
        <p role="alert" ref={intoView} className="text-xs text-red-300">
          {fault}
        </p>
      )}
      {/* Not "sent": the wallet answers the same when the node has only queued
          the funding. */}
      {sent && (
        <div ref={intoView} className="space-y-1 text-xs text-emerald-200">
          <p>
            Stake made (slot {sent.result.slot}, funding <span className="font-mono">{sent.result.funding_tx}</span>).
            Its bond is posted by itself{" "}
            {sent.bondFrom === null
              ? "after its funding confirms; until then, keep this wallet open."
              : `some time after ${blockWithWait(sent.bondFrom, clock)}. Have this wallet open then.`}
          </p>
          <p>
            Shards: <span className="font-mono">{sent.result.shard.join(", ")}</span>
          </p>
        </div>
      )}
    </div>
  );
}
