import { useEffect, useMemo, useState } from "react";
import { Alert, Input, Modal, Space, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { parseGameExport } from "../domain/stockImport";

const { Text, Paragraph } = Typography;
const SHOWN_UNKNOWN = 10;

interface Props {
  open: boolean;
  stationName: string;
  nameByItemId: Map<number, string>;
  /** Replaces everything at the station with these items. */
  onApply: (items: Map<number, number>) => void;
  onClose: () => void;
}

/** Paste the in-game inventory export; the station's contents are replaced by what it lists. */
export function StockImportModal({ open, stationName, nameByItemId, onApply, onClose }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const parsed = useMemo(() => parseGameExport(text, nameByItemId), [text, nameByItemId]);
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const close = onClose;
  return (
    <Modal
      open={open}
      title={t("stock.importTitle", { name: stationName })}
      okText={t("stock.importApply")}
      okButtonProps={{ disabled: parsed.items.size === 0, danger: true }}
      cancelText={t("stock.cancel")}
      onOk={() => {
        onApply(parsed.items);
        close();
      }}
      onCancel={close}
      width={640}
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <Paragraph type="secondary" style={{ margin: 0 }}>
          {t("stock.importHint")}
        </Paragraph>
        <Input.TextArea
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoSize={{ minRows: 8, maxRows: 16 }}
          placeholder={"ID Names Quantity Valuation\n1 Condensed Alloy 1073507 419483595.32"}
          style={{ fontFamily: "monospace" }}
        />
        {text.trim() && <Text>{t("stock.importRecognized", { count: parsed.items.size })}</Text>}
        {parsed.unknown.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={t("stock.importUnknown", { count: parsed.unknown.length })}
            description={
              <div style={{ fontFamily: "monospace", fontSize: 12 }}>
                {parsed.unknown.slice(0, SHOWN_UNKNOWN).map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
                {parsed.unknown.length > SHOWN_UNKNOWN && <div>… +{parsed.unknown.length - SHOWN_UNKNOWN}</div>}
              </div>
            }
          />
        )}
      </Space>
    </Modal>
  );
}
