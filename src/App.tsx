import { useEffect } from "react";
import { ConfigProvider, Layout, Menu, Switch, Tooltip, Typography, theme } from "antd";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { antdLocaleFor } from "./i18n/languages";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { LanguagePrompt } from "./components/LanguagePrompt";
import { FeedbackButton } from "./components/FeedbackButton";
import { SaleFeesControl } from "./components/SaleFeesControl";
import { useManualPrices } from "./store/manualPrices";

const { Header, Content } = Layout;
const { Title } = Typography;

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { manual, setManual } = useManualPrices();

  useEffect(() => {
    document.title = `EVE Echoes — ${t("nav.calculator")}`;
  }, [t, i18n.language]);

  return (
    <ConfigProvider
      locale={antdLocaleFor(i18n.language)}
      theme={{
        algorithm: theme.defaultAlgorithm,
        components: {
          Card: { bodyPadding: 16, bodyPaddingSM: 12, headerPaddingSM: 12 },
          Table: {
            cellPaddingBlockSM: 4,
            cellPaddingInlineSM: 8,
            headerBg: "rgba(0,0,0,0.02)",
          },
          Statistic: { contentFontSize: 22 },
          Collapse: { contentPadding: "12px 16px" },
        },
      }}
    >
      <LanguagePrompt />
      <Layout style={{ minHeight: "100vh" }}>
        <Header style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <Title level={4} style={{ color: "#fff", margin: 0, whiteSpace: "nowrap" }}>
            EVE Echoes
          </Title>
          <Menu
            theme="dark"
            mode="horizontal"
            selectedKeys={[location.pathname === "/rating" ? "/rating" : "/"]}
            onClick={(e) => navigate(e.key)}
            items={[
              { key: "/", label: t("nav.calculator") },
              { key: "/rating", label: t("nav.rating") },
            ]}
            style={{ flex: 1, minWidth: 0 }}
          />
          <Tooltip title={t("nav.manualPricesHint")}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "rgba(255,255,255,0.85)", whiteSpace: "nowrap", cursor: "pointer" }}>
              <Switch size="small" checked={manual} onChange={setManual} />
              {t("nav.manualPrices")}
            </label>
          </Tooltip>
          <SaleFeesControl />
          <LanguageSwitcher />
        </Header>
        <Content style={{ padding: 16, width: "100%" }}>
          <Outlet />
        </Content>
        <FeedbackButton />
      </Layout>
    </ConfigProvider>
  );
}
