/** Small view helpers shared by the forecast components. */

import type { MinuteForecast, NowcastResponse } from "./types";

/** The minute when rain is expected to start or stop, if the forecast has one. */
export interface Turn {
  kind: "start" | "stop";
  minute: number;
  time_hhmm: string;
}

export function getTurn(
  summary: NowcastResponse["summary"],
  minutes: MinuteForecast[]
): Turn | null {
  const minute =
    summary.status_code === "rain_starting"
      ? summary.rain_starts_in_min
      : summary.status_code === "raining_stopping"
        ? summary.rain_stops_in_min
        : null;
  const at = minute == null ? undefined : minutes[minute];
  if (minute == null || minute < 1 || !at) return null;
  return {
    kind: summary.status_code === "rain_starting" ? "start" : "stop",
    minute,
    time_hhmm: at.time_hhmm,
  };
}

/**
 * Colour class for one minute. Chances under 10% are drawn as dry whatever the rate, and a
 * real chance with no rate yet is drawn as the lightest rain.
 */
export function intensityClass(m: MinuteForecast): string {
  if (m.probability < 10) return "c-none";
  return m.intensity_category === "none" ? "c-drizzle" : `c-${m.intensity_category}`;
}
