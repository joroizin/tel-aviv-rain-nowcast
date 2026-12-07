import React, { useState } from "react";
import { LocateFixed, Search } from "lucide-react";
import { isInRadarCoverage } from "../engine/geo";
import { searchAddress, type Place } from "../geocode";
import { Translations } from "../i18n";
import { Language } from "../types";

interface LocationSearchProps {
  t: Translations;
  lang: Language;
  /** Called with a geocoded address. */
  onSelectPlace: (place: Place) => void;
  /** Called with the device's own position. */
  onSelectDevicePosition: (lat: number, lon: number) => void;
  /** Put the cursor in the search box as soon as it appears. */
  autoFocus?: boolean;
}

type Status =
  | "idle"
  | "searching"
  | "locating"
  | "searchNotFound"
  | "searchFailed"
  | "locationDenied"
  | "locationUnavailable"
  | "outsideCoverage";

const BUSY: Status[] = ["searching", "locating"];

/** Address search box plus a "use my location" button. */
export const LocationSearch: React.FC<LocationSearchProps> = ({
  t,
  lang,
  onSelectPlace,
  onSelectDevicePosition,
  autoFocus = false,
}) => {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const busy = BUSY.includes(status);
  const canLocate = typeof navigator !== "undefined" && "geolocation" in navigator;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !query.trim()) return;
    setStatus("searching");
    try {
      const place = await searchAddress(query, lang);
      if (place) {
        onSelectPlace(place);
        setStatus("idle");
      } else {
        setStatus("searchNotFound");
      }
    } catch {
      setStatus("searchFailed");
    }
  };

  const handleLocate = () => {
    if (busy) return;
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (isInRadarCoverage(coords.latitude, coords.longitude)) {
          onSelectDevicePosition(coords.latitude, coords.longitude);
          setStatus("idle");
        } else {
          setStatus("outsideCoverage");
        }
      },
      (error) => setStatus(error.code === error.PERMISSION_DENIED ? "locationDenied" : "locationUnavailable"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const message = status === "idle" ? "" : t[status];

  return (
    <form className="location-search" role="search" onSubmit={handleSubmit}>
      <div className="location-search-row">
        <label className="search-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!busy) setStatus("idle");
            }}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            autoComplete="street-address"
            autoFocus={autoFocus}
            enterKeyHint="search"
            maxLength={120}
          />
        </label>

        <button type="submit" className="btn btn-primary" disabled={busy || !query.trim()}>
          <span>{t.searchButton}</span>
        </button>

        {canLocate && (
          <button
            type="button"
            className="btn btn-icon"
            onClick={handleLocate}
            disabled={busy}
            title={t.useMyLocation}
            aria-label={t.useMyLocation}
          >
            <LocateFixed size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      <p className={`search-status ${busy ? "" : "error"}`} role="status" aria-live="polite" hidden={!message}>
        {message}
      </p>
    </form>
  );
};
