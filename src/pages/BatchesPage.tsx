import { useMemo, useState } from "react";
import dayjs from "dayjs";
import { Alert, Button, Segmented, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { batchesConfigured, type BatchRow } from "../api/batches";
import { batchDates, batchTotals, type BatchStatus, type BatchTotals } from "../domain/batches";
import { formatQuantity } from "../domain/format";
import { isk, profitColor } from "../components/batchFormat";
import { useSaleFees } from "../store/saleFees";
import { useBatchList, useBatchSellPrices } from "../store/useBatches";
import { BatchCard } from "../components/BatchCard";

const { Title, Text } = Typography;

type Row = BatchRow & { totals: BatchTotals };

export function BatchesPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  if (!batchesConfigured()) return <Alert type="warning" showIcon message={t("batches.notConfigured")} />;
  return id ? <BatchCard id={id} /> : <BatchList />;
}

function BatchList() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { fees } = useSaleFees();
  const { rows, loading, error, reload } = useBatchList();
  const [status, setStatus] = useState<BatchStatus | "all">("all");
  const { prices } = useBatchSellPrices(useMemo(() => rows.map((r) => r.batch.itemId), [rows]));

  const data: Row[] = useMemo(
    () =>
      rows
        .map((r) => ({ ...r, totals: batchTotals(r.batch, prices.get(r.batch.itemId) ?? null, fees) }))
        .filter((r) => status === "all" || r.totals.status === status),
    [rows, prices, fees, status],
  );

  const columns: ColumnsType<Row> = [
    { title: t("batches.col.product"), key: "product", render: (_, r) => r.batch.name },
    {
      title: t("batches.col.date"),
      key: "date",
      render: (_, r) => new Date(r.batch.createdAt || r.createdAt).toLocaleDateString(),
    },
    {
      title: t("batches.col.closed"),
      key: "closed",
      render: (_, r) => {
        const d = batchDates(r.batch);
        return d.closedAt ? (
          <span>
            {dayjs(d.closedAt).toDate().toLocaleDateString()}{" "}
            <Text type="secondary">{t("batches.dates.inDays", { days: d.daysToClose })}</Text>
          </span>
        ) : (
          <Text type="secondary">{t("batches.dates.openDays", { days: d.daysOpen })}</Text>
        );
      },
    },
    { title: t("batches.col.qty"), key: "qty", align: "right", render: (_, r) => formatQuantity(r.batch.quantity) },
    { title: t("batches.col.cost"), key: "cost", align: "right", render: (_, r) => isk(r.totals.cost) },
    { title: t("batches.col.unitCost"), key: "unit", align: "right", render: (_, r) => isk(r.totals.unitCost) },
    { title: t("batches.col.breakeven"), key: "be", align: "right", render: (_, r) => isk(r.totals.breakeven) },
    {
      title: t("batches.col.sold"),
      key: "sold",
      align: "right",
      render: (_, r) => `${formatQuantity(r.totals.soldQty)} / ${formatQuantity(r.batch.quantity)}`,
    },
    {
      title: t("batches.col.revenue"),
      key: "rev",
      align: "right",
      render: (_, r) => (r.totals.soldQty > 0 ? isk(r.totals.revenue) : "—"),
    },
    {
      title: t("batches.col.profit"),
      key: "profit",
      align: "right",
      render: (_, r) => (
        <Space size={4}>
          {r.totals.expectedProfit == null && r.totals.soldQty > 0 ? (
            <>
              <Text style={{ color: profitColor(r.totals.realizedProfit) }}>{isk(r.totals.realizedProfit)}</Text>
              <Tag>{t("batches.soldOnlyTag")}</Tag>
            </>
          ) : (
            <>
              <Text style={{ color: profitColor(r.totals.expectedProfit) }}>{isk(r.totals.expectedProfit)}</Text>
              {r.totals.remaining > 0 && r.totals.expectedProfit != null && <Tag>{t("batches.forecastTag")}</Tag>}
            </>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ marginBottom: 4 }}>
          {t("batches.title")}
        </Title>
        <Text type="secondary">{t("batches.intro")}</Text>
      </div>
      {error ? (
        <Alert
          type="error"
          showIcon
          message={t("batches.loadError", { error })}
          action={<Button onClick={() => void reload()}>{t("batches.retry")}</Button>}
        />
      ) : (
        <>
          <Segmented
            value={status}
            onChange={(v) => setStatus(v as BatchStatus | "all")}
            options={[
              { value: "all", label: t("batches.filterAll") },
              { value: "unsold", label: t("batches.status.unsold") },
              { value: "selling", label: t("batches.status.selling") },
              { value: "sold", label: t("batches.status.sold") },
            ]}
          />
          <Table
            rowKey="id"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={data}
            pagination={{ pageSize: 50, hideOnSinglePage: true }}
            scroll={{ x: "max-content" }}
            locale={{ emptyText: t("batches.empty") }}
            onRow={(r) => ({ onClick: () => navigate(`/batches/${r.id}`), style: { cursor: "pointer" } })}
          />
        </>
      )}
    </Space>
  );
}
