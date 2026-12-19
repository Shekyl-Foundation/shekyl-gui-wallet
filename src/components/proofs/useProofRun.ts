import { useRef, useState } from "react";
import { describeError } from "../../lib/errors";
import type { ProofNotice } from "./notice";

/**
 * What one prove or check produced. `notice` is null when the person closed
 * the file dialog: nothing was saved or checked, so there is nothing to say.
 * `saved` marks a proof now in a file, which is said whatever was edited
 * since.
 */
export type ProofWork = { notice: ProofNotice | null; saved?: boolean };

/**
 * One in-flight prove or check. An edit bumps the claim, and a result is
 * shown only if that claim is still current, so a check never stands beside
 * fields it did not read. A saved proof is the exception: the file exists,
 * and the person has to know where.
 */
export function useProofRun() {
  const [notice, setNotice] = useState<ProofNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const claim = useRef(0);

  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    claim.current += 1;
    set(event.target.value);
    setNotice(null);
  };

  const run = async (work: () => Promise<ProofWork>) => {
    const ticket = claim.current;
    setBusy(true);
    setNotice(null);
    try {
      const outcome = await work();
      if (ticket !== claim.current && !outcome.saved) return;
      setNotice(outcome.notice);
    } catch (err) {
      if (ticket !== claim.current) return;
      setNotice({ kind: "fault", text: describeError(err) });
    } finally {
      setBusy(false);
    }
  };

  return { notice, busy, edit, run };
}
