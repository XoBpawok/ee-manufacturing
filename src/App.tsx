import { useEffect, useState } from "react";
import { Button, ConfigProvider, Drawer, Grid, Layout, Menu, Space, Switch, Tooltip, Typography, theme } from "antd";
import {
  BankOutlined,
  CalculatorOutlined,
  CloseOutlined,
  DollarOutlined,
  ExperimentOutlined,
  FallOutlined,
  InboxOutlined,
  MenuOutlined,
  TrophyOutlined,
} from "@ant-design/icons";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { antdLocaleFor } from "./i18n/languages";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { LanguagePrompt } from "./components/LanguagePrompt";
import { FeedbackButton } from "./components/FeedbackButton";
import { SaleFeesControl } from "./components/SaleFeesControl";
import { CorpStockControl } from "./components/CorpStockControl";
import { MyStockControl } from "./components/MyStockControl";
import { ThemeControl } from "./components/ThemeControl";
import { useManualPrices } from "./store/manualPrices";
import { useTheme } from "./store/theme";

const { Header, Content } = Layout;
const { Title } = Typography;

const NAV_HEIGHT = 56;

function navKey(pathname: string): string {
  return pathname === "/rating" ||
    pathname === "/cheap" ||
    pathname === "/plex" ||
    pathname === "/skills" ||
    pathname === "/facility" ||
    pathname === "/stock"
    ? pathname
    : "/";
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { manual, setManual } = useManualPrices();
  const { dark } = useTheme();
  const screens = Grid.useBreakpoint();
  // Before the first measurement every breakpoint is undefined: assume desktop.
  const mobile = screens.md === false;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const selected = navKey(location.pathname);
  useEffect(() => setSettingsOpen(false), [location.pathname]);
  const navItems = [
    { key: "/", icon: <CalculatorOutlined />, label: t("nav.calculator") },
    { key: "/rating", icon: <TrophyOutlined />, label: t("nav.rating") },
    { key: "/cheap", icon: <FallOutlined />, label: t("nav.cheap") },
    { key: "/plex", icon: <DollarOutlined />, label: t("nav.plex") },
    { key: "/skills", icon: <ExperimentOutlined />, label: t("nav.skills") },
    { key: "/facility", icon: <BankOutlined />, label: t("nav.facility") },
    { key: "/stock", icon: <InboxOutlined />, label: t("nav.stock") },
  ];
  const manualSwitch = (
    <Tooltip title={t("nav.manualPricesHint")}>
      <label
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          color: "rgba(255,255,255,0.85)",
          whiteSpace: "nowrap",
          cursor: "pointer",
        }}
      >
        <Switch size="small" checked={manual} onChange={setManual} />
        {t("nav.manualPrices")}
      </label>
    </Tooltip>
  );

  useEffect(() => {
    document.title = `EVE Echoes — ${t("nav.calculator")}`;
  }, [t, i18n.language]);

  return (
    <ConfigProvider
      locale={antdLocaleFor(i18n.language)}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        components: {
          Card: { bodyPadding: 16, bodyPaddingSM: 12, headerPaddingSM: 12 },
          Table: {
            cellPaddingBlockSM: 4,
            cellPaddingInlineSM: 8,
            headerBg: dark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.02)",
          },
          Statistic: { contentFontSize: 22 },
          Collapse: { contentPadding: "12px 16px" },
        },
      }}
    >
      <LanguagePrompt />
      <Layout style={{ minHeight: "100vh" }}>
        <Header
          style={{
            display: "flex",
            alignItems: "center",
            gap: mobile ? 12 : 16,
            paddingInline: mobile ? 16 : 24,
            position: mobile ? "sticky" : undefined,
            top: 0,
            zIndex: 10,
          }}
        >
          <Title level={4} style={{ color: "#fff", margin: 0, whiteSpace: "nowrap", flex: mobile ? 1 : undefined }}>
            EVE Echoes
          </Title>
          {mobile ? (
            <Button
              type="text"
              aria-label={t("nav.settings")}
              icon={<MenuOutlined style={{ color: "#fff", fontSize: 18 }} />}
              onClick={() => setSettingsOpen(true)}
            />
          ) : (
            <>
              <Menu
                theme="dark"
                mode="horizontal"
                selectedKeys={[selected]}
                onClick={(e) => navigate(e.key)}
                items={navItems}
                style={{ flex: 1, minWidth: 0 }}
              />
              {manualSwitch}
              <CorpStockControl />
              <MyStockControl />
              <SaleFeesControl />
              <LanguageSwitcher />
              <ThemeControl />
            </>
          )}
        </Header>
        <Content style={{ padding: mobile ? 8 : 16, paddingBottom: mobile ? NAV_HEIGHT + 16 : 16, width: "100%" }}>
          <Outlet />
        </Content>
        {mobile && (
          <>
            <nav
              style={{
                position: "fixed",
                insetInline: 0,
                bottom: 0,
                height: NAV_HEIGHT,
                paddingBottom: "env(safe-area-inset-bottom)",
                boxSizing: "content-box",
                display: "flex",
                background: "#001529",
                zIndex: 100,
                boxShadow: "0 -2px 8px rgba(0,0,0,0.15)",
              }}
            >
              {navItems.map((it) => {
                const active = it.key === selected;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => navigate(it.key)}
                    style={{
                      flex: 1,
                      minWidth: 0, // shrink below the label: with 7 tabs they no longer fit a phone
                      border: 0,
                      background: "transparent",
                      color: active ? "#1677ff" : "rgba(255,255,255,0.75)",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 2,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ fontSize: 20, lineHeight: 1 }}>{it.icon}</span>
                    <span
                      style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}
                    >
                      {it.label}
                    </span>
                  </button>
                );
              })}
            </nav>
            <Drawer
              open={settingsOpen}
              onClose={() => setSettingsOpen(false)}
              title={<span style={{ color: "#fff" }}>{t("nav.settings")}</span>}
              closeIcon={<CloseOutlined style={{ color: "#fff" }} />}
              placement="right"
              width="min(320px, 85vw)"
              styles={{
                header: { background: "#001529", borderBottom: "1px solid rgba(255,255,255,0.12)" },
                body: { background: "#001529" },
              }}
            >
              <Space direction="vertical" size="large">
                {manualSwitch}
                <CorpStockControl />
                <MyStockControl />
                <SaleFeesControl />
                <LanguageSwitcher />
                <ThemeControl />
              </Space>
            </Drawer>
          </>
        )}
        <FeedbackButton />
      </Layout>
    </ConfigProvider>
  );
}
