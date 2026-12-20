import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import StakeTerms from "./StakeTerms";
import { useShardPicker } from "../../context/useShardPicker";
import { useChainClock } from "../../hooks/useChainClock";
import { checkAmount } from "../../lib/format";
import { blockWithWait, refusalCode, stakeRefusalWords } from "../../lib/stakeRefusal";
import { checkGigabytes } from "../../lib/storage";
import {
  STAKE_AMOUNT_CANNOT_BOND,
  type StakeChoice,
  type StakeQuote,
  type StakeResult,
} from "../../types/staking";

type Way = "amount" | "storage" | "shards";

const WAYS: ReadonlyArray<{ way: Way; name: string; says: string }> = [
  { way: "amount", name: "An amount", says: "The wallet chooses as many shards as your SKL covers." },
  { way: "storage", name: "Disk space", says: "The wallet chooses as many shards as fit, and works out the SKL." },
  { way: "shards", name: "Shards I choose", says: "You pick the shards, and the wallet works out the SKL." },
];

function intoView(answer: HTMLElement | null) {
  answer?.scrollIntoView({ block: "nearest" });
}

/** What this form is doing for the choice generation it belongs to. */
type AttemptStep = "quoting" | "staking";

/**
 * One attempt at one choice. `generation` moves on when the choice changes,
 * and a reply is kept only when it is still that generation: returning to
 * the same shards is a new attempt, not the old terms.
 */
interface ChoiceAttempt {
  generation: number;
  /** `JSON.stringify` of the choice this generation is aligned to. */
  asked: string;
  quote: StakeQuote | null;
  step: AttemptStep | null;
  refusal: string | null;
}

/**
 * The Stake card's form: say what to commit in one of the contract's three
 * ways, read the terms, then stake on them (shekyl-core
 * `MARKET_STAKE_ENTRY.md` SL-D9, SL-D10).
 *
 * A quote belongs to the choice generation that asked for it. Any change to
 * the choice, a shard picked in the list below included, ends that
 * generation, so the terms and the password cannot come back by undoing the
 * change, and a reply from the generation that ended is ignored. The stake
 * sends the quote's own shards and amount: what is staked is what was on
 * the screen.
 *
 * Nothing here writes to the console: a request and its replies name the
 * shards of a bond (SL-D12).
 */
