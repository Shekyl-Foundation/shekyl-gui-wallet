import type { ClockReading } from "../types/daemon";

/** The header's sync word. Only a behind reading replaces it. */
export function syncLabel(
  synced: boolean,
  clock: ClockReading,
): "Clock behind" | "Synced" | "Syncing..." {
  switch (clock.state) {
    case "behind":
      return "Clock behind";
    case "keeping":
    case "withheld":
      return synced ? "Synced" : "Syncing...";
  }
}

/** Seconds the banner speaks. Keeping and withheld stay quiet. */
export function secondsBehind(clock: ClockReading): number | null {
  switch (clock.state) {
    case "behind":
      return clock.seconds;
    case "keeping":
    case "withheld":
      return null;
  }
}
