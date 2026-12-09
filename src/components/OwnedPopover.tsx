import { useEffect, useState } from "react";
import { Button, InputNumber, Popover, Space, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { formatQuantity } from "../domain/format";

const { Text } = Typography;

export interface OwnedTarget {
  itemId: number;
  name: string;
  x: number; // viewport point the popover opens at (right-click / click position)
  y: number;
}

interface Props {
  target: OwnedTarget | null;
  /** Units of the item the whole tree needs (owned part included) — "have all". */
  needed: number;
  /** This calculation's mark (undefined = none). */
  mark: number | undefined;
  /** My stock quantity (undefined = not in stock or the stock is off). */
  inStock: number | undefined;
  /** null removes the mark (the stock applies again). */
  onChange: (itemId: number, qty: number | null) => void;
  onClose: () => void;
}

/** "Have N" for one item of the craft tree: opened by right-clicking a row or clicking its quantity. */
export function OwnedPopover({ target, needed, mark, inStock, onChange, onClose }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(mark ?? inStock ?? needed), [target, mark, inStock, needed]);

  if (!target) return null;
  const set = (qty: number | null) => {
    onChange(target.itemId, qty);
    onClose();
  };

  const content = (
    <Space direction="vertical" size="small" style={{ width: 260 }}>
      <Space wrap size="small">
        <Button size="small" type="primary" onClick={() => set(needed)}>
          {t("tree.ownedAll", { qty: formatQuantity(needed) })}
        </Button>
        <Button size="small" onClick={() => set(0)}>
          {t("tree.ownedNone")}
        </Button>
        {mark != null && (
          <Button size="small" onClick={() => set(null)}>
            {t("tree.ownedAsStock")}
          </Button>
        )}
      </Space>
      <Space.Compact style={{ width: "100%" }}>
        <InputNumber
          size="small"
          min={0}
          precision={0}
          autoFocus
          value={draft}
          onChange={(v) => setDraft(v)}
          onPressEnter={() => draft != null && set(draft)}
          style={{ flex: 1 }}
        />
        <Button size="small" disabled={draft == null} onClick={() => draft != null && set(draft)}>
          {t("tree.ownedSet")}
        </Button>
      </Space.Compact>
      {inStock != null && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("tree.ownedFromStock", { qty: formatQuantity(inStock) })}
        </Text>
      )}
    </Space>
  );

  return (
    <Popover
      open
      title={`${t("tree.owned")}: ${target.name}`}
      content={content}
      trigger="click"
      placement="bottomLeft"
      onOpenChange={(open) => !open && onClose()}
    >
      <span style={{ position: "fixed", left: target.x, top: target.y, width: 1, height: 1 }} />
    </Popover>
  );
}
