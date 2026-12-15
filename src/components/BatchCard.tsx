import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Input,
  InputNumber,
  Popconfirm,
  Popover,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { ArrowLeftOutlined, DeleteOutlined, ScissorOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { deleteBatch } from "../api/batches";
import {
  addLine,
  addSale,
  batchDates,
  batchTotals,
  removeLine,
  removeSale,
  splitLine,
  updateLine,
  updateSale,
  type Batch,
  type CostLine,
  type CostLineKind,
  type BatchTotals,
  type PctBase,
  type Sale,
} from "../domain/batches";
import { channelFeePct, type SaleChannel } from "../domain/fees";
import { formatISK, formatQuantity } from "../domain/format";
import { useSaleFees } from "../store/saleFees";
import { useBatch, useBatchSellPrices } from "../store/useBatches";
import { isk, profitColor } from "./batchFormat";
import { MarketPopover } from "./MarketPopover";

const { Title, Text } = Typography;

const KINDS: CostLineKind[] = ["material", "owned", "blueprint", "job", "other"];

export function BatchCard({ id }: { id: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { fees } = useSaleFees();
  const { row, loading, error, reload, update, saving, saveError, retry } = useBatch(id);
  const productId = row?.batch.itemId;
  const lineIdsKey = row ? row.batch.lines.map((l) => l.itemId ?? 0).join(",") : "";
  const itemIds = useMemo(() => {
    const ids = lineIdsKey
      ? lineIdsKey
          .split(",")
          .map(Number)
          .filter((x) => x > 0)
      : [];
    return productId != null ? [productId, ...ids] : ids;
  }, [productId, lineIdsKey]);
  const { prices, loading: priceLoading } = useBatchSellPrices(itemIds);
  const sellPrice = prices.get(productId ?? -1) ?? null;

  if (loading) return <Spin />;
  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={t("batches.loadError", { error })}
        action={<Button onClick={() => void reload()}>{t("batches.retry")}</Button>}
      />
    );
  const back = (
    <Button icon={<ArrowLeftOutlined />} onClick={() => navigate("/batches")}>
      {t("batches.back")}
    </Button>
  );
  if (!row)
    return (
      <Space direction="vertical">
        {back}
        <Alert type="warning" showIcon message={t("batches.notFound")} />
      </Space>
    );

  const b = row.batch;
  const totals = batchTotals(b, sellPrice, fees);
  const dates = batchDates(b);
  const set = (fn: (b: Batch) => Batch) => update(fn);

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Space wrap align="center">
        {back}
        <Title level={3} style={{ margin: 0 }}>
          {b.name}
        </Title>
        <MarketPopover itemId={b.itemId} name={b.name} />
        <Text type="secondary">
          {t("batches.line.marketNow")}: {priceLoading ? "…" : isk(sellPrice)}
        </Text>
        <Space size={4}>
          <Text type="secondary">{t("batches.dates.created")}:</Text>
          <DatePicker
            size="small"
            showTime={{ format: "HH:mm" }}
            format="DD.MM.YYYY HH:mm"
            allowClear={false}
            value={dayjs(b.createdAt || row.createdAt)}
            onChange={(d) => d && set((x) => ({ ...x, createdAt: d.toISOString() }))}
          />
        </Space>
        <Text type="secondary">
          {dates.closedAt
            ? t("batches.dates.closedOn", {
                date: dayjs(dates.closedAt).toDate().toLocaleDateString(),
                days: dates.daysToClose,
              })
            : dates.firstSaleAt
              ? t("batches.dates.selling", {
                  days: dates.daysOpen,
                  first: dayjs(dates.firstSaleAt).toDate().toLocaleDateString(),
                })
              : t("batches.dates.openDays", { days: dates.daysOpen })}
        </Text>
        <Button href={`#/?item=${b.itemId}&qty=${b.quantity}`}>{t("batches.openInCalc")}</Button>
        <Popconfirm
          title={t("batches.deleteConfirm")}
          onConfirm={async () => {
            try {
              await deleteBatch(id);
              navigate("/batches");
            } catch (e) {
              message.error(t("batches.saveError", { error: e instanceof Error ? e.message : String(e) }));
            }
          }}
        >
          <Button danger icon={<DeleteOutlined />}>
            {t("batches.delete")}
          </Button>
        </Popconfirm>
        <SaveState saving={saving} saveError={saveError} retry={retry} />
      </Space>

      <Space wrap>
        <span>
          {t("batches.quantity")}:{" "}
          <InputNumber
            min={0}
            value={b.quantity}
            onChange={(v) => set((x) => ({ ...x, quantity: Math.max(0, v ?? 0) }))}
          />
        </span>
        <Input
          style={{ minWidth: 320 }}
          placeholder={t("batches.note")}
          value={b.note}
          onChange={(e) => set((x) => ({ ...x, note: e.target.value }))}
        />
      </Space>

      <Card size="small">
        <Row gutter={[24, 12]}>
          <Col>
            <Statistic title={t("batches.stat.cost")} value={isk(totals.cost)} />
          </Col>
          <Col>
            <Statistic title={t("batches.stat.unitCost")} value={isk(totals.unitCost)} />
          </Col>
          <Col>
            <Tooltip
              title={
                t("batches.stat.breakevenHint", { pct: Number(totals.feePct.toFixed(2)) }) +
                (totals.salePct > 0
                  ? ` ${t("batches.stat.breakevenPctHint", { pct: Number(totals.salePct.toFixed(2)) })}`
                  : "")
              }
            >
              <Statistic
                title={`${t("batches.stat.breakeven")} (${Number(totals.feePct.toFixed(2))}%${
                  totals.salePct > 0 ? ` + ${Number(totals.salePct.toFixed(2))}%` : ""
                })`}
                value={isk(totals.breakeven)}
              />
            </Tooltip>
          </Col>
          <Col>
            <Statistic
              title={t("batches.stat.sold")}
              value={t("batches.stat.soldOf", {
                sold: formatQuantity(totals.soldQty),
                qty: formatQuantity(b.quantity),
              })}
            />
          </Col>
          {totals.salePct + totals.profitPct > 0 && (
            <Col>
              <Tooltip
                title={t("batches.stat.intermediaryHint", {
                  sale: Number(totals.salePct.toFixed(2)),
                  profit: Number(totals.profitPct.toFixed(2)),
                })}
              >
                <Statistic title={t("batches.stat.intermediary")} value={isk(totals.intermediary)} />
              </Tooltip>
            </Col>
          )}
          <Col>
            <Statistic title={t("batches.stat.revenue")} value={isk(totals.revenue)} />
          </Col>
          {totals.remaining > 0 && (
            <Col>
              <Tooltip title={t("batches.stat.forecastHint")}>
                <Statistic
                  title={t("batches.stat.forecast")}
                  loading={priceLoading}
                  value={totals.forecast == null ? t("batches.stat.noPrice") : formatISK(totals.forecast)}
                />
              </Tooltip>
            </Col>
          )}
          <Col>
            <Statistic
              title={totals.remaining > 0 ? t("batches.stat.expectedProfit") : t("batches.stat.profit")}
              value={isk(totals.expectedProfit)}
              valueStyle={{ color: profitColor(totals.expectedProfit) }}
            />
          </Col>
          {totals.soldQty > 0 && totals.remaining > 0 && (
            <Col>
              <Statistic
                title={t("batches.stat.realizedProfit")}
                value={isk(totals.realizedProfit)}
                valueStyle={{ color: profitColor(totals.realizedProfit) }}
              />
            </Col>
          )}
        </Row>
        {totals.oversold && (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message={t("batches.oversold", {
              sold: formatQuantity(totals.soldQty),
              qty: formatQuantity(b.quantity),
            })}
          />
        )}
      </Card>

      {KINDS.map((kind) => (
        <LineGroup
          key={kind}
          kind={kind}
          batch={b}
          set={set}
          prices={prices}
          priceLoading={priceLoading}
          totals={totals}
        />
      ))}

      <Sales batch={b} set={set} sellPrice={sellPrice} priceLoading={priceLoading} remaining={totals.remaining} />
    </Space>
  );
}

