import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tooltip,
  Typography,
} from "antd";
import { DeleteOutlined, ImportOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { loadGameData } from "../api/client";
import { iconUrl, type GameData } from "../api/types";
import { formatQuantity } from "../domain/format";
import { enabledTotal, type StockStation } from "../domain/myStock";
import { useMyStock } from "../store/myStock";
import { StockImportModal } from "../components/StockImportModal";
import { ProfileBar } from "../components/ProfileControl";
import { ItemIcon } from "../components/ItemIcon";
import { StockBlueprints } from "../components/StockBlueprints";

const { Text, Paragraph } = Typography;
const TOTAL = "total";
const BLUEPRINTS = "blueprints";
const EMPTY_NAMES = new Map<number, string>();

interface Row {
  itemId: number;
  name: string;
  qty: number;
}

/**
 * "My stock": items the player owns, by station (the active profile from the
 * database). With the switch on, the calculator takes the enabled stations; "Total" shows the sum and each station's share.
 */
export function StockPage() {
  const { t } = useTranslation();
  const { enabled, setEnabled, stock, stations, addStation, profiles } = useMyStock();
  const [data, setData] = useState<GameData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<string>(() => stations[0]?.id ?? TOTAL);
  const activeKey = tab === TOTAL || tab === BLUEPRINTS || stations.some((s) => s.id === tab) ? tab : TOTAL;

  useEffect(() => {
    let active = true;
    setError(null);
    loadGameData(reloadKey > 0)
      .then((d) => active && setData(d))
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const names = data?.nameByItemId;
  const options = useMemo(
    () =>
      [...(names ?? [])]
        .map(([id, name]) => ({ value: id, label: name }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [names],
  );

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
  if (!data) {
    return (
      <div style={{ textAlign: "center", padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <Card title={t("stock.title")}>
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Paragraph type="secondary" style={{ margin: 0 }}>
          {t("stock.hint")}
        </Paragraph>
        <ProfileBar kind="stock" />
        {!enabled && stock.size > 0 && (
          <Alert
            type="info"
            showIcon
            message={t("stock.disabled")}
            action={
              <Button size="small" onClick={() => setEnabled(true)}>
                {t("stock.enable")}
              </Button>
            }
          />
        )}
        {/* Editable once the profile is loaded (a failed load is shown in the profile bar). */}
        {!profiles.ready && !profiles.loadError && <Spin />}
        {profiles.ready && (
          <Tabs
            // Station ids repeat between profiles: a fresh pane (its inputs) for every profile.
            key={profiles.activeId ?? "none"}
            type="editable-card"
            activeKey={activeKey}
            onChange={setTab}
            onEdit={(_, action) => {
              if (action === "add") setTab(addStation(t("stock.newStation", { n: stations.length + 1 })));
            }}
            items={[
              {
                key: TOTAL,
                label: t("stock.total"),
                closable: false,
                children: <TotalTable data={data} stations={stations} />,
              },
              {
                key: BLUEPRINTS,
                label: t("stock.bp.tab"),
                closable: false,
                children: <StockBlueprints data={data} />,
              },
              ...stations.map((s, i) => ({
                key: s.id,
                closable: false,
                label: <span style={s.enabled ? undefined : { opacity: 0.5 }}>{s.name.trim() || `#${i + 1}`}</span>,
                children: (
                  <StationPane data={data} station={s} index={i} onRemoved={() => setTab(TOTAL)} options={options} />
                ),
              })),
            ]}
          />
        )}
      </Space>
    </Card>
  );
}

function StationPane({
  data,
  station,
  index,
  options,
  onRemoved,
}: {
  data: GameData;
  station: StockStation;
  index: number;
  options: { value: number; label: string }[];
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const { renameStation, setStationEnabled, removeStation, clearStation, setStationQty, replaceStationItems } =
    useMyStock();
  const [name, setName] = useState(station.name);
  useEffect(() => setName(station.name), [station.name]);
  const [pick, setPick] = useState<number | null>(null);
  const [pickQty, setPickQty] = useState<number | null>(1);
  const [importing, setImporting] = useState(false);
  const names = data.nameByItemId ?? EMPTY_NAMES;

  const rows: Row[] = useMemo(
    () =>
      [...station.items]
        .map(([itemId, qty]) => ({ itemId, qty, name: names.get(itemId) ?? `#${itemId}` }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [station.items, names],
  );

  const commitName = () => {
    const next = name.trim() || `#${index + 1}`;
    setName(next);
    if (next !== station.name) renameStation(station.id, next);
  };
  const add = () => {
    if (pick == null || !(pickQty && pickQty > 0)) return;
    setStationQty(station.id, pick, (station.items.get(pick) ?? 0) + pickQty);
    setPick(null);
    setPickQty(1);
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Space wrap>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onPressEnter={commitName}
          prefix={<Text type="secondary">{t("stock.stationName")}:</Text>}
          aria-label={t("stock.stationName")}
          style={{ width: 340 }}
        />
        <Tooltip title={t("stock.stationEnabledHint")}>
          <Checkbox checked={station.enabled} onChange={(e) => setStationEnabled(station.id, e.target.checked)}>
            {t("stock.stationEnabled")}
          </Checkbox>
        </Tooltip>
      </Space>
      <Space wrap>
        <Button type="primary" icon={<ImportOutlined />} onClick={() => setImporting(true)}>
          {t("stock.import")}
        </Button>
        <Popconfirm title={t("stock.clearStationConfirm")} onConfirm={() => clearStation(station.id)}>
          <Button disabled={station.items.size === 0}>{t("stock.clearStation")}</Button>
        </Popconfirm>
        <Popconfirm
          title={t("stock.deleteStationConfirm")}
          onConfirm={() => {
            removeStation(station.id);
            onRemoved();
          }}
        >
          <Button danger icon={<DeleteOutlined />}>
            {t("stock.deleteStation")}
          </Button>
        </Popconfirm>
      </Space>
      <Space wrap>
        <Select
          showSearch
          allowClear
          style={{ minWidth: 340 }}
          value={pick}
          onChange={(v) => setPick(v ?? null)}
          options={options}
          placeholder={t("stock.item")}
          filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
        />
        <InputNumber min={1} value={pickQty} onChange={(v) => setPickQty(v)} placeholder={t("stock.qty")} />
        <Button icon={<PlusOutlined />} disabled={pick == null || !pickQty} onClick={add}>
          {t("stock.add")}
        </Button>
      </Space>
      <Table<Row>
        rowKey="itemId"
        size="small"
        dataSource={rows}
        pagination={rows.length > 50 ? { pageSize: 50 } : false}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: t("stock.empty") }}
        columns={[
          {
            title: t("stock.item"),
            key: "name",
            render: (_, r) => <ItemName data={data} itemId={r.itemId} name={r.name} />,
          },
          {
            title: t("stock.qty"),
            key: "qty",
            align: "right",
            width: 180,
            render: (_, r) => (
              <InputNumber
                size="small"
                min={0}
                value={r.qty}
                style={{ width: 150 }}
                formatter={(v) => (`${v ?? ""}` === "" ? "" : formatQuantity(Number(v)))}
                parser={(v) => Number((v ?? "").replace(/\D/g, "")) as number}
                onChange={(v) => v != null && setStationQty(station.id, r.itemId, Number(v))}
              />
            ),
          },
          {
            key: "remove",
            width: 60,
            render: (_, r) => (
              <Button
                size="small"
                type="text"
                danger
                icon={<DeleteOutlined />}
                aria-label={t("stock.remove")}
                onClick={() => setStationQty(station.id, r.itemId, 0)}
              />
            ),
          },
        ]}
      />
      <StockImportModal
        open={importing}
        stationName={station.name}
        nameByItemId={names}
        onApply={(items) => replaceStationItems(station.id, items)}
        onClose={() => setImporting(false)}
      />
    </Space>
  );
}

interface TotalRow {
  itemId: number;
  name: string;
  total: number;
  byStation: Map<string, number>;
}

/** Read-only sum over the stations: "total" counts the enabled ones (what the calculator takes). */
function TotalTable({ data, stations }: { data: GameData; stations: StockStation[] }) {
  const { t } = useTranslation();
  const total = useMemo(() => enabledTotal(stations), [stations]);
  const rows: TotalRow[] = useMemo(() => {
    const ids = new Set<number>();
    for (const s of stations) for (const id of s.items.keys()) ids.add(id);
    return [...ids]
      .map((itemId) => ({
        itemId,
        name: data.nameByItemId?.get(itemId) ?? `#${itemId}`,
        total: total.get(itemId) ?? 0,
        byStation: new Map(stations.map((s) => [s.id, s.items.get(itemId) ?? 0])),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [stations, total, data.nameByItemId]);
  const qty = (n: number, dim: boolean) =>
    n > 0 ? <Text type={dim ? "secondary" : undefined}>{formatQuantity(n)}</Text> : <Text type="secondary">—</Text>;

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Text type="secondary">{t("stock.totalHint")}</Text>
      <Table<TotalRow>
        rowKey="itemId"
        size="small"
        dataSource={rows}
        pagination={rows.length > 50 ? { pageSize: 50 } : false}
        scroll={{ x: "max-content" }}
        locale={{ emptyText: t("stock.empty") }}
        columns={[
          {
            title: t("stock.item"),
            key: "name",
            fixed: "left",
            sorter: (a, b) => a.name.localeCompare(b.name),
            render: (_, r) => <ItemName data={data} itemId={r.itemId} name={r.name} />,
          },
          {
            title: t("stock.total"),
            key: "total",
            align: "right",
            sorter: (a, b) => a.total - b.total,
            render: (_, r) => <Text strong>{r.total > 0 ? formatQuantity(r.total) : "—"}</Text>,
          },
          ...stations.map((s, i) => ({
            title: <Text type={s.enabled ? undefined : "secondary"}>{s.name.trim() || `#${i + 1}`}</Text>,
            key: s.id,
            align: "right" as const,
            sorter: (a: TotalRow, b: TotalRow) => (a.byStation.get(s.id) ?? 0) - (b.byStation.get(s.id) ?? 0),
            render: (_: unknown, r: TotalRow) => qty(r.byStation.get(s.id) ?? 0, !s.enabled),
          })),
        ]}
      />
    </Space>
  );
}

function ItemName({ data, itemId, name }: { data: GameData; itemId: number; name: string }) {
  return (
    <Space>
      <ItemIcon src={iconUrl(data.iconByItemId.get(itemId))} />
      <Text>{name}</Text>
    </Space>
  );
}
