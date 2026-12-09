import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, InputNumber, Popconfirm, Select, Space, Spin, Table, Typography } from "antd";
import { DeleteOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { loadGameData } from "../api/client";
import { iconUrl, type GameData } from "../api/types";
import { formatQuantity } from "../domain/format";
import { useMyStock } from "../store/myStock";
import { ItemIcon } from "../components/ItemIcon";

const { Text, Paragraph } = Typography;

interface Row {
  itemId: number;
  name: string;
  qty: number;
}

/** "My stock": items the player owns (this browser only); the calculator takes them when the switch is on. */
export function StockPage() {
  const { t } = useTranslation();
  const { enabled, setEnabled, stock, setQty, clear } = useMyStock();
  const [data, setData] = useState<GameData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [pickQty, setPickQty] = useState<number | null>(1);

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
  const rows: Row[] = useMemo(
    () =>
      [...stock]
        .map(([itemId, qty]) => ({ itemId, qty, name: names?.get(itemId) ?? `#${itemId}` }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [stock, names],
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

  const add = () => {
    if (pick == null || !(pickQty && pickQty > 0)) return;
    setQty(pick, (stock.get(pick) ?? 0) + pickQty);
    setPick(null);
    setPickQty(1);
  };

  return (
    <Card title={t("stock.title")}>
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Paragraph type="secondary" style={{ margin: 0 }}>
          {t("stock.hint")}
        </Paragraph>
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
          <Button type="primary" icon={<PlusOutlined />} disabled={pick == null || !pickQty} onClick={add}>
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
              render: (_, r) => (
                <Space>
                  <ItemIcon src={iconUrl(data.iconByItemId.get(r.itemId))} />
                  <Text>{r.name}</Text>
                </Space>
              ),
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
                  onChange={(v) => v != null && setQty(r.itemId, Number(v))}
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
                  onClick={() => setQty(r.itemId, 0)}
                />
              ),
            },
          ]}
        />
        {stock.size > 0 && (
          <Popconfirm title={t("stock.clearConfirm")} onConfirm={clear}>
            <Button danger>{t("stock.clear")}</Button>
          </Popconfirm>
        )}
      </Space>
    </Card>
  );
}
