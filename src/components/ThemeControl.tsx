import { Dropdown, Button } from "antd";
import { BulbOutlined, DownOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { useTheme, type ThemeMode } from "../store/theme";

const MODES: ThemeMode[] = ["system", "light", "dark"];

/** Header switch: system (default) / light / dark. */
export function ThemeControl() {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        selectable: true,
        selectedKeys: [mode],
        items: MODES.map((m) => ({ key: m, label: t(`theme.${m}`) })),
        onClick: ({ key }) => setMode(key as ThemeMode),
      }}
    >
      <Button type="text" aria-label={t("theme.label")} style={{ color: "#fff" }}>
        <BulbOutlined />
        {t(`theme.${mode}`)}
        <DownOutlined style={{ fontSize: 10 }} />
      </Button>
    </Dropdown>
  );
}
