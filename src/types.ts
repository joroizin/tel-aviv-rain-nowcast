export type Language = "en" | "he";

export type IntensityCategory =
  | "none"
  | "drizzle"
  | "light"
  | "moderate"
  | "heavy"
  | "intense";

export interface LocationPreset {
  id: string;
  name_en: string;
  name_he: string;
  lat: number;
  lon: number;
}

export interface ColorbarStop {
  mmh: number;
  hex: string;
  rgb: [number, number, number];
}

export interface AppConfigResponse {
  default_location: LocationPreset;
  presets: LocationPreset[];
  colorbar: ColorbarStop[];
  bounds: Record<string, [[number, number], [number, number]]>;
  horizon_minutes: number;
}

export interface MinuteForecast {
  minute_offset: number;
  time_iso: string;
  time_hhmm: string;
  probability: number;
  prob_moderate: number;
  prob_heavy: number;
  expected_mmh: number;
  peak_mmh: number;
  intensity_category: IntensityCategory;
}

export interface StormMotion {
  detected: boolean;
  speed_kmh: number;
  moving_to_deg: number;
  moving_to_en: string;
  moving_to_he: string;
  coming_from_deg: number;
  coming_from_en: string;
  coming_from_he: string;
}

export interface ForecastSummary {
  status_code:
    | "dry"
    | "possible_showers"
    | "rain_starting"
    | "raining_stopping"
    | "raining_continuing";
  current_probability: number;
  current_mmh: number;
  max_probability: number;
  peak_minute: number;
  peak_time_hhmm: string;
  peak_expected_mmh: number;
  rain_starts_in_min: number | null;
  rain_stops_in_min: number | null;
  expected_total_mm_30m: number;
}

export interface TrackPoint {
  minute: number;
  lat: number;
  lon: number;
}

export interface RadarFrameInfo {
  id: string;
  kind: "observed" | "forecast";
  lead_minutes: number;
  timestamp_iso: string;
  time_hhmm: string;
  url: string;
}

export interface NowcastResponse {
  location: {
    lat: number;
    lon: number;
    pixel_x: number;
    pixel_y: number;
  };
  meta: {
    source: string;
    product: string;
    generated_at_iso: string;
    latest_radar_time_iso: string;
    radar_lag_minutes: number;
    cadence_minutes: number;
    frames_analyzed: number;
    has_active_rain: boolean;
    bounds: [[number, number], [number, number]];
    image_size: [number, number];
  };
  storm_motion: StormMotion;
  summary: ForecastSummary;
  minutes: MinuteForecast[];
  upstream_track: TrackPoint[];
  downstream_track: TrackPoint[];
  radar_frames: RadarFrameInfo[];
}
