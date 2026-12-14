import { Select } from "antd";
import { useTranslation } from "react-i18next";
import { LANGUAGES } from "../i18n/languages";
import { Flag } from "./Flag";

/** Language picker (lives in the header's "Advanced" popover). */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const current = LANGUAGES.find((l) => l.code === i18n.language) ?? LANGUAGES[0];
  return (
    <Select
      aria-label={t("lang.label")}
      value={current.code}
      onChange={(code) => void i18n.changeLanguage(code)}
      style={{ width: 170 }}
      options={LANGUAGES.map((l) => ({
        value: l.code,
        label: (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Flag countryCode={l.countryCode} title={l.nativeName} />
            {l.nativeName}
          </span>
        ),
      }))}
    />
  );
}