function SaveState({
  saving,
  saveError,
  retry,
}: {
  saving: boolean;
  saveError: string | null;
  retry: () => Promise<void>;
}) {
  const { t } = useTranslation();
  if (saveError)
    return (
      <Space>
        <Text type="danger">{t("batches.saveError", { error: saveError })}</Text>
        <Button size="small" onClick={() => void retry()}>
          {t("batches.retry")}
        </Button>
      </Space>
    );
  return <Text type="secondary">{saving ? t("batches.saving") : t("batches.saved")}</Text>;
}

function LineGroup({
  kind,
  batch,
  set,
  prices,
  priceLoading,
  totals,
}: {
  kind: CostLineKind;
  batch: Batch;
  set: (fn: (b: Batch) => Batch) => void;
  prices: Map<number, number | null>;
  priceLoading: boolean;
  totals: BatchTotals;
}) {
  const { t } = useTranslation();
  const lines = batch.lines.filter((l) => l.kind === kind);
  if (lines.length === 0 && kind !== "other") return null;
  // A % line's amount: its share of everything paid to middlemen.
  const amount = (l: CostLine) =>
    l.pct != null ? (l.pct / 100) * (l.pctOf === "profit" ? totals.profitBase : totals.saleBase) : l.qty * l.unitPrice;
  const sum = lines.reduce((s, l) => s + amount(l), 0);
  const hasItems = lines.some((l) => l.itemId != null && kind !== "job");
  const columns = [
    {
      title: t("batches.line.name"),
      key: "name",
      render: (_: unknown, l: CostLine) => (
        <Space size={4} wrap>
          {kind === "other" ? (
            <Input
              size="small"
              placeholder={t("batches.line.otherPlaceholder")}
              value={l.name}
              onChange={(e) => set((b) => updateLine(b, l.id, { name: e.target.value }))}
            />
          ) : (
            <Text>{l.name}</Text>
          )}
          {l.itemId != null && kind !== "job" && <MarketPopover itemId={l.itemId} name={l.name} needed={l.qty} />}
          {l.corp && <Tag color="purple">{t("batches.line.corp")}</Tag>}
          {l.override && <Tag color="gold">{t("batches.line.manual")}</Tag>}
          {kind === "owned" && l.marketPrice === 0 && <Tag color="orange">{t("batches.line.noPrice")}</Tag>}
        </Space>
      ),
    },
    {
      title: t("batches.line.qty"),
      key: "qty",
      align: "right" as const,
      render: (_: unknown, l: CostLine) =>
        l.pct != null ? null : (
          <Space size={4}>
            <InputNumber
              size="small"
              min={0}
              value={l.qty}
              onChange={(v) => set((b) => updateLine(b, l.id, { qty: Math.max(0, v ?? 0) }))}
            />
            {kind === "job" && <Text type="secondary">{t("batches.line.runs")}</Text>}
          </Space>
        ),
    },
    {
      title: t("batches.line.price"),
      key: "price",
      align: "right" as const,
      render: (_: unknown, l: CostLine) =>
        l.pct != null ? (
          <Space size={4}>
            {kind === "other" && <OtherMode line={l} set={set} />}
            <InputNumber
              size="small"
              min={0}
              max={100}
              style={{ width: 90 }}
              addonAfter="%"
              value={l.pct}
              onChange={(v) => set((b) => updateLine(b, l.id, { pct: Math.min(100, Math.max(0, v ?? 0)) }))}
            />
          </Space>
        ) : (
          <Space size={4}>
            {kind === "other" && <OtherMode line={l} set={set} />}
            <InputNumber
              size="small"
              min={0}
              style={{ width: 150 }}
              value={l.unitPrice}
              onChange={(v) => set((b) => updateLine(b, l.id, { unitPrice: Math.max(0, v ?? 0) }))}
            />
            {l.marketPrice != null && l.marketPrice !== l.unitPrice && (
              <Text type="secondary">{t("batches.line.market", { price: formatISK(l.marketPrice) })}</Text>
            )}
          </Space>
        ),
    },
    ...(hasItems
      ? [
          {
            title: t("batches.line.marketNow"),
            key: "now",
            align: "right" as const,
            render: (_: unknown, l: CostLine) => {
              if (l.itemId == null) return null;
              if (priceLoading) return "…";
              const now = prices.get(l.itemId) ?? null;
              if (now == null) return <Text type="secondary">—</Text>;
              const diff = now - l.unitPrice;
              return (
                <Tooltip title={t("batches.line.marketNowHint", { total: formatISK(now * l.qty) })}>
                  <Space size={4}>
                    <Text>{formatISK(now)}</Text>
                    {l.unitPrice > 0 && Math.abs(diff) / l.unitPrice >= 0.005 && (
                      <Text style={{ color: diff > 0 ? "var(--ec-neg)" : "var(--ec-pos)" }}>
                        {diff > 0 ? "+" : ""}
                        {((diff / l.unitPrice) * 100).toFixed(1)}%
                      </Text>
                    )}
                  </Space>
                </Tooltip>
              );
            },
          },
        ]
      : []),
    {
      title: t("batches.line.total"),
      key: "total",
      align: "right" as const,
      render: (_: unknown, l: CostLine) => formatISK(amount(l)),
    },
    {
      key: "actions",
      render: (_: unknown, l: CostLine) => (
        <Space size={0}>
          {l.pct == null && l.qty > 1 && <SplitButton line={l} onSplit={(q) => set((b) => splitLine(b, l.id, q))} />}
          <Tooltip title={t("batches.line.remove")}>
            <Button
              size="small"
              type="text"
              icon={<DeleteOutlined />}
              onClick={() => set((b) => removeLine(b, l.id))}
            />
          </Tooltip>
        </Space>
      ),
    },
  ];
  const add = () => {
    const first = lines[0];
    set((b) =>
      addLine(b, {
        kind,
        itemId: kind === "other" ? undefined : first?.itemId,
        name: kind === "other" ? "" : (first?.name ?? ""),
        qty: kind === "other" ? 1 : 0,
        unitPrice: kind === "other" ? 0 : (first?.unitPrice ?? 0),
      }),
    );
  };
  return (
    <Card
      size="small"
      title={t(`batches.groups.${kind}`)}
      extra={
        <Space>
          <Text strong>{formatISK(sum)}</Text>
          <Button size="small" onClick={add}>
            {t("batches.line.add")}
          </Button>
        </Space>
      }
    >
      {lines.length > 0 && (
        <Table
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={lines}
          pagination={false}
          scroll={{ x: "max-content" }}
        />
      )}
    </Card>
  );
}

