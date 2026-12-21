import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, Clock, Hourglass, ImageIcon, Loader2, Unplug, UserX, WifiOff } from "lucide-react";
import { catchingUp } from "../../lib/catchingUp";
import { describeError } from "../../lib/errors";
import { formatSklCompact } from "../../lib/format";
import { fetchSummary, finalHeight } from "../../lib/shardFetch";
import {
  SHARD_NO_HOLDER,
  SHARD_NODE_TOR_DOWN,
  SHARD_NOT_FINAL,
  SHARD_STILL_OPEN,
  SHARD_UNAVAILABLE,
  SHARD_VIEW_BUSY,
  SHARD_VIEW_NOT_OFFERED,
  type ShardCoverageRow,
  type ShardViewRender,
} from "../../types/shards";

const RENDER_SIZE = 160;

/**
 * What the frame shows. The view comes from the wallet's daemon after a
 * real fetch from a holder, so every outcome short of a picture is a state
 * the user can read (rule 82): the fetch is in flight, the shard is still
 * open, it is closed and not final yet, nobody holds it yet, the holders
 * asked did not serve it, the node is busy with another fetch, the node's
 * own Tor is down, the node is still syncing, this daemon does not offer
 * views, or the wallet faulted with its own sentence. None is an empty frame,
 * and each names its own next step.
 */
export type ShardFrame =
  | { kind: "idle" }
  | { kind: "fetching" }
  | { kind: "rendered"; png: string }
  | { kind: "still_open" }
  | { kind: "not_final"; finalHeight: number | null }
  | { kind: "no_holder" }
  | { kind: "unavailable"; message: string }
  | { kind: "busy" }
  | { kind: "node_tor_down" }
  | { kind: "node_syncing" }
  | { kind: "not_offered"; message: string }
  | { kind: "fault"; message: string };

function frameFromRefusal(err: unknown): ShardFrame {
  const code =
    typeof err === "object" && err !== null
      ? (err as { code?: unknown }).code
      : undefined;
  // The node is behind the chain, so it asked no holder. The shard is fine.
  if (catchingUp(err)?.kind === "node-syncing") return { kind: "node_syncing" };
  const message = describeError(err);
  switch (code) {
    case SHARD_STILL_OPEN:
      return { kind: "still_open" };
    case SHARD_NOT_FINAL:
      return { kind: "not_final", finalHeight: finalHeight(err) };
    case SHARD_NO_HOLDER:
      return { kind: "no_holder" };
    case SHARD_UNAVAILABLE:
      return { kind: "unavailable", message: fetchSummary(err) ?? message };
    case SHARD_VIEW_BUSY:
      return { kind: "busy" };
    case SHARD_NODE_TOR_DOWN:
      return { kind: "node_tor_down" };
    case SHARD_VIEW_NOT_OFFERED:
      return { kind: "not_offered", message };
    default:
      return { kind: "fault", message };
  }
}

/**
 * One gallery card. The view fetch is lazy (visible or selected) so listing
 * coverage never asks the daemon to fetch every shard on page mount.
 */
