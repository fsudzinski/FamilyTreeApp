import { useTranslation } from "react-i18next";
import { LANGUAGES } from "../i18n";

/** Small EN | PL toggle. The choice is remembered in this browser. */
export default function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const current = i18n.resolvedLanguage;

  return (
    <div className={`language-switcher ${className}`.trim()} role="group" aria-label={t("common.language")}>
      {LANGUAGES.map((language) => (
        <button
          key={language.code}
          type="button"
          lang={language.code}
          title={language.name}
          aria-pressed={current === language.code}
          onClick={() => void i18n.changeLanguage(language.code)}
        >
          {language.label}
        </button>
      ))}
    </div>
  );
}
