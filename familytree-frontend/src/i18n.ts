import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";
import { en } from "./locales/en";
import { pl } from "./locales/pl";

export const LANGUAGES = [
  { code: "en", label: "EN", name: "English" },
  { code: "pl", label: "PL", name: "Polski" },
] as const;

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      pl: { translation: pl },
    },
    fallbackLng: "en",
    supportedLngs: LANGUAGES.map((language) => language.code),
    // "pl-PL" from the browser is treated as "pl".
    load: "languageOnly",
    // React already escapes rendered text.
    interpolation: { escapeValue: false },
    // A language picked with the switcher is remembered; otherwise use the browser's language.
    detection: {
      order: ["localStorage", "navigator"],
      lookupLocalStorage: "family-tree-language",
      caches: ["localStorage"],
    },
  });

function syncDocumentLanguage(language: string | undefined) {
  document.documentElement.lang = (language ?? "en").split("-")[0];
}
syncDocumentLanguage(i18n.resolvedLanguage);
i18n.on("languageChanged", syncDocumentLanguage);

export default i18n;