export default function ShardCard({
  row,
  selected,
  onToggle,
}: {
  row: ShardCoverageRow;
  selected: boolean;
  onToggle: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** The last answer, with the request it answers (shard and attempt). */
  const [answer, setAnswer] = useState<{ request: string; frame: ShardFrame } | null>(null);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
        }
      },
      { rootMargin: "80px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const shouldFetch = visible || selected;
  const request = `${row.shard_id}:${attempt}`;
  // An answer to another request (another shard, an earlier attempt) is
  // never shown: until this one answers, the frame is fetching.
  const frame: ShardFrame =
    answer?.request === request
      ? answer.frame
      : shouldFetch
        ? { kind: "fetching" }
        : { kind: "idle" };

  useEffect(() => {
    if (!shouldFetch) {
      return;
    }
    let cancelled = false;
    const asked = `${row.shard_id}:${attempt}`;
    const setFrame = (frame: ShardFrame) => setAnswer({ request: asked, frame });
    invoke<ShardViewRender>("get_shard_view", {
      shardId: row.shard_id,
      size: RENDER_SIZE,
    })
      .then((res) => {
        if (cancelled) {
          return;
        }
        if (res.view.shard_id !== row.shard_id) {
          setFrame({
            kind: "fault",
            message: "The wallet answered for a different shard.",
          });
          return;
        }
        setFrame({ kind: "rendered", png: res.png_base64 });
      })
      .catch((e) => {
        if (!cancelled) {
          setFrame(frameFromRefusal(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [shouldFetch, row.shard_id, attempt]);

  const retry = (e: React.MouseEvent) => {
    e.stopPropagation();
    setAttempt((n) => n + 1);
  };

  const profitLabel =
    row.expected_profit_atomic !== null
      ? `${formatSklCompact(row.expected_profit_atomic)} SKL / epoch`
      : "profit estimate unavailable";

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onToggle}
      onKeyDown={(e) => {
        // Only a key pressed on the card itself toggles it. A key on a
        // control inside the card (a frame's retry) is that control's:
        // taking it here would cancel the control's own activation.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle();
        }
      }}
      className={`card w-full cursor-pointer space-y-3 text-left transition ${
        selected
          ? "border-gold-400/60 ring-1 ring-gold-400/40"
          : "hover:border-purple-500/60"
      }`}
    >
      <div className="flex items-center gap-3">
        <div
          ref={frameRef}
          className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-600/40 bg-purple-950/60"
        >
          <ShardFrameView frame={frame} onRetry={retry} />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-purple-100">
            Shard #{row.shard_id}
          </p>
          <p className="mt-0.5 text-xs font-medium text-gold-300">
            {profitLabel}
          </p>
          {selected && (
            <p className="mt-1 text-[10px] uppercase tracking-wide text-gold-400">
              Selected
            </p>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-purple-400">Bonded</dt>
          <dd className="font-medium text-purple-100">
            {row.bonded_count.toLocaleString()}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-purple-400">Served</dt>
          <dd className="font-medium text-purple-100">
            {row.served_count === null ? "not counted yet" : row.served_count.toLocaleString()}
          </dd>
        </div>
      </dl>

      <ShardFrameWords frame={frame} />
    </div>
  );
}

/**
 * Why there is no picture, in words on the card, for the states that name a
 * next step. A failed fetch gives core's whole account: how many holders
 * were tried, in how many attempts, and how each attempt ended.
 */
function ShardFrameWords({ frame }: { frame: ShardFrame }) {
  switch (frame.kind) {
    case "not_final":
      return (
        <p className="text-xs text-purple-300">
          {frame.finalHeight === null
            ? "This shard has closed and is not final yet. It can be drawn once it is."
            : `This shard has closed and is not final yet. It can be drawn from block ${frame.finalHeight.toLocaleString("en-US")}.`}
        </p>
      );
    case "no_holder":
      return (
        <p className="text-xs text-purple-300">
          Nobody keeps this shard yet, so there is nowhere to fetch it from. It can be drawn once
          someone bonds it.
        </p>
      );
    case "busy":
      return (
        <p className="text-xs text-purple-300">
          Your node is fetching another shard. Try this one again shortly.
        </p>
      );
    case "node_tor_down":
      return (
        <p className="text-xs text-amber-200">
          Your node&apos;s Tor is not running, so it cannot fetch shards. Settings shows Tor&apos;s state and any fix.
          Try again once it is running.
        </p>
      );
    case "node_syncing":
      return (
        <p className="text-xs text-purple-300">
          Your node is still syncing with the network, so it cannot fetch shards yet. Try again once it has caught up.
        </p>
      );
    case "unavailable":
      return (
        <p className="text-xs text-amber-200">This shard could not be fetched: {frame.message}. Try again later.</p>
      );
    case "idle":
    case "fetching":
    case "rendered":
    case "still_open":
    case "not_offered":
    case "fault":
      return null;
  }
}

/** A frame that asks again when clicked, without toggling the card. */
function AskAgain({
  label,
  onRetry,
  children,
}: {
  label: string;
  onRetry: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onRetry}
      title="Click to try again."
      aria-label={label}
      className="flex h-full w-full items-center justify-center"
    >
      {children}
    </button>
  );
}

/** The frame's contents for each state. The words are on the card or in the `title`. */
function ShardFrameView({
  frame,
  onRetry,
}: {
  frame: ShardFrame;
  onRetry: (e: React.MouseEvent) => void;
}) {
  switch (frame.kind) {
    case "idle":
      return <ImageIcon className="h-5 w-5 text-purple-400" />;
    case "fetching":
      return (
        <span title="Fetching this shard from a holder…" aria-label="Fetching">
          <Loader2 className="h-5 w-5 animate-spin text-purple-300" />
        </span>
      );
    case "rendered":
      return (
        <img
          src={`data:image/png;base64,${frame.png}`}
          alt=""
          className="h-full w-full object-cover"
          width={RENDER_SIZE}
          height={RENDER_SIZE}
        />
      );
    case "still_open":
      return (
        <span
          title="This shard is still being written; it can be drawn once it closes."
          aria-label="Still open"
        >
          <Clock className="h-5 w-5 text-purple-300" />
        </span>
      );
    case "unavailable":
      return (
        <AskAgain label="Could not be retrieved; retry" onRetry={onRetry}>
          <WifiOff className="h-5 w-5 text-amber-300" />
        </AskAgain>
      );
    case "not_final":
      return (
        <AskAgain label="Not final yet; check again" onRetry={onRetry}>
          <Hourglass className="h-5 w-5 text-purple-300" />
        </AskAgain>
      );
    case "no_holder":
      return (
        <AskAgain label="Nobody keeps this shard yet; check again" onRetry={onRetry}>
          <UserX className="h-5 w-5 text-purple-300" />
        </AskAgain>
      );
    case "busy":
      return (
        <AskAgain label="The node is busy; retry" onRetry={onRetry}>
          <Clock className="h-5 w-5 text-purple-300" />
        </AskAgain>
      );
    case "node_tor_down":
      return (
        <AskAgain label="Your node's Tor is not running; retry" onRetry={onRetry}>
          <Unplug className="h-5 w-5 text-amber-300" />
        </AskAgain>
      );
    case "node_syncing":
      return (
        <AskAgain label="Your node is still syncing; retry" onRetry={onRetry}>
          <Hourglass className="h-5 w-5 text-purple-300" />
        </AskAgain>
      );
    case "not_offered":
      return (
        <span title={frame.message} aria-label="Not offered by this daemon">
          <AlertTriangle className="h-5 w-5 text-purple-300" />
        </span>
      );
    case "fault":
      return (
        <span title={frame.message} aria-label="Could not draw">
          <AlertTriangle className="h-5 w-5 text-red-300" />
        </span>
      );
  }
}
