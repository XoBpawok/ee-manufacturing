import { useMemo, useState } from "react";
import { InputNumber, Switch, Table, Tag, Tooltip, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { ColumnsType } from "antd/es/table";
import type { BuildNode } from "../domain/tree";
import { formatDuration, formatISK, formatISKExact, formatQuantity } from "../domain/format";
import { attemptsForConfidence, PESSIMISTIC_CONFIDENCE } from "../domain/reverseRisk";
import { ItemIcon } from "./ItemIcon";
import { FreshnessDot } from "./FreshnessDot";
import { MarketPopover } from "./MarketPopover";
import { OwnedPopover, type OwnedTarget } from "./OwnedPopover";
import type { PriceEntry } from "../api/prices";

const { Text } = Typography;

/**
 * Reverse node: the expected attempts (what the costs are priced at) and the pessimistic side —
 * how many attempts suffice with 90% probability, and what the node would cost then.
 */
function ReverseTag({ node }: { node: BuildNode }) {
  const { t } = useTranslation();
  const sure = attemptsForConfidence(node.runs, node.passRate);
  // The subtree scales with attempts; the part bought instead of crafted does not.
  const scale = node.attempts > 0 ? sure / node.attempts : 1;
  const crafted = node.nodeTotal - node.buyCost;
  const pct = Math.round(PESSIMISTIC_CONFIDENCE * 100);
  return (
    <Tooltip
      title={
        <>
          {t("tree.reverseRiskHint", {
            chance: (node.passRate * 100).toFixed(1).replace(/\.0$/, ""),
            attempts: node.attempts.toFixed(1),
            pct,
            sure,
            cost: formatISK(node.buyCost + crafted * scale),
            avg: formatISK(node.nodeTotal),
            time: formatDuration(node.jobTime * scale),
          })}{" "}
          {t("tree.reverseNoFailHint", {
            runs: node.runs,
            cost: formatISK(node.buyCost + crafted * (node.attempts > 0 ? node.runs / node.attempts : 1)),
          })}
        </>
      }
    >
      <Tag color="purple" style={{ marginInlineEnd: 0 }}>
        {t("tree.reverseTag", { runs: node.runs, attempts: node.attempts.toFixed(1) })}
        {node.passRate < 1 && ` · ${pct}%: ≤${sure}`}
      </Tag>
    </Tooltip>
  );
}

interface Props {
  tree: BuildNode;
  rootItemId: number;
  auto: boolean;
  onToggleBuild: (itemId: number) => void;
  onPriceChange: (itemId: number, price: number) => void;
  priceOverrides: Map<number, number>;
  marketPrices: Map<number, number>;
  priceMeta: Map<number, PriceEntry>;
  pricesLoading?: boolean;
  /** Manual prices on: unit prices are editable. */
  editable: boolean;
  /** Opens a craftable item in the calculator (its name is a link). */
  onOpenItem?: (itemId: number) => void;
  /** "Have N" marks of this calculation; they override my stock. */
  ownedMarks: Map<number, number>;
  /** My stock (null = its switch is off). */
  stockOwned: Map<number, number> | null;
  /** Sets the mark of an item; null removes it (the stock applies again). */
  onOwnedChange: (itemId: number, qty: number | null) => void;
}

export function CraftTree({
  tree,
  rootItemId,
  auto,
  onToggleBuild,
  onPriceChange,
  priceOverrides,
  marketPrices,
  priceMeta,
  pricesLoading = false,
  editable,
  onOpenItem,
  ownedMarks,
  stockOwned,
  onOwnedChange,
}: Props) {
  const { t } = useTranslation();
  const [ownedTarget, setOwnedTarget] = useState<OwnedTarget | null>(null);
  // Units of each item the whole tree needs (owned part included): "have all" in the popover.
  const neededByItem = useMemo(() => {
    const out = new Map<number, number>();
    const walk = (n: BuildNode): void => {
      out.set(n.itemId, (out.get(n.itemId) ?? 0) + n.quantity + n.ownedQty);
      n.children.forEach(walk);
    };
    walk(tree);
    return out;
  }, [tree]);
  const openOwned = (node: BuildNode, e: React.MouseEvent) => {
    if (node.itemId === rootItemId) return;
    e.preventDefault();
    setOwnedTarget({ itemId: node.itemId, name: node.name, x: e.clientX, y: e.clientY });
  };

  // Quantity cell: owned → total and the shortfall; reverse material → also the no-failure need.
  const quantityCell = (q: number, node: BuildNode) =>
    node.ownedQty > 0 ? (
      <div>
        <div>{formatQuantity(q + node.ownedQty)}</div>
        <Text type={q > 0 ? "warning" : "secondary"} style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {t("tree.shortfall", { qty: formatQuantity(q) })}
        </Text>
      </div>
    ) : node.noFailQty != null && node.noFailQty !== q ? (
      <Tooltip title={t("tree.noFailHint")}>
        <div>{formatQuantity(q)}</div>
        <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {t("tree.noFailQty", { qty: formatQuantity(node.noFailQty) })}
        </Text>
      </Tooltip>
    ) : (
      formatQuantity(q)
    );

  const columns: ColumnsType<BuildNode> = [
    {
      title: t("tree.item"),
      dataIndex: "name",
      key: "name",
      width: 380,
      render: (_, node) => (
        <Space2>
          <ItemIcon src={node.iconUrl} />
          {node.craftable && node.itemId !== rootItemId && onOpenItem ? (
            <Link
              to={`/?item=${node.itemId}`}
              title={t("tree.openInCalculator")}
              style={{ whiteSpace: "nowrap" }}
              onClick={(e) => {
                // Plain click: switch the calculator in place; modified clicks open a new tab.
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                onOpenItem(node.itemId);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              {node.name}
            </Link>
          ) : (
            <Text strong={node.itemId === rootItemId} style={{ whiteSpace: "nowrap" }}>
              {node.name}
            </Text>
          )}
          {node.isBlueprint && (
            <Tag color="gold" style={{ marginInlineEnd: 0 }}>
              {t("tree.blueprint")}
            </Tag>
          )}
          {node.ownedQty > 0 && (
            <Tag color="green" style={{ marginInlineEnd: 0 }}>
              {t("tree.ownedTag", { qty: formatQuantity(node.ownedQty) })}
            </Tag>
          )}
          {node.quantity === 0 ? null : node.mode === "build" ? (
            node.recipeKind === "reverse" ? (
              <ReverseTag node={node} />
            ) : (
              <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                {t("tree.craftTag", { runs: node.runs })}
              </Tag>
            )
          ) : (
            <Tag style={{ marginInlineEnd: 0 }}>{t("tree.buyTag")}</Tag>
          )}
          {node.partialBuyQty > 0 ? (
            <Tooltip title={t("tree.partialHint", { count: formatQuantity(node.available) })}>
              <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                {t("tree.partialTag", {
                  buy: formatQuantity(node.partialBuyQty),
                  craft: formatQuantity(node.quantity - node.partialBuyQty),
                })}
              </Tag>
            </Tooltip>
          ) : (
            !node.priceKnown &&
            node.itemId !== rootItemId && (
              <Tag color={node.mode === "buy" ? "red" : "orange"} style={{ marginInlineEnd: 0 }}>
                {node.available > 0
                  ? t("tree.notEnough", { count: formatQuantity(node.available) })
                  : t("tree.priceUnknown")}
              </Tag>
            )
          )}
          <MarketPopover
            itemId={node.itemId}
            name={node.name}
            needed={
              node.mode === "buy" && node.quantity > 0
                ? node.quantity
                : node.partialBuyQty > 0
                  ? node.partialBuyQty
                  : undefined
            }
            calcPrice={(node.mode === "buy" && node.priceKnown) || node.partialBuyQty > 0 ? node.unitPrice : undefined}
            calcPriceOverridden={priceOverrides.has(node.itemId)}
          />
        </Space2>
      ),
    },
    {
      title: t("tree.type"),
      dataIndex: "type",
      key: "type",
      width: 200,
      render: (v: string) => <Text type="secondary">{v}</Text>,
    },
    {
      title: t("tree.quantity"),
      dataIndex: "quantity",
      key: "quantity",
      align: "right",
      width: 130,
      render: (q: number, node: BuildNode) =>
        node.itemId === rootItemId ? (
          formatQuantity(q)
        ) : (
          <Tooltip title={t("tree.ownedClickHint")} mouseEnterDelay={0.6}>
            <span className="craft-qty" onClick={(e) => openOwned(node, e)}>
              {quantityCell(q, node)}
            </span>
          </Tooltip>
        ),
    },
    {
      title: t("tree.unitPrice"),
      key: "unitPrice",
      align: "right",
      width: 160,
      render: (_, node) =>
        node.quantity === 0 ? (
          <Text type="secondary">—</Text>
        ) : node.mode === "buy" && !editable ? (
          node.priceKnown ? (
            <Text>{formatISKExact(Math.round(node.unitPrice * 100) / 100)}</Text>
          ) : (
            <Text type="secondary">—</Text>
          )
        ) : node.mode === "buy" ? (
          <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
            <InputNumber
              size="small"
              value={node.priceKnown ? node.unitPrice : null}
              placeholder={t("tree.priceUnknown")}
              min={0}
              disabled={pricesLoading}
              style={{ width: 140 }}
              formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
              parser={(v) => Number((v ?? "").replace(/\s/g, "")) as number}
              onChange={(v) => v != null && onPriceChange(node.itemId, Number(v))}
            />
            {priceOverrides.has(node.itemId) && (
              <Text type="secondary" style={{ fontSize: 11 }}>
                {t("common.marketValue", {
                  value: marketPrices.get(node.itemId) != null ? formatISKExact(marketPrices.get(node.itemId)!) : "—",
                })}
                <FreshnessDot updatedAt={priceMeta.get(node.itemId)?.updatedAt} />
              </Text>
            )}
          </div>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t("tree.cost"),
      key: "nodeTotal",
      align: "right",
      width: 170,
      render: (_, node) =>
        node.mode === "buy" && !node.priceKnown ? (
          <Text type="secondary">—</Text>
        ) : (
          <Text>{formatISK(node.nodeTotal)}</Text>
        ),
    },
    {
      title: t("tree.job"),
      key: "job",
      align: "right",
      width: 200,
      render: (_, node) =>
        node.mode === "build" ? (
          <Text type="secondary">
            {formatISK(node.jobCost)} · {formatDuration(node.jobTime)}
          </Text>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t("tree.mode"),
      key: "toggle",
      width: 120,
      render: (_, node) => {
        const isRoot = node.itemId === rootItemId;
        return (
          <Tooltip
            title={
              auto
                ? t("tree.toggleAuto")
                : isRoot
                  ? t("tree.toggleRoot")
                  : node.quantity === 0
                    ? t("tree.toggleOwned")
                    : !node.craftable
                      ? t("tree.toggleNoRecipe")
                      : node.forcedBuild
                        ? t("tree.toggleNotOnMarket")
                        : t("tree.toggleSwitch")
            }
          >
            <Switch
              size="small"
              checkedChildren={t("tree.craft")}
              unCheckedChildren={t("tree.buy")}
              checked={node.mode === "build"}
              disabled={auto || isRoot || !node.craftable || node.forcedBuild || node.quantity === 0}
              onChange={() => onToggleBuild(node.itemId)}
            />
          </Tooltip>
        );
      },
    },
  ];

  return (
    <>
      <style>{`
        .craft-owned-full > td { background: var(--ec-owned-full) !important; }
        .craft-owned-part > td { background: var(--ec-owned-part) !important; }
        .craft-qty { cursor: pointer; border-bottom: 1px dashed var(--ec-grey-faint); display: inline-block; }
      `}</style>
      <Table<BuildNode>
        columns={columns}
        dataSource={[tree]}
        rowKey="key"
        pagination={false}
        size="small"
        scroll={{ x: "max-content" }}
        defaultExpandedRowKeys={[tree.key]}
        expandable={{ childrenColumnName: "children" }}
        rowClassName={(node) =>
          node.ownedQty > 0 ? (node.quantity === 0 ? "craft-owned-full" : "craft-owned-part") : ""
        }
        onRow={(node) => ({ onContextMenu: (e) => openOwned(node, e) })}
      />
      <OwnedPopover
        target={ownedTarget}
        needed={ownedTarget ? (neededByItem.get(ownedTarget.itemId) ?? 0) : 0}
        mark={ownedTarget ? ownedMarks.get(ownedTarget.itemId) : undefined}
        inStock={ownedTarget ? stockOwned?.get(ownedTarget.itemId) : undefined}
        onChange={onOwnedChange}
        onClose={() => setOwnedTarget(null)}
      />
    </>
  );
}

// Small inline flex to avoid pulling Space into every row with its default gaps.
function Space2({ children }: { children: React.ReactNode }) {
  return <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>{children}</span>;
}
