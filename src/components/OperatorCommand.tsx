import { Copy } from "lucide-react";
import { useCopyFeedback } from "../lib/useCopyFeedback";

interface Props {
  /** The command, in core's one spelling, as the backend gave it. */
  command: string;
}

/**
 * A command a node's operator runs on the node's computer, shown whole and
 * copyable, so the person can pass it on as it is. The wallet never runs
 * it: the node's operator does.
 */
export default function OperatorCommand({ command }: Props) {
  const { state, copy } = useCopyFeedback();
  return (
    <div className="flex items-start gap-2 rounded-lg bg-purple-950/60 p-2">
      <code className="flex-1 break-all font-mono text-[11px] text-purple-100">
        {command}
      </code>
      <button
        type="button"
        onClick={() => copy(command)}
        className="btn btn-ghost shrink-0 px-2 py-1 text-[11px]"
        aria-label="Copy the command"
      >
        <Copy className="h-3.5 w-3.5" />
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}
      </button>
    </div>
  );
}
