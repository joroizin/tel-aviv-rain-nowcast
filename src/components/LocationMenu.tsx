import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, MapPin } from "lucide-react";
import type { Place } from "../geocode";
import { Translations } from "../i18n";
import { Language, LocationPreset } from "../types";
import { LocationSearch } from "./LocationSearch";

interface LocationMenuProps {
  t: Translations;
  lang: Language;
  /** Name of the location the forecast is for. */
  label: string;
  coords: { lat: number; lon: number };
  presets: LocationPreset[];
  selectedPresetId: string | null;
  onSelectPreset: (preset: LocationPreset) => void;
  onSelectPlace: (place: Place) => void;
  onSelectDevicePosition: (lat: number, lon: number) => void;
}

/**
 * One control for every way of choosing a location: the button shows where the forecast
 * is for, and opens address search, "use my location" and the quick picks.
 */
export const LocationMenu: React.FC<LocationMenuProps> = ({
  t,
  lang,
  label,
  coords,
  presets,
  selectedPresetId,
  onSelectPreset,
  onSelectPlace,
  onSelectDevicePosition,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();

  // Close on a click outside or on Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Typing straight away suits a keyboard; on a touch screen it would cover the quick picks
  const focusSearch =
    typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;

  return (
    <div className="loc" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn loc-btn"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${t.changeLocation}: ${label}`}
        onClick={() => setOpen((o) => !o)}
      >
        <MapPin size={16} aria-hidden="true" />
        <span className="loc-name">{label}</span>
        <ChevronDown size={15} className="loc-caret" aria-hidden="true" />
      </button>

      {open && (
        <div className="loc-pop" id={panelId} role="group" aria-label={t.changeLocation}>
          <LocationSearch
            t={t}
            lang={lang}
            autoFocus={focusSearch}
            onSelectPlace={(place) => {
              onSelectPlace(place);
              setOpen(false);
            }}
            onSelectDevicePosition={(lat, lon) => {
              onSelectDevicePosition(lat, lon);
              setOpen(false);
            }}
          />

          <ul className="loc-list">
            {presets.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={selectedPresetId === p.id}
                  onClick={() => {
                    onSelectPreset(p);
                    setOpen(false);
                  }}
                >
                  {lang === "he" ? p.name_he : p.name_en}
                </button>
              </li>
            ))}
          </ul>

          <p className="loc-hint">{t.clickMapHint}</p>
          <p className="loc-coords num" dir="ltr">
            {coords.lat.toFixed(4)}°N, {coords.lon.toFixed(4)}°E
          </p>
        </div>
      )}
    </div>
  );
};
