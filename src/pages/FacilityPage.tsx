import { useEffect, useState } from "react";
import { Alert, Button, Spin } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { loadGameData } from "../api/client";
import type { Facilities } from "../api/types";
import { typicalPassRates, type FacilityChannel } from "../domain/facility";
import { FacilityCard } from "../components/FacilityCard";

/** Where the player builds: structure, its modules and corp tech (saved in this browser). */
export function FacilityPage() {
  const { t } = useTranslation();
  const [facilities, setFacilities] = useState<Facilities | undefined | null>(null);
  const [rates, setRates] = useState<Partial<Record<FacilityChannel, number>>>({});
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setError(null);
    loadGameData(reloadKey > 0)
      .then((d) => {
        if (!active) return;
        setFacilities(d.facilities);
        setRates(typicalPassRates(d));
      })
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message={t("common.loadErrorTitle")}
        description={error}
        action={
          <Button onClick={() => setReloadKey((k) => k + 1)} icon={<ReloadOutlined />}>
            {t("common.retry")}
          </Button>
        }
      />
    );
  }
  if (facilities === null) {
    return (
      <div style={{ textAlign: "center", padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }
  return <FacilityCard facilities={facilities} typicalPassRate={rates} />;
}
