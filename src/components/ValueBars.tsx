import { Tooltip, Typography } from "antd";

const { Text } = Typography;

export interface ValueBarRow {
  key: string;
  label: string;
  segments: { value: number; color: string; tip: string }[];
  valueText: string;
}

/** Horizontal stacked bars: a label, segments scaled to the largest row, and the value. */
export function ValueBars({ rows }: { rows: ValueBarRow[] }) {
  const max = Math.max(1e-9, ...rows.map((r) => r.segments.reduce((s, g) => s + Math.max(0, g.value), 0)));
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {rows.map((r) => (
        <div
          key={r.key}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, min(16em, 40%)) minmax(0, 1fr) auto",
            gap: 10,
            alignItems: "center",
          }}
        >
          <Text ellipsis={{ tooltip: r.label }} style={{ fontSize: 13 }}>
            {r.label}
          </Text>
          <div style={{ display: "flex", gap: 2, height: 16 }}>
            {r.segments
              .filter((g) => g.value > 0)
              .map((g, i, all) => (
                <Tooltip key={i} title={g.tip}>
                  <div
                    style={{
                      width: `${(g.value / max) * 100}%`,
                      minWidth: 2,
                      background: g.color,
                      borderRadius: i === all.length - 1 ? "0 4px 4px 0" : 0,
                    }}
                  />
                </Tooltip>
              ))}
          </div>
          <Text style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{r.valueText}</Text>
        </div>
      ))}
    </div>
  );
}
