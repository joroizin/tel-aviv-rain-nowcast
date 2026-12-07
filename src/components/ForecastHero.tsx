import React from "react";
import { CloudRain, Sun } from "lucide-react";
import { Translations } from "../i18n";
import { NowcastResponse } from "../types";
import { getTurn } from "../view";

interface ForecastHeroProps {
  t: Translations;
  data: NowcastResponse;
}

/** The headline sentence, and the time rain starts or stops when there is one. */
export const ForecastHero: React.FC<ForecastHeroProps> = ({ t, data }) => {
  const { summary } = data;

  let headline = "";
  let subtitle = "";

  switch (summary.status_code) {
    case "rain_starting":
      headline = t.statusHeadlines.rain_starting(summary.rain_starts_in_min ?? 1);
      subtitle = t.statusSubtitles.rain_starting(
        summary.peak_time_hhmm,
        summary.max_probability,
        summary.peak_expected_mmh
      );
      break;
    case "raining_stopping":
      headline = t.statusHeadlines.raining_stopping(summary.rain_stops_in_min ?? 1);
      subtitle = t.statusSubtitles.raining_stopping(summary.current_mmh);
      break;
    case "raining_continuing":
      headline = t.statusHeadlines.raining_continuing();
      subtitle = t.statusSubtitles.raining_continuing(
        summary.peak_time_hhmm,
        summary.peak_expected_mmh
      );
      break;
    case "possible_showers":
      headline = t.statusHeadlines.possible_showers(summary.max_probability);
      subtitle = t.statusSubtitles.possible_showers(
        summary.peak_time_hhmm,
        summary.peak_expected_mmh
      );
      break;
    default:
      headline = t.statusHeadlines.dry();
      subtitle = t.statusSubtitles.dry();
  }

  const turn = getTurn(summary, data.minutes);

  return (
    <section className="head">
      <div>
        <h2 className="headline">{headline}</h2>
        <p className="subline">{subtitle}</p>
      </div>

      {turn && (
        <div className={`turn ${turn.kind}`}>
          {turn.kind === "start" ? (
            <CloudRain size={28} aria-hidden="true" />
          ) : (
            <Sun size={28} aria-hidden="true" />
          )}
          <div>
            <b className="num">{turn.time_hhmm}</b>
            <span>{t.minuteOffset(turn.minute)}</span>
          </div>
        </div>
      )}
    </section>
  );
};