export default function StakeForm({ onStaked }: { onStaked: () => void }) {
  const clock = useChainClock();
  const { selectedIds, selectedCount, clear } = useShardPicker();

  const [way, setWay] = useState<Way>("amount");
  const [amountText, setAmountText] = useState("");
  const [storageText, setStorageText] = useState("");
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState<{ result: StakeResult; bondFrom: number | null } | null>(null);

  const amount = checkAmount(amountText);
  const storage = checkGigabytes(storageText);
  let choice: StakeChoice | null = null;
  if (way === "amount" && amount.atomic !== null) choice = { amount: amount.atomic.toString() };
  if (way === "storage" && storage.bytes !== null) choice = { archival_size: storage.bytes };
  if (way === "shards" && selectedCount > 0) {
    choice = { shard: [...selectedIds].sort((a, b) => a - b) };
  }
  const asked = JSON.stringify(choice);

  // The gallery changes the choice with no event in this form. A new `asked`
  // ends the generation during render (rule 252), which is what keeps an
  // undone selection from reviving the terms.
  const [attempt, setAttempt] = useState<ChoiceAttempt>(() => ({
    generation: 0,
    asked,
    quote: null,
    step: null,
    refusal: null,
  }));
  if (attempt.asked !== asked) {
    setAttempt({
      generation: attempt.generation + 1,
      asked,
      quote: null,
      step: null,
      refusal: null,
    });
    setPassword("");
  }

  const quote = attempt.asked === asked ? attempt.quote : null;
  const busy = attempt.asked === asked ? attempt.step : null;
  const error = attempt.asked === asked ? attempt.refusal : null;

  /** This form's own controls. The gallery is handled where `asked` changes. */
  const change = (apply: () => void) => {
    setAttempt((current) => ({
      generation: current.generation + 1,
      asked: current.asked,
      quote: null,
      step: null,
      refusal: null,
    }));
    setPassword("");
    setSaved(null);
    apply();
  };

  const onQuote = async () => {
    if (choice === null || busy !== null) return;
    const mine = attempt.generation;
    const mineChoice = choice;
    setSaved(null);
    setAttempt((current) =>
      current.generation === mine ? { ...current, step: "quoting", refusal: null } : current,
    );
    try {
      const next = await invoke<StakeQuote>("stake_quote", { choice: mineChoice });
      setAttempt((current) =>
        current.generation === mine ? { ...current, step: null, quote: next } : current,
      );
    } catch (e) {
      const words = stakeRefusalWords(e, "quote", clock);
      setAttempt((current) =>
        current.generation === mine ? { ...current, step: null, refusal: words } : current,
      );
    }
  };

  const onStake = async () => {
    if (quote === null || busy !== null) return;
    const mine = attempt.generation;
    const agreed = quote;
    setAttempt((current) =>
      current.generation === mine ? { ...current, step: "staking", refusal: null } : current,
    );
    try {
      const result = await invoke<StakeResult>("stake", {
        shard: agreed.shard,
        amount: agreed.amount,
        password,
      });
      setAttempt((current) =>
        current.generation === mine ? { ...current, step: null, quote: null } : current,
      );
      setSaved({ result, bondFrom: agreed.admissible_height });
      setPassword("");
      setAmountText("");
      setStorageText("");
      // A second stake on the same shards could tie its persona to this one.
      clear();
      onStaked();
    } catch (e) {
      const words = stakeRefusalWords(e, "stake", clock);
      const drop = refusalCode(e) === STAKE_AMOUNT_CANNOT_BOND;
      setAttempt((current) => {
        if (current.generation !== mine) return current;
        return { ...current, step: null, refusal: words, quote: drop ? null : current.quote };
      });
    }
  };

  const words = way === "amount" ? amount.words : way === "storage" ? storage.words : null;

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={busy !== null}>
        <legend className="text-xs font-medium text-purple-200">What do you want to stake?</legend>
        {WAYS.map((w) => (
          <label key={w.way} className="flex cursor-pointer items-start gap-2 text-xs text-purple-200">
            <input
              type="radio"
              name="stake-way"
              className="mt-0.5"
              checked={way === w.way}
              onChange={() => change(() => setWay(w.way))}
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
            onChange={(e) => change(() => setAmountText(e.target.value))}
            disabled={busy !== null}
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
            onChange={(e) => change(() => setStorageText(e.target.value))}
            disabled={busy !== null}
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
              <button type="button" className="underline" disabled={busy !== null} onClick={() => change(clear)}>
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
          agreeing={busy === "staking"}
          agree="Stake on these terms"
          password={{ value: password, onChange: setPassword }}
          onAgree={() => void onStake()}
          onBack={() => change(() => {})}
        />
      ) : (
        <button
          type="button"
          className="btn btn-primary w-full"
          disabled={choice === null || busy !== null}
          onClick={() => void onQuote()}
        >
          {busy === "quoting" ? (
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
      {error && (
        <p role="alert" ref={intoView} className="text-xs text-red-300">
          {error}
        </p>
      )}
      {saved && (
        <div ref={intoView} className="space-y-1 text-xs text-emerald-200">
          <p>
            Stake saved (slot {saved.result.slot}). Nothing has been sent yet. The wallet now fetches the shards this
            stake must keep. When all of them are here it sends the SKL by itself, then posts the bond{" "}
            {saved.bondFrom === null
              ? "after that send confirms."
              : `some time after ${blockWithWait(saved.bondFrom, clock)}.`}
          </p>
          <p>
            Keep this wallet open until then. If you close it before the SKL is sent, it asks for your agreement again. &quot;Your stake&quot; below shows how far it is, and cancels it.
          </p>
          <p>
            Shards: <span className="font-mono">{saved.result.shard.join(", ")}</span>
          </p>
        </div>
      )}
    </div>
  );
}