type OtherModeValue = "isk" | PctBase;

/** "Other" line: a fixed sum in ISK, or a % of the sale / of the profit. */
function OtherMode({ line, set }: { line: CostLine; set: (fn: (b: Batch) => Batch) => void }) {
  const { t } = useTranslation();
  const value: OtherModeValue = line.pct == null ? "isk" : (line.pctOf ?? "sale");
  return (
    <Select<OtherModeValue>
      size="small"
      style={{ width: 150 }}
      value={value}
      onChange={(v) =>
        set((b) =>
          updateLine(b, line.id, v === "isk" ? { pct: undefined, pctOf: undefined } : { pct: line.pct ?? 0, pctOf: v }),
        )
      }
      options={[
        { value: "isk", label: t("batches.line.modeIsk") },
        { value: "sale", label: t("batches.line.modeSale") },
        { value: "profit", label: t("batches.line.modeProfit") },
      ]}
    />
  );
}

function SplitButton({ line, onSplit }: { line: CostLine; onSplit: (qty: number) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<number | null>(null);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setQty(Math.floor(line.qty / 2));
      }}
      trigger="click"
      title={t("batches.line.splitQty")}
      content={
        <Space>
          <InputNumber min={1} max={line.qty - 1} value={qty} onChange={(v) => setQty(v)} />
          <Button
            type="primary"
            disabled={!qty || qty <= 0 || qty >= line.qty}
            onClick={() => {
              if (qty) onSplit(qty);
              setOpen(false);
            }}
          >
            {t("batches.line.splitOk")}
          </Button>
        </Space>
      }
    >
      <Tooltip title={t("batches.line.split")}>
        <Button size="small" type="text" icon={<ScissorOutlined />} />
      </Tooltip>
    </Popover>
  );
}

