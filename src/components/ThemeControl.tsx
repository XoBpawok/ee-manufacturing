import { Segmented } from "antd";
import { useTranslation } from "react-i18next";
import { useTheme, type ThemeMode } from "../store/theme";

const MODES: ThemeMode[] = ["system", "light", "dark"];

/** Theme: system (default) / light / dark (lives in the header's "Advanced" popover). */
export function ThemeControl() {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();
  return (
    <Segmented
      aria-label={t("theme.label")}
      value={mode}
      onChange={(v) => setMode(v as ThemeMode)}
      options={MODES.map((m) => ({ value: m, label: t(`theme.${m}`) }))}
    />
  );
}
