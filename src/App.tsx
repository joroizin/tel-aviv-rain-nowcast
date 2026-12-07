import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Github } from "lucide-react";
import { fetchConfig, fetchNowcast } from "./api";
import { ForecastHero } from "./components/ForecastHero";
import { Header } from "./components/Header";
import { LocationMenu } from "./components/LocationMenu";
import { Methodology } from "./components/Methodology";
import { MinuteTimeline } from "./components/MinuteTimeline";
import { RadarMap } from "./components/RadarMap";
import { StatsLine } from "./components/StatsLine";
import { DEFAULT_LOCATION, TEL_AVIV_PRESETS } from "./engine/config";
import { isInRadarCoverage } from "./engine/geo";
import type { Place } from "./geocode";
import { TRANSLATIONS } from "./i18n";
import { SOURCE_URL } from "./site";
import {
  ColorbarStop,
  Language,
  LocationPreset,
  NowcastResponse,
} from "./types";

const AUTO_REFRESH_MS = 120_000;

/** How the forecast location was chosen; it decides the label shown for it. */
type LocationSource = "preset" | "search" | "device" | "map";

interface Selection {
  lat: number;
  lon: number;
  source: LocationSource;
  /** Set when source is "preset". */
  presetId?: string;
  /** Matched address, set when source is "search". */
  label?: string;
}

const DEFAULT_SELECTION: Selection = {
  lat: DEFAULT_LOCATION.lat,
  lon: DEFAULT_LOCATION.lon,
  source: "preset",
  presetId: DEFAULT_LOCATION.id,
};

/** The last chosen location is remembered in this browser only. */
const STORAGE_KEY = "rain-nowcast:location";
const SOURCES: LocationSource[] = ["preset", "search", "device", "map"];

function loadSelection(): Selection {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved && SOURCES.includes(saved.source) && isInRadarCoverage(saved.lat, saved.lon)) {
      return {
        lat: saved.lat,
        lon: saved.lon,
        source: saved.source,
        presetId: typeof saved.presetId === "string" ? saved.presetId : undefined,
        label: typeof saved.label === "string" ? saved.label.slice(0, 80) : undefined,
      };
    }
  } catch {
    // Storage unavailable or corrupt: fall through to the default
  }
  return DEFAULT_SELECTION;
}

