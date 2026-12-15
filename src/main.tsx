import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Route, Routes } from "react-router-dom";
import "antd/dist/reset.css";
import "./theme.css";
import "./i18n";
import { blockRussianFederation } from "./geo/blockRussia";
import App from "./App";
import { ThemeProvider } from "./store/theme";
import { ManualPricesProvider } from "./store/manualPrices";
import { AutoOptimizeProvider } from "./store/autoOptimize";
import { SaleFeesProvider } from "./store/saleFees";
import { CorpStockProvider } from "./store/corpStock";
import { MyStockProvider } from "./store/myStock";
import { SkillProfileProvider } from "./store/skillProfile";
import { FacilityProfileProvider } from "./store/facilityProfile";
import { SkillsPage } from "./pages/SkillsPage";
import { FacilityPage } from "./pages/FacilityPage";
import { CalculatorPage } from "./pages/CalculatorPage";
import { RatingPage } from "./pages/RatingPage";
import { CheapOrdersPage } from "./pages/CheapOrdersPage";
import { StockPage } from "./pages/StockPage";
import { PlexPage } from "./pages/PlexPage";
import { SkillsValuePage } from "./pages/SkillsValuePage";
import { BatchesPage } from "./pages/BatchesPage";

// Best-effort geo-block; runs in the background and never blocks rendering.
void blockRussianFederation();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ManualPricesProvider>
        <AutoOptimizeProvider>
          <CorpStockProvider>
            <MyStockProvider>
              <SaleFeesProvider>
                <SkillProfileProvider>
                  <FacilityProfileProvider>
                    <HashRouter>
                      <Routes>
                        <Route path="/" element={<App />}>
                          <Route index element={<CalculatorPage />} />
                          <Route path="rating" element={<RatingPage />} />
                          <Route path="cheap" element={<CheapOrdersPage />} />
                          <Route path="plex" element={<PlexPage />} />
                          <Route path="skills" element={<SkillsPage />} />
                          <Route path="skills-value" element={<SkillsValuePage />} />
                          <Route path="facility" element={<FacilityPage />} />
                          <Route path="stock" element={<StockPage />} />
                          <Route path="batches" element={<BatchesPage />} />
                          <Route path="batches/:id" element={<BatchesPage />} />
                        </Route>
                      </Routes>
                    </HashRouter>
                  </FacilityProfileProvider>
                </SkillProfileProvider>
              </SaleFeesProvider>
            </MyStockProvider>
          </CorpStockProvider>
        </AutoOptimizeProvider>
      </ManualPricesProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
