import { Clock } from "lucide-react";
import { useDaemon } from "../context/useDaemon";
import { useTor } from "../context/useTor";
import { secondsBehind } from "../lib/clock";
import { secondsAsTime } from "../lib/format";
import { postureShown } from "../lib/posture";

/**
 * The node's clock appears to be behind, so the node refuses every new
 * block and the chain here stands still. Said as an appearance: the node
 * reads it from other nodes' blocks. It is words only, and holds back no
 * send, stake or mining.
 *
 * The clock is the node's: this computer's for a node here, the other
 * computer's for a node there. The Tor line above may already say the clock
 * is wrong, from Tor's own check; then this stays quiet, and the header's
 * "Clock behind" is what remains.
 */
export default function ClockWarning() {
  const { health, status } = useDaemon();
  const { read } = useTor();
  const behind = health === null ? null : secondsBehind(health.clock);
  if (behind === null) return null;
  if (postureShown(read) && read.names_clock) return null;

  // Until the wallet's own status is read, which computer it is is not known.
  const here = status !== null && status.remote_endpoint === null;
  const clock = here ? "This computer\u2019s clock" : "The clock of the computer your node runs on";
  const check = here ? "Check this computer\u2019s date and time." : "Check the date and time there.";
  return (
    <div
      role="status"
      data-testid="clock-warning"
      className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-xs text-amber-100"
    >
      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {clock} appears to be about {secondsAsTime(behind)} behind other nodes&rsquo; clocks. Your node cannot take new
        blocks until it is corrected. {check}
      </span>
    </div>
  );
}