export default function App() {
  const [lang, setLang] = useState<Language>("en");
  const [presets, setPresets] = useState<LocationPreset[]>(TEL_AVIV_PRESETS);
  const [colorbar, setColorbar] = useState<ColorbarStop[]>([]);
  const [selection, setSelection] = useState<Selection>(loadSelection);
  const coords = selection;
  const selectedPresetId = selection.source === "preset" ? selection.presetId ?? null : null;

  const [nowcast, setNowcast] = useState<NowcastResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const t = TRANSLATIONS[lang];

  // Sync HTML dir/lang attributes for clean RTL/LTR switching
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
    document.title = t.appTitle;
  }, [lang, t.appTitle]);

  // Remember the chosen location for the next visit
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
    } catch {
      // Private browsing or storage disabled: nothing to do
    }
  }, [selection]);

  // Load presets & colorbar once
  useEffect(() => {
    fetchConfig()
      .then((cfg) => {
        if (cfg.presets?.length) setPresets(cfg.presets);
        if (cfg.colorbar?.length) setColorbar(cfg.colorbar);
      })
      .catch(() => {
        // Fallback preset already set
      });
  }, []);

  const loadForecast = useCallback(
    async (lat: number, lon: number, forceRefresh = false) => {
      setError(null);
      if (nowcast) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await fetchNowcast(lat, lon, forceRefresh);
        setNowcast(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [nowcast]
  );

  // Fetch when coordinates change
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setError(null);
      setRefreshing(true);
      try {
        const res = await fetchNowcast(coords.lat, coords.lon, false);
        if (!cancelled) {
          setNowcast(res);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      } finally {
        if (!cancelled) setRefreshing(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [coords.lat, coords.lon]);

  // Periodic background refresh every 2 minutes
  useEffect(() => {
    const id = window.setInterval(() => {
      loadForecast(coords.lat, coords.lon, true);
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [coords.lat, coords.lon, loadForecast]);

  const handleSelectPreset = (preset: LocationPreset) => {
    setSelection({ lat: preset.lat, lon: preset.lon, source: "preset", presetId: preset.id });
  };

  const handleSelectMapPoint = (lat: number, lon: number) => {
    // Clicks on parts of the map the radar does not cover are ignored
    if (isInRadarCoverage(lat, lon)) setSelection({ lat, lon, source: "map" });
  };

  const handleSelectPlace = (place: Place) => {
    setSelection({ lat: place.lat, lon: place.lon, source: "search", label: place.label });
  };

  const handleSelectDevicePosition = (lat: number, lon: number) => {
    setSelection({ lat, lon, source: "device" });
  };

  const activePreset = presets.find((p) => p.id === selectedPresetId);
  const locationLabel = activePreset
    ? lang === "he"
      ? activePreset.name_he
      : activePreset.name_en
    : selection.source === "search" && selection.label
      ? selection.label
      : selection.source === "device"
        ? t.myLocation
        : t.customPin;

  const latestScanHHMM = nowcast
    ? new Date(nowcast.meta.latest_radar_time_iso).toLocaleTimeString(
        lang === "he" ? "he-IL" : "en-GB",
        { hour: "2-digit", minute: "2-digit", hour12: false }
      )
    : undefined;

  const scanLine = nowcast
    ? `${t.latestScan}: ${latestScanHHMM} · ${
        nowcast.meta.radar_lag_minutes < 1 ? t.justNow : t.minAgo(nowcast.meta.radar_lag_minutes)
      }`
    : null;

  return (
    <div className="app">
      <Header
        t={t}
        lang={lang}
        onChangeLang={setLang}
        onRefresh={() => loadForecast(coords.lat, coords.lon, true)}
        refreshing={refreshing}
        latestScanTime={latestScanHHMM}
      >
        <LocationMenu
          t={t}
          lang={lang}
          label={locationLabel}
          coords={coords}
          presets={presets}
          selectedPresetId={selectedPresetId}
          onSelectPreset={handleSelectPreset}
          onSelectPlace={handleSelectPlace}
          onSelectDevicePosition={handleSelectDevicePosition}
        />
      </Header>

      {loading && !nowcast ? (
        <main className="board is-loading" aria-busy="true">
          <section className="head">
            <p className="state-text" role="status">
              {t.loadingRadar}
            </p>
          </section>
          <div className="pane">
            <div className="skeleton" />
          </div>
          <div className="pane">
            <div className="skeleton" />
          </div>
        </main>
      ) : error && !nowcast ? (
        <main className="state-error" role="alert">
          <AlertTriangle size={28} aria-hidden="true" />
          <h2 className="headline">{t.errorTitle}</h2>
          <p className="subline">{error}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => loadForecast(coords.lat, coords.lon, true)}
          >
            {t.retry}
          </button>
        </main>
      ) : nowcast ? (
        <main className="board">
          <ForecastHero t={t} data={nowcast} />
          <StatsLine t={t} lang={lang} data={nowcast} />
          {/* On narrow screens CSS moves the stats under the chart, so the chart sits directly under the headline */}
          <MinuteTimeline t={t} minutes={nowcast.minutes} summary={nowcast.summary} />
          <RadarMap
            t={t}
            data={nowcast}
            colorbar={colorbar}
            onSelectLocation={handleSelectMapPoint}
          />
        </main>
      ) : null}

      <footer className="foot">
        <Methodology t={t} />
        <p className="foot-meta">
          {scanLine && <span className="num">{scanLine}</span>}
          <span>{t.sourceFooter}</span>
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            <Github size={15} aria-hidden="true" />
            {t.sourceCode}
          </a>
        </p>
      </footer>
    </div>
  );
}
