import React from "react";
import { ChevronDown } from "lucide-react";
import { Translations } from "../i18n";

interface MethodologyProps {
  t: Translations;
}

/** "How it works", folded away until asked for. */
export const Methodology: React.FC<MethodologyProps> = ({ t }) => {
  return (
    <details className="how">
      <summary>
        <span>{t.howItWorksTitle}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <ol>
        {t.howItWorksSteps.map((step) => (
          <li key={step.title}>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </li>
        ))}
      </ol>
    </details>
  );
};
