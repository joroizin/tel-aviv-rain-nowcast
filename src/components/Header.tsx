import React from "react";
import { RefreshCw } from "lucide-react";
import { Translations } from "../i18n";
import { Language } from "../types";

interface HeaderProps {
  t: Translations;
  lang: Language;
  onChangeLang: (lang: Language) => void;
  onRefresh: () => void;
  refreshing: boolean;
  latestScanTime?: string;
  /** The location menu, placed between the refresh button and the language switch. */
  children?: React.ReactNode;
}

/** The blue bar: app name, radar status, refresh, location and language. */
export const Header: React.FC<HeaderProps> = ({
  t,
  lang,
  onChangeLang,
  onRefresh,
  refreshing,
  latestScanTime,
  children,
}) => {
  return (
    <header className="bar">
      <h1 className="bar-title">{t.appTitle}</h1>
      <span className="bar-space" />

      {/* Claimed only once a radar scan has actually arrived */}
      {latestScanTime && (
        <span className="live">
          <span className="live-dot" />
          <span className="live-label">{t.liveBadge}</span>
          <span className="num">{latestScanTime}</span>
        </span>
      )}

      <button
        type="button"
        className="btn btn-icon"
        onClick={onRefresh}
        disabled={refreshing}
        title={refreshing ? t.refreshing : t.refresh}
        aria-label={refreshing ? t.refreshing : t.refresh}
      >
        <RefreshCw size={16} className={refreshing ? "spin" : undefined} aria-hidden="true" />
      </button>

      {children}

      <div className="seg lang-toggle" role="group" aria-label="Language">
        <button type="button" aria-pressed={lang === "en"} onClick={() => onChangeLang("en")}>
          EN
        </button>
        <button
          type="button"
          lang="he"
          aria-pressed={lang === "he"}
          onClick={() => onChangeLang("he")}
        >
          עברית
        </button>
      </div>
    </header>
  );
};
