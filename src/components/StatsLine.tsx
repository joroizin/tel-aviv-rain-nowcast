import React from "react";
import { ArrowUp } from "lucide-react";
import { Translations } from "../i18n";
import { Language, NowcastResponse } from "../types";

interface StatsLineProps {
  t: Translations;
  lang: Language;
  data: NowcastResponse;
}

/** The four headline stats on one line: chance now, peak chance, storm motion and expected rain. */
export const StatsLine: React.FC<StatsLineProps> = ({ t, lang, data }) => {
  const { summary, storm_motion } = data;

  const headingDir = lang === "he" ? storm_motion.moving_to_he : storm_motion.moving_to_en;
  const fromDir = lang === "he" ? storm_motion.coming_from_he : storm_motion.coming_from_en;
  const motionText = storm_motion.detected
    ? `${t.comingFrom(fromDir)} · ${t.movingToward(headingDir)}`
    : t.calmOrDry;

  return (
    <dl className="stats">
      <div>
        <dt>{t.kpiRightNow}</dt>
        <dd className="num">{summary.current_probability}%</dd>
      </div>

      <div>
        <dt>{t.kpiPeak30m}</dt>
        <dd className="num">
          {summary.max_probability}%
          {summary.max_probability > 0 && ` · ${summary.peak_time_hhmm}`}
        </dd>
      </div>

      <div>
        <dt>{t.kpiStormMotion}</dt>
        <dd className="num" title={motionText}>
          {storm_motion.detected ? (
            <>
              {Math.round(storm_motion.speed_kmh)} {t.kmh}
              <ArrowUp
                size={15}
                aria-hidden="true"
                style={{ transform: `rotate(${storm_motion.moving_to_deg}deg)` }}
              />
            </>
          ) : (
            <span aria-hidden="true">—</span>
          )}
          <span className="sr-only">{motionText}</span>
        </dd>
      </div>

      <div>
        <dt>{t.kpiAccumulation}</dt>
        <dd className="num">
          {summary.expected_total_mm_30m.toFixed(2)} {t.mm}
        </dd>
      </div>
    </dl>
  );
};
