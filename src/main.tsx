import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Route, Routes } from "react-router-dom";
import "antd/dist/reset.css";
import "./i18n";
import { blockRussianFederation } from "./geo/blockRussia";
import App from "./App";
import { ManualPricesProvider } from "./store/manualPrices";
import { SaleFeesProvider } from "./store/saleFees";
import { SkillProfileProvider } from "./store/skillProfile";
import { SkillsPage } from "./pages/SkillsPage";
import { CalculatorPage } from "./pages/CalculatorPage";
import { RatingPage } from "./pages/RatingPage";
import { CheapOrdersPage } from "./pages/CheapOrdersPage";

// Best-effort geo-block; runs in the background and never blocks rendering.
void blockRussianFederation();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ManualPricesProvider>
    <SaleFeesProvider>
    <SkillProfileProvider>
    <HashRouter>
      <Routes>
        <Route path="/" element={<App />}>
          <Route index element={<CalculatorPage />} />
          <Route path="rating" element={<RatingPage />} />
          <Route path="cheap" element={<CheapOrdersPage />} />
          <Route path="skills" element={<SkillsPage />} />
        </Route>
      </Routes>
    </HashRouter>
    </SkillProfileProvider>
    </SaleFeesProvider>
    </ManualPricesProvider>
  </React.StrictMode>,
);
