import { IntensityCategory, Language } from "./types";

export interface Translations {
  appTitle: string;
  liveBadge: string;
  refresh: string;
  refreshing: string;
  customPin: string;
  changeLocation: string;
  searchPlaceholder: string;
  searchButton: string;
  useMyLocation: string;
  myLocation: string;
  searching: string;
  locating: string;
  searchNotFound: string;
  searchFailed: string;
  locationDenied: string;
  locationUnavailable: string;
  outsideCoverage: string;
  clickMapHint: string;
  latestScan: string;
  minAgo: (m: number) => string;
  justNow: string;
  statusHeadlines: {
    dry: () => string;
    possible_showers: (maxProb: number) => string;
    rain_starting: (mins: number) => string;
    raining_stopping: (mins: number) => string;
    raining_continuing: () => string;
  };
  statusSubtitles: {
    dry: () => string;
    possible_showers: (peakTime: string, peakMmh: number) => string;
    rain_starting: (peakTime: string, maxProb: number, peakMmh: number) => string;
    raining_stopping: (currMmh: number) => string;
    raining_continuing: (peakTime: string, peakMmh: number) => string;
  };
  kpiRightNow: string;
  kpiPeak30m: string;
  kpiStormMotion: string;
  kpiAccumulation: string;
  calmOrDry: string;
  movingToward: (dir: string) => string;
  comingFrom: (dir: string) => string;
  kmh: string;
  mmh: string;
  mm: string;
  timelineTitle: string;
  viewChart: string;
  viewTable: string;
  nowLabel: string;
  minuteOffset: (m: number) => string;
  rainProbability: string;
  expectedIntensity: string;
  peakPotential: string;
  colTime: string;
  colIn: string;
  colProb: string;
  colIntensity: string;
  colCategory: string;
  categories: Record<IntensityCategory, string>;
  mapTitle: string;
  observedBadge: string;
  forecastBadge: string;
  play: string;
  pause: string;
  prevFrame: string;
  nextFrame: string;
  jumpNow: string;
  showTrack: string;
  darkMap: string;
  lightMap: string;
  legendTitle: string;
  incomingPathLabel: string;
  howItWorksTitle: string;
  howItWorksSteps: { title: string; body: string }[];
  errorTitle: string;
  retry: string;
  loadingRadar: string;
  sourceFooter: string;
  sourceCode: string;
}

