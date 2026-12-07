import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { ChevronLeft, ChevronRight, Pause, Play, Route } from "lucide-react";
import { Translations } from "../i18n";
import { ColorbarStop, NowcastResponse } from "../types";

interface RadarMapProps {
  t: Translations;
  data: NowcastResponse;
  colorbar: ColorbarStop[];
  onSelectLocation: (lat: number, lon: number) => void;
}

const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const RADAR_OPACITY = 0.8;
const LEGEND_TICKS = ["0.1", "0.7", "2", "6", "13", "24", "40", "100", "200+"];

/** Storm-path colours per basemap. Keep in sync with the palette in index.css. */
const TRACK_COLORS = {
  light: { path: "#0a3578", dot: "#ffffff", ahead: "#b8650a" },
  dark: { path: "#ffffff", dot: "#144792", ahead: "#fda43a" },
};

/** The radar pane: frame label and map options, the map, the player and the colour scale. */
export const RadarMap: React.FC<RadarMapProps> = ({
  t,
  data,
  colorbar,
  onSelectLocation,
}) => {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const radarOverlayRef = useRef<L.ImageOverlay | null>(null);
  const pinMarkerRef = useRef<L.Marker | null>(null);
  const trackGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  const frames = data.radar_frames;
  const nowFrameIdx = useMemo(() => {
    const idx = frames.reduce(
      (lastObs, f, i) => (f.kind === "observed" ? i : lastObs),
      0
    );
    return Math.max(0, idx);
  }, [frames]);

  const [frameIdx, setFrameIdx] = useState<number>(nowFrameIdx);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speedMs, setSpeedMs] = useState<number>(650);
  const [showTrack, setShowTrack] = useState<boolean>(true);
  const [mapTheme, setMapTheme] = useState<"dark" | "light">("light");

  // Keep frameIdx valid when frames refresh
  useEffect(() => {
    setFrameIdx((prev) =>
      prev >= frames.length ? nowFrameIdx : prev
    );
  }, [frames.length, nowFrameIdx]);

  // Preload observed + forecast PNGs so animation is flicker-free
  useEffect(() => {
    frames.forEach((f) => {
      const img = new Image();
      img.src = f.url;
    });
  }, [frames]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapElRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [data.location.lat, data.location.lon - 0.14],
      zoom: 10,
      minZoom: 7,
      maxZoom: 15,
      zoomControl: true,
    });

    L.tileLayer(OSM_TILES, {
      attribution: "&copy; OpenStreetMap contributors | Radar: IMS",
      maxZoom: 19,
    }).addTo(map);

    trackGroupRef.current = L.layerGroup().addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      onSelectRef.current(e.latlng.lat, e.latlng.lng);
    });

    // The map fills its pane, so it changes size with the window
    const resizeObserver = new ResizeObserver(() => map.invalidateSize());
    resizeObserver.observe(el);

    mapRef.current = map;
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      radarOverlayRef.current = null;
      pinMarkerRef.current = null;
      trackGroupRef.current = null;
    };
  }, []);

  // Dark/light basemap theme is applied via CSS class on the map container so
  // only the tile pane is styled and the IMS radar overlay keeps true colors.

  // Update pin marker on location change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const icon = L.divIcon({
      className: "",
      html: `<div class="tlv-pin-marker"><div class="tlv-pin-core"></div></div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });

    if (!pinMarkerRef.current) {
      pinMarkerRef.current = L.marker([data.location.lat, data.location.lon], {
        icon,
        zIndexOffset: 1000,
      }).addTo(map);
    } else {
      pinMarkerRef.current.setLatLng([data.location.lat, data.location.lon]);
    }

    // A map click keeps the pin on screen; a search or "my location" can move it far away
    const pin = L.latLng(data.location.lat, data.location.lon);
    if (!map.getBounds().pad(-0.1).contains(pin)) {
      map.setView([pin.lat, pin.lng - 0.14], map.getZoom());
    }
  }, [data.location.lat, data.location.lon]);

  // Update predicted upstream & downstream storm path overlay
  useEffect(() => {
    const group = trackGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showTrack || data.upstream_track.length < 2) return;

    const colors = TRACK_COLORS[mapTheme];
    const upLatLngs: L.LatLngExpression[] = data.upstream_track.map((p) => [
      p.lat,
      p.lon,
    ]);
    L.polyline(upLatLngs, {
      color: colors.path,
      weight: 2.5,
      opacity: 0.95,
      dashArray: "7 6",
    }).addTo(group);

    // Subtle downstream continuation showing where current rain is heading
    if (data.downstream_track.length >= 2) {
      const downLatLngs: L.LatLngExpression[] = data.downstream_track
        .slice(0, 4)
        .map((p) => [p.lat, p.lon]);
      L.polyline(downLatLngs, {
        color: colors.ahead,
        weight: 2,
        opacity: 0.8,
        dashArray: "4 6",
      }).addTo(group);
    }

    // Mark +10m, +20m, +30m upstream parcel points
    data.upstream_track
      .filter((p) => p.minute === 10 || p.minute === 20 || p.minute === 30)
      .forEach((p) => {
        L.circleMarker([p.lat, p.lon], {
          radius: 5,
          color: colors.path,
          weight: 2,
          fillColor: colors.dot,
          fillOpacity: 1,
        })
          .bindTooltip(`${p.minute}m`, {
            permanent: false,
            direction: "top",
          })
          .addTo(group);
      });
  }, [data.upstream_track, data.downstream_track, showTrack, mapTheme]);

  // Update active radar image overlay frame
  const activeFrame = frames[frameIdx] ?? frames[nowFrameIdx];
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeFrame) return;

    const bounds = L.latLngBounds(data.meta.bounds);
    if (!radarOverlayRef.current) {
      radarOverlayRef.current = L.imageOverlay(activeFrame.url, bounds, {
        opacity: RADAR_OPACITY,
        interactive: false,
      }).addTo(map);
    } else {
      radarOverlayRef.current.setUrl(activeFrame.url);
      radarOverlayRef.current.setBounds(bounds);
    }
  }, [activeFrame?.url, data.meta.bounds]);

  // Auto-play animation loop (holds briefly on the last forecast frame)
  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const isLast = frameIdx === frames.length - 1;
    const isNow = frameIdx === nowFrameIdx;
    const delay = isLast ? speedMs * 2.2 : isNow ? speedMs * 1.4 : speedMs;

    const timer = window.setTimeout(() => {
      setFrameIdx((prev) => (prev + 1) % frames.length);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [playing, frameIdx, frames.length, nowFrameIdx, speedMs]);

  const gradientCss = useMemo(() => {
    if (!colorbar.length) return "linear-gradient(90deg, #0165ef, #00b02c, #fefd19, #e10a12, #ff00fe)";
    return `linear-gradient(90deg, ${colorbar.map((c) => c.hex).join(", ")})`;
  }, [colorbar]);

  const stepFrame = (delta: number) => {
    setPlaying(false);
    setFrameIdx((prev) => (prev + delta + frames.length) % frames.length);
  };

  return (
    <section className="pane pane-map" aria-label={t.mapTitle}>
      <div className="pane-head">
        {activeFrame ? (
          <div className="frame-badge">
            <span className={activeFrame.kind}>
              {activeFrame.kind === "observed" ? (
                t.observedBadge
              ) : (
                <>
                  {t.forecastBadge} <bdi>+{activeFrame.lead_minutes}m</bdi>
                </>
              )}
            </span>
            <b className="num">{activeFrame.time_hhmm}</b>
          </div>
        ) : (
          <span />
        )}

        <div className="map-tools">
          <button
            type="button"
            className="toggle"
            aria-pressed={showTrack}
            onClick={() => setShowTrack((v) => !v)}
            title={t.incomingPathLabel}
          >
            <Route size={15} aria-hidden="true" />
            <span>{t.showTrack}</span>
          </button>
          <div className="seg" role="group">
            <button
              type="button"
              aria-pressed={mapTheme === "dark"}
              onClick={() => setMapTheme("dark")}
            >
              {t.darkMap}
            </button>
            <button
              type="button"
              aria-pressed={mapTheme === "light"}
              onClick={() => setMapTheme("light")}
            >
              {t.lightMap}
            </button>
          </div>
        </div>
      </div>

      <div className={`map-shell map-theme-${mapTheme}`}>
        <div ref={mapElRef} className="leaflet-map-el" />
      </div>

      <div className="player">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? t.pause : t.play}
        >
          {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
          <span>{playing ? t.pause : t.play}</span>
        </button>

        <button
          type="button"
          className="btn btn-icon"
          aria-label={t.prevFrame}
          title={t.prevFrame}
          onClick={() => stepFrame(-1)}
        >
          <ChevronLeft size={16} className="flip-rtl" aria-hidden="true" />
        </button>

        <button
          type="button"
          className="btn btn-icon"
          aria-label={t.nextFrame}
          title={t.nextFrame}
          onClick={() => stepFrame(1)}
        >
          <ChevronRight size={16} className="flip-rtl" aria-hidden="true" />
        </button>

        <button
          type="button"
          className="btn"
          onClick={() => {
            setPlaying(false);
            setFrameIdx(nowFrameIdx);
          }}
        >
          {t.jumpNow}
        </button>

        <button
          type="button"
          className="btn btn-icon num"
          onClick={() => setSpeedMs((s) => (s === 650 ? 320 : 650))}
        >
          {speedMs === 650 ? "1×" : "2×"}
        </button>

        <div className="frames">
          {frames.map((f, idx) => (
            <button
              key={f.id}
              type="button"
              className={`frame ${f.kind} ${idx === frameIdx ? "active" : ""}`}
              onClick={() => {
                setPlaying(false);
                setFrameIdx(idx);
              }}
              title={`${f.time_hhmm} (${
                f.kind === "observed" ? t.observedBadge : `+${f.lead_minutes}m`
              })`}
              aria-label={`${f.time_hhmm} ${
                f.kind === "observed" ? t.observedBadge : `${t.forecastBadge} +${f.lead_minutes}m`
              }`}
            />
          ))}
        </div>
      </div>

      <div className="legend">
        <span className="legend-title">{t.legendTitle}</span>
        <div className="legend-gradient" style={{ background: gradientCss }} />
        <div className="legend-ticks num">
          {LEGEND_TICKS.map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
      </div>
    </section>
  );
};
