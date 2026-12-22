import {
  BankOutlined,
  ExperimentOutlined,
  InboxOutlined,
  RiseOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Badge, Button, Divider, Popover, Space, Switch, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { useAutoOptimize } from "../store/autoOptimize";
import { useManualPrices } from "../store/manualPrices";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ThemeControl } from "./ThemeControl";
import { ProfileField } from "./ProfileControl";

const { Text } = Typography;

/** Header gear "Advanced": rarely used pages (skills, structure, stock, skills value) and settings (language, theme, calculator
 *  auto-optimization, manual prices).
 *  A dot on the gear marks a non-default auto-optimization / manual prices. */
export function AdvancedControl({ label = false }: { label?: boolean }) {
  const { t } = useTranslation();
  const { manual, setManual } = useManualPrices();
  const { auto, setAuto } = useAutoOptimize();
  const changed = manual || !auto;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Its pages left the header menu: the gear lights up on them instead.
  const onPage = ["/skills", "/skills-value", "/facility", "/stock"].includes(pathname);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  const page = (path: string, icon: React.ReactNode, title: string) => (
    <Button
      block
      icon={icon}
      type={pathname === path ? "primary" : "default"}
      onClick={() => navigate(path)}
      style={{ justifyContent: "flex-start" }}
    >
      {title}
    </Button>
  );

  const row = (checked: boolean, onChange: (v: boolean) => void, title: React.ReactNode, hint: string) => (
    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
      <Switch size="small" checked={checked} onChange={onChange} style={{ marginTop: 3 }} />
      <Space direction="vertical" size={0}>
        <Text strong>{title}</Text>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {hint}
        </Text>
      </Space>
    </label>
  );

  const field = (title: string, control: React.ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <Text strong>{title}</Text>
      {control}
    </div>
  );

  const content = (
    <Space direction="vertical" size="middle" style={{ width: 300 }}>
      <Space direction="vertical" size={8} style={{ width: "100%" }}>
        {page("/skills", <ExperimentOutlined />, t("nav.skills"))}
        {page("/facility", <BankOutlined />, t("nav.facility"))}
        {page("/stock", <InboxOutlined />, t("nav.stock"))}
        {page("/skills-value", <RiseOutlined />, t("nav.skillsValue"))}
      </Space>
      <ProfileField kind="skills" />
      <ProfileField kind="stock" />
      <Divider style={{ margin: 0 }} />
      {field(t("lang.label"), <LanguageSwitcher />)}
      {field(t("theme.label"), <ThemeControl />)}
      <Divider style={{ margin: 0 }} />
      {row(
        auto,
        setAuto,
        <>
          <ThunderboltOutlined /> {t("calc.autoOptimize")}
        </>,
        t("calc.autoTooltip"),
      )}
      {row(manual, setManual, t("nav.manualPrices"), t("nav.manualPricesHint"))}
    </Space>
  );

  return (
    <Popover
      content={content}
      title={t("nav.advanced")}
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
    >
      <Button
        type="text"
        aria-label={t("nav.advanced")}
        style={{ color: "rgba(255,255,255,0.85)", paddingInline: label ? 0 : undefined }}
      >
        <Badge dot={changed} offset={[-2, 2]}>
          <SettingOutlined style={{ color: onPage ? "#1677ff" : "rgba(255,255,255,0.85)", fontSize: 16 }} />
        </Badge>
        {label && t("nav.advanced")}
      </Button>
    </Popover>
  );
}