export const TRANSLATIONS: Record<Language, Translations> = {
  en: {
    appTitle: "Tel Aviv Rain Nowcast",
    liveBadge: "LIVE IMS RADAR",
    refresh: "Refresh",
    refreshing: "Updating…",
    customPin: "Custom Map Pin",
    changeLocation: "Change location",
    searchPlaceholder: "Search an address or place",
    searchButton: "Search",
    useMyLocation: "Use my location",
    myLocation: "My location",
    searching: "Searching…",
    locating: "Finding your location…",
    searchNotFound: "No match found inside radar coverage. Try adding the city name.",
    searchFailed: "Address search is unavailable right now. Try again in a moment.",
    locationDenied: "Location access is blocked. Allow it in your browser settings, or search for an address.",
    locationUnavailable: "Couldn't get your location. Try again, or search for an address.",
    outsideCoverage: "That location is outside IMS radar coverage.",
    clickMapHint: "Click anywhere on the map or pick a Tel Aviv spot",
    latestScan: "Latest IMS scan",
    minAgo: (m) => `${Math.round(m)}m ago`,
    justNow: "just now",
    statusHeadlines: {
      dry: () => "Dry for the next 30 minutes",
      possible_showers: (maxProb) => `Slight chance of light rain (up to ${maxProb}%)`,
      rain_starting: (mins) =>
        mins <= 1
          ? "Rain starting any minute now"
          : `Rain likely starting in ${mins} min`,
      raining_stopping: (mins) =>
        mins <= 1
          ? "Raining now — clearing shortly"
          : `Raining now — easing in ~${mins} min`,
      raining_continuing: () => "Raining now — continuing for the next 30 min",
    },
    statusSubtitles: {
      dry: () => "No incoming precipitation detected along the 30-minute upstream path.",
      possible_showers: (peakTime, peakMmh) =>
        `Passing echoes nearby around ${peakTime} (est. ${peakMmh.toFixed(1)} mm/h).`,
      rain_starting: (peakTime, maxProb, peakMmh) =>
        `Peak risk ${maxProb}% around ${peakTime} (~${peakMmh.toFixed(1)} mm/h).`,
      raining_stopping: (currMmh) =>
        `Current intensity ~${currMmh.toFixed(1)} mm/h based on latest radar advection.`,
      raining_continuing: (peakTime, peakMmh) =>
        `Heaviest period expected around ${peakTime} (~${peakMmh.toFixed(1)} mm/h).`,
    },
    kpiRightNow: "Right Now",
    kpiPeak30m: "Peak (Next 30m)",
    kpiStormMotion: "Storm Motion",
    kpiAccumulation: "Est. 30m Rain",
    calmOrDry: "No tracked motion",
    movingToward: (dir) => `Heading ${dir}`,
    comingFrom: (dir) => `From ${dir}`,
    kmh: "km/h",
    mmh: "mm/h",
    mm: "mm",
    timelineTitle: "Minute-by-Minute Rain Probability",
    viewChart: "Chart",
    viewTable: "Table",
    nowLabel: "Now",
    minuteOffset: (m) => (m === 0 ? "Now" : `+${m} min`),
    rainProbability: "Rain Probability",
    expectedIntensity: "Expected Rate",
    peakPotential: "Core Potential",
    colTime: "Time",
    colIn: "Lead",
    colProb: "Chance",
    colIntensity: "Rate",
    colCategory: "Intensity",
    categories: {
      none: "Dry",
      drizzle: "Drizzle",
      light: "Light Rain",
      moderate: "Moderate Rain",
      heavy: "Heavy Rain",
      intense: "Intense Downpour",
    },
    mapTitle: "Live Radar & 30-Min Predicted Storm Path",
    observedBadge: "OBSERVED",
    forecastBadge: "FORECAST",
    play: "Play",
    pause: "Pause",
    prevFrame: "Previous frame",
    nextFrame: "Next frame",
    jumpNow: "Now",
    showTrack: "Storm path",
    darkMap: "Dark",
    lightMap: "Light",
    legendTitle: "Rain Rate (mm/h)",
    incomingPathLabel: "30-min upstream rain path",
    howItWorksTitle: "How the 30-minute radar nowcast works",
    howItWorksSteps: [
      {
        title: "1. Direct IMS GIS Radar Feed",
        body: "Fetches official 940×940 transparent PNG radar scans (~0.6 km/px) directly from ims.gov.il every 5 minutes, projected in exact EPSG:3857 Web Mercator.",
      },
      {
        title: "2. Continuous Color-to-Rain Decoding",
        body: "Maps every opaque radar pixel along IMS's 16-stop colorbar polyline to recover physical rainfall rate (0.1–200 mm/h) while filtering 1-pixel ground clutter.",
      },
      {
        title: "3. Hybrid Optical Flow Tracking",
        body: "Computes dense multi-scale Farnebäck optical flow fused with global phase correlation across the latest 6–7 frames (~30 min) to track storm speed, direction, and motion variance.",
      },
      {
        title: "4. Probabilistic Semi-Lagrangian Ensemble",
        body: "Advects the latest radar field minute-by-minute (+1 to +30 min) using 25 velocity-perturbed trajectories and lead-time-growing spatial diffusion σ(t) to calibrate rain probability.",
      },
    ],
    errorTitle: "Could not load live IMS radar",
    retry: "Try again",
    loadingRadar: "Analyzing live IMS radar frames…",
    sourceFooter: "Radar data: Israel Meteorological Service (ims.gov.il) · Optical-flow probabilistic nowcast",
    sourceCode: "Source code on GitHub",
  },
  he: {
    appTitle: "תחזית גשם לדקה · תל אביב",
    liveBadge: "מכ״ם שמ״ט חי",
    refresh: "רענון",
    refreshing: "מעדכן…",
    customPin: "מיקום מותאם במפה",
    changeLocation: "שינוי מיקום",
    searchPlaceholder: "חיפוש כתובת או מקום",
    searchButton: "חיפוש",
    useMyLocation: "המיקום שלי",
    myLocation: "המיקום שלי",
    searching: "מחפש…",
    locating: "מאתר את המיקום שלכם…",
    searchNotFound: "לא נמצאה התאמה בתחום כיסוי המכ״ם. נסו להוסיף את שם היישוב.",
    searchFailed: "חיפוש הכתובות אינו זמין כרגע. נסו שוב בעוד רגע.",
    locationDenied: "הגישה למיקום חסומה. אפשרו אותה בהגדרות הדפדפן, או חפשו כתובת.",
    locationUnavailable: "לא הצלחנו לאתר את המיקום שלכם. נסו שוב, או חפשו כתובת.",
    outsideCoverage: "המיקום נמצא מחוץ לתחום כיסוי המכ״ם של השירות המטאורולוגי.",
    clickMapHint: "לחצו על כל נקודה במפה או בחרו אזור בתל אביב",
    latestScan: "סריקת מכ״ם אחרונה",
    minAgo: (m) => `לפני ${Math.round(m)} דק׳`,
    justNow: "עכשיו",
    statusHeadlines: {
      dry: () => "יבש ב-30 הדקות הקרובות",
      possible_showers: (maxProb) => `סיכוי נמוך לטפטוף או גשם קל (עד ${maxProb}%)`,
      rain_starting: (mins) =>
        mins <= 1
          ? "גשם צפוי להתחיל ממש עכשיו"
          : `גשם צפוי להתחיל בעוד ${mins} דקות`,
      raining_stopping: (mins) =>
        mins <= 1
          ? "יורד גשם כעת — צפוי להיחלש בקרוב"
          : `יורד גשם כעת — צפוי להיפסק בעוד כ-${mins} דק׳`,
      raining_continuing: () => "יורד גשם כעת — יימשך ב-30 הדקות הקרובות",
    },
    statusSubtitles: {
      dry: () => "לא זוהו ענני גשם נעים לכיוון הנקודה בטווח 30 הדקות הקרובות.",
      possible_showers: (peakTime, peakMmh) =>
        `עננות ממטירה בקרבת מקום סביב ${peakTime} (כ-${peakMmh.toFixed(1)} מ״מ/שעה).`,
      rain_starting: (peakTime, maxProb, peakMmh) =>
        `שיא ההסתברות (${maxProb}%) סביב ${peakTime} (~${peakMmh.toFixed(1)} מ״מ/שעה).`,
      raining_stopping: (currMmh) =>
        `עוצמה נוכחית משוערת כ-${currMmh.toFixed(1)} מ״מ/שעה לפי תנועת המכ״ם.`,
      raining_continuing: (peakTime, peakMmh) =>
        `השיא צפוי סביב ${peakTime} (~${peakMmh.toFixed(1)} מ״מ/שעה).`,
    },
    kpiRightNow: "עכשיו",
    kpiPeak30m: "שיא ב-30 הדק׳",
    kpiStormMotion: "תנועת עננים",
    kpiAccumulation: "צפי ל-30 דק׳",
    calmOrDry: "ללא תנועת גשם",
    movingToward: (dir) => `נעים לכיוון ${dir}`,
    comingFrom: (dir) => `מכיוון ${dir}`,
    kmh: "קמ״ש",
    mmh: "מ״מ/שעה",
    mm: "מ״מ",
    timelineTitle: "הסתברות לגשם דקה אחר דקה",
    viewChart: "גרף",
    viewTable: "טבלה",
    nowLabel: "עכשיו",
    minuteOffset: (m) => (m === 0 ? "עכשיו" : `בעוד ${m} דק׳`),
    rainProbability: "הסתברות לגשם",
    expectedIntensity: "עוצמה צפויה",
    peakPotential: "פוטנציאל שיא",
    colTime: "שעה",
    colIn: "בעוד",
    colProb: "סיכוי",
    colIntensity: "עוצמה",
    colCategory: "סיווג",
    categories: {
      none: "יבש",
      drizzle: "טפטוף",
      light: "גשם קל",
      moderate: "גשם בינוני",
      heavy: "גשם כבד",
      intense: "ממטרים עזים",
    },
    mapTitle: "מכ״ם חי ומסלול גשם חזוי ל-30 דקות",
    observedBadge: "נצפה",
    forecastBadge: "תחזית",
    play: "נגן",
    pause: "השהה",
    prevFrame: "פריים קודם",
    nextFrame: "פריים הבא",
    jumpNow: "עכשיו",
    showTrack: "מסלול סופה",
    darkMap: "כהה",
    lightMap: "בהיר",
    legendTitle: "עוצמת גשם (מ״מ/שעה)",
    incomingPathLabel: "מסלול הגעת גשם (30 דק׳)",
    howItWorksTitle: "איך עובדת תחזית המכ״ם ל-30 הדקות הקרובות",
    howItWorksSteps: [
      {
        title: "1. נתוני מכ״ם רשמיים מהשמ״ט",
        body: "שליפת תמונות PNG שקופות (940×940, כ-600 מטר לפיקסל) ישירות מאתר השירות המטאורולוגי (ims.gov.il) כל 5 דקות בהטלת EPSG:3857 מדויקת.",
      },
      {
        title: "2. פענוח רציף של עוצמת הגשם",
        body: "המרת צבעי המכ״ם לפי סקאלת 16 הדרגות הרשמית של השמ״ט לעוצמת גשם פיזיקלית (0.1–200 מ״מ/שעה) תוך סינון רעשי קרקע נקודתיים.",
      },
      {
        title: "3. מעקב תנועה בזרימה אופטית",
        body: "חישוב שדה מהירות עננים באמצעות Optical Flow (Farnebäck) משולב Phase Correlation על 6–7 הסריקות האחרונות למדידת מהירות, כיוון ואי-ודאות.",
      },
      {
        title: "4. אנסמבל הסתברותי ל-30 דקות",
        body: "הסעת שדה הגשם דקה אחר דקה (+1 עד +30 דק׳) ב-25 מסלולים מופרעים עם פיזור מרחבי גדל σ(t) לחישוב הסתברות הגשם המדויקת.",
      },
    ],
    errorTitle: "לא ניתן לטעון את מכ״ם השמ״ט",
    retry: "נסו שוב",
    loadingRadar: "מנתח את תמונות מכ״ם השמ״ט…",
    sourceFooter: "מקור נתונים: השירות המטאורולוגי הישראלי (ims.gov.il) · חיזוי הסתברותי בזרימה אופטית",
    sourceCode: "קוד המקור ב-GitHub",
  },
};