function Sales({
  batch,
  set,
  sellPrice,
  priceLoading,
  remaining,
}: {
  batch: Batch;
  set: (fn: (b: Batch) => Batch) => void;
  sellPrice: number | null;
  priceLoading: boolean;
  remaining: number;
}) {
  const { t } = useTranslation();
  const { fees } = useSaleFees();
  const columns = [
    {
      title: t("batches.sales.date"),
      key: "date",
      render: (_: unknown, s: Sale) => (
        <DatePicker
          size="small"
          allowClear={false}
          value={s.date ? dayjs(s.date) : null}
          onChange={(d) => d && set((b) => updateSale(b, s.id, { date: d.format("YYYY-MM-DD") }))}
        />
      ),
    },
    {
      title: t("batches.sales.channel"),
      key: "channel",
      render: (_: unknown, s: Sale) => (
        <Select<SaleChannel>
          size="small"
          value={s.channel}
          style={{ width: 120 }}
          onChange={(channel) => set((b) => updateSale(b, s.id, { channel, feePct: channelFeePct(fees, channel) }))}
          options={[
            { value: "market", label: t("batches.sales.market") },
            { value: "contract", label: t("batches.sales.contract") },
          ]}
        />
      ),
    },
    {
      title: t("batches.sales.qty"),
      key: "qty",
      align: "right" as const,
      render: (_: unknown, s: Sale) => (
        <InputNumber
          size="small"
          min={0}
          value={s.qty}
          onChange={(v) => set((b) => updateSale(b, s.id, { qty: Math.max(0, v ?? 0) }))}
        />
      ),
    },
    {
      title: t("batches.sales.price"),
      key: "price",
      align: "right" as const,
      render: (_: unknown, s: Sale) => (
        <InputNumber
          size="small"
          min={0}
          style={{ width: 150 }}
          value={s.unitPrice}
          onChange={(v) => set((b) => updateSale(b, s.id, { unitPrice: Math.max(0, v ?? 0) }))}
        />
      ),
    },
    {
      title: t("batches.sales.fee"),
      key: "fee",
      align: "right" as const,
      render: (_: unknown, s: Sale) => (
        <InputNumber
          size="small"
          min={0}
          max={100}
          style={{ width: 80 }}
          value={s.feePct}
          onChange={(v) => set((b) => updateSale(b, s.id, { feePct: Math.min(100, Math.max(0, v ?? 0)) }))}
        />
      ),
    },
    {
      title: t("batches.sales.net"),
      key: "net",
      align: "right" as const,
      render: (_: unknown, s: Sale) => formatISK(s.qty * s.unitPrice * (1 - s.feePct / 100)),
    },
    {
      key: "actions",
      render: (_: unknown, s: Sale) => (
        <Tooltip title={t("batches.sales.remove")}>
          <Button size="small" type="text" icon={<DeleteOutlined />} onClick={() => set((b) => removeSale(b, s.id))} />
        </Tooltip>
      ),
    },
  ];
  return (
    <Card
      size="small"
      title={t("batches.sales.title")}
      extra={
        <Button
          size="small"
          loading={priceLoading}
          onClick={() =>
            set((b) =>
              addSale(b, {
                date: dayjs().format("YYYY-MM-DD"),
                qty: remaining,
                unitPrice: sellPrice ?? 0,
                channel: fees.channel,
                feePct: channelFeePct(fees, fees.channel),
              }),
            )
          }
        >
          {t("batches.sales.add")}
        </Button>
      }
    >
      <Table
        rowKey="id"
        size="small"
        columns={columns}
        dataSource={[...batch.sales].sort((x, y) => x.date.localeCompare(y.date))}
        pagination={false}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: t("batches.sales.empty") }}
      />
    </Card>
  );
}
