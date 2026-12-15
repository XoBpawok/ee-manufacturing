import { useState } from "react";
import { Button, Tooltip, message } from "antd";
import { SaveOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { batchesConfigured, createBatch } from "../api/batches";
import { snapshotBatch } from "../domain/batchSnapshot";
import type { Books } from "../domain/orderbook";
import type { BuildNode, TreeSummary } from "../domain/tree";

interface Props {
  tree: BuildNode | null;
  summary: TreeSummary | null;
  books: Books;
  priceOverrides: Map<number, number>;
  itemId: number;
  ordersPending: number;
}

/** "Save as batch": snapshots the calculation's costs into a production batch and opens it. */
export function SaveBatchButton({ tree, summary, books, priceOverrides, itemId, ordersPending }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!batchesConfigured() || !tree || !summary?.feasible) return null;
  const waiting = ordersPending > 0;
  const save = async () => {
    setBusy(true);
    try {
      const batch = snapshotBatch({ tree, summary, books, priceOverrides, itemId, name: tree.name, now: new Date() });
      const row = await createBatch(batch);
      navigate(`/batches/${row.id}`);
    } catch (e) {
      message.error(t("batches.save.error", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tooltip title={waiting ? t("batches.save.waitOrders") : t("batches.save.hint")}>
      <Button icon={<SaveOutlined />} loading={busy} disabled={waiting} onClick={() => void save()}>
        {t("batches.save.button")}
      </Button>
    </Tooltip>
  );
}
