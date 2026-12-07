import React, { useEffect, useState } from "react";
import { Translations } from "../i18n";
import { ForecastSummary, MinuteForecast } from "../types";
import { getTurn, intensityClass } from "../view";

interface MinuteTimelineProps {
  t: Translations;
  minutes: MinuteForecast[];
  summary: ForecastSummary;
}

const GRIDLINES = [100, 75, 50, 25, 0];
const AXIS_OFFSETS = [0, 5, 10, 15, 20, 25, 30];

/** The minute-by-minute pane: a read-out for the chosen minute over a bar chart or a table. */
export const MinuteTimeline: React.FC<MinuteTimelineProps> = ({ t, minutes, summary }) => {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const peakMinute = summary.peak_minute;
  const [selectedIdx, setSelectedIdx] = useState<number>(peakMinute);

  useEffect(() => {
    setSelectedIdx(peakMinute >= 0 && peakMinute < minutes.length ? peakMinute : 0);
  }, [peakMinute, minutes.length]);

  const active = minutes[selectedIdx] ?? minutes[0];
  const turn = getTurn(summary, minutes);

  // Arrow keys step through the minutes; the chart is mirrored in right-to-left layouts
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = (event.key === "ArrowRight") !== rtl;
    setSelectedIdx((idx) => Math.max(0, Math.min(minutes.length - 1, idx + (forward ? 1 : -1))));
  };

  return (
    <section className="pane pane-timeline" aria-label={t.timelineTitle}>
      <div className="pane-head">
        <div className="readout" aria-live="off">
          {active && (
            <>
              <b className="num">{active.time_hhmm}</b>
              <span>{t.minuteOffset(active.minute_offset)}</span>
              <em className={`tag ${intensityClass(active)}`}>
                {t.categories[active.intensity_category]}
              </em>
              <dl>
                <div>
                  <dt>{t.rainProbability}</dt>
                  <dd className="num">{active.probability}%</dd>
                </div>
                <div>
                  <dt>{t.expectedIntensity}</dt>
                  <dd className="num">
                    {active.expected_mmh.toFixed(1)} {t.mmh}
                  </dd>
                </div>
                <div>
                  <dt>{t.peakPotential}</dt>
                  <dd className="num">
                    {active.peak_mmh.toFixed(1)} {t.mmh}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>

        <div className="seg" role="group" aria-label={t.timelineTitle}>
          <button
            type="button"
            aria-pressed={viewMode === "chart"}
            onClick={() => setViewMode("chart")}
          >
            {t.viewChart}
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "table"}
            onClick={() => setViewMode("table")}
          >
            {t.viewTable}
          </button>
        </div>
      </div>

      {viewMode === "chart" ? (
        <div
          className="chart"
          style={{ ["--n" as string]: minutes.length }}
          tabIndex={0}
          role="group"
          aria-label={t.timelineTitle}
          onKeyDown={handleKeyDown}
        >
          <div className="plot">
            {GRIDLINES.map((pct) => (
              <div key={pct} className="gridline" style={{ bottom: `${pct}%` }} aria-hidden="true">
                <span className="num">{pct}%</span>
              </div>
            ))}

            <div className="bars">
              {minutes.map((m, idx) => (
                <div
                  key={m.minute_offset}
                  className={`bar-col ${intensityClass(m)} ${idx === selectedIdx ? "selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => setSelectedIdx(idx)}
                  title={`${m.time_hhmm} (${t.minuteOffset(m.minute_offset)}): ${m.probability}% · ${m.expected_mmh.toFixed(1)} ${t.mmh}`}
                >
                  <div className="bar-fill" style={{ height: `${m.probability}%` }} />
                </div>
              ))}
            </div>

            {turn && (
              <div
                className={`onset ${turn.kind}`}
                style={{ insetInlineStart: `${(turn.minute / minutes.length) * 100}%` }}
              >
                <b className="num">{turn.time_hhmm}</b>
              </div>
            )}
          </div>

          <div className="xaxis num">
            {AXIS_OFFSETS.filter((offset) => offset < minutes.length).map((offset) => (
              <span key={offset} style={{ gridColumn: offset + 1 }}>
                {offset === 0 ? t.nowLabel : minutes[offset].time_hhmm}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="minute-table-wrap">
          <table className="minute-table">
            <thead>
              <tr>
                <th>{t.colTime}</th>
                <th>{t.colIn}</th>
                <th>{t.colProb}</th>
                <th>{t.colIntensity}</th>
                <th>{t.colCategory}</th>
              </tr>
            </thead>
            <tbody className="num">
              {minutes.map((m, idx) => (
                <tr
                  key={m.minute_offset}
                  className={`${intensityClass(m)} ${idx === selectedIdx ? "selected" : ""}`}
                  onClick={() => setSelectedIdx(idx)}
                >
                  <td>{m.time_hhmm}</td>
                  <td>{t.minuteOffset(m.minute_offset)}</td>
                  <td>
                    <span className="prob-cell">
                      <span>{m.probability}%</span>
                      <span className="prob-track">
                        <span className="prob-fill" style={{ width: `${m.probability}%` }} />
                      </span>
                    </span>
                  </td>
                  <td>
                    {m.expected_mmh.toFixed(1)} {t.mmh}
                  </td>
                  <td>{t.categories[m.intensity_category]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
