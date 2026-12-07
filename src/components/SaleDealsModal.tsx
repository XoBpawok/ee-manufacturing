import { useEffect, useState } from "react";
import { Alert, Modal, Spin, Table, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { loadSaleDeals } from "../api/sales";
import type { SaleDeal } from "../domain/sales";
import { formatISK, formatISKExact, formatQuantity } from "../domain/format";

const { Text } = Typography;

export interface SaleDealsTarget {
  itemId: number;
  name: string;
  /** Cheapest sell order now — each deal's price is compared with it. */
  currentSell?: number | null;
}

type Row = SaleDeal & { key: number };
type State = { status: "loading" } | { status: "missing" } | { status: "ok"; deals: Row[] };

/**
 * Every tracked deal of an item over the last 30 days (sales-deals.json, loaded on first open).
 * A deal = units one order sold between two snapshots at its price.
 */
export function SaleDealsModal({ target, onClose }: { target: SaleDealsTarget | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<State>({ status: "loading" });
  const itemId = target?.itemId;

  useEffect(() => {
    if (itemId == null) return;
    let alive = true;
    setState({ status: "loading" });
    void loadSaleDeals().then((all) => {
      if (!alive) return;
      setState(all ? { status: "ok", deals: (all.get(itemId) ?? []).map((d, key) => ({ ...d, key })) } : { status: "missing" });
    });
    return () => {
      alive = false;
    };
  }, [itemId]);

  const sell = target?.currentSell && target.currentSell > 0 ? target.currentSell : null;

  let body: React.ReactNode;
  if (state.status === "loading") body = <Spin style={{ display: "block", margin: 24 }} />;
  else if (state.status === "missing") body = <Alert type="info" showIcon message={t("deals.missing")} />;
  else if (state.deals.length === 0) body = <Text type="secondary">{t("deals.none")}</Text>;
  else {
    const units = state.deals.reduce((s, d) => s + d.units, 0);
    const isk = state.deals.reduce((s, d) => s + d.units * d.price, 0);
    body = (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("deals.summary", {
            deals: state.deals.length,
            units: formatQuantity(units),
            avg: formatISK(isk / units),
            total: formatISK(isk),
          })}
        </Text>
        <Table<Row>
          size="small"
          dataSource={state.deals}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
          scroll={{ x: "max-content" }}
          columns={[
            {
              title: t("deals.at"),
              key: "at",
              sorter: (a, b) => a.at - b.at,
              render: (_, d) => <span style={{ whiteSpace: "nowrap" }}>{new Date(d.at).toLocaleString(i18n.language)}</span>,
            },
            {
              title: t("deals.units"),
              key: "units",
              align: "right",
              sorter: (a, b) => a.units - b.units,
              render: (_, d) => formatQuantity(d.units),
            },
            {
              title: t("deals.price"),
              key: "price",
              align: "right",
              sorter: (a, b) => a.price - b.price,
              render: (_, d) => <span style={{ whiteSpace: "nowrap" }}>{formatISKExact(d.price)}</span>,
            },
            {
              title: t("deals.total"),
              key: "total",
              align: "right",
              sorter: (a, b) => a.units * a.price - b.units * b.price,
              render: (_, d) => <span style={{ whiteSpace: "nowrap" }}>{formatISK(d.units * d.price)}</span>,
            },
            ...(sell
              ? [
                  {
                    title: t("deals.vsSell"),
                    key: "vs",
                    align: "right" as const,
                    render: (_: unknown, d: Row) => {
                      const pct = Math.round((d.price / sell - 1) * 100);
                      return pct > 0 ? `+${pct}%` : `${pct}%`;
                    },
                  },
                ]
              : []),
          ]}
        />
        <Text type="secondary" style={{ fontSize: 11 }}>
          {t("deals.hint")}
        </Text>
      </div>
    );
  }

  return (
    <Modal
      open={target != null}
      onCancel={onClose}
      footer={null}
      width={860}
      destroyOnHidden
      title={target ? t("deals.title", { name: target.name }) : null}
    >
      {body}
    </Modal>
  );
}
