// Import of the in-game inventory export ("ID Names Quantity Valuation", one item per line:
// "3 Condensed Alloy 1073507 419483595.32") into a station of "my stock".

const HEADER = /^id\s+names\s+quantity\s+valuation$/i;
const ROW_NO = /^\d+$/;
const VALUATION = /^\d[\d,]*(\.\d+)?([eE][+-]?\d+)?$/;
const QTY = /^(\d+|\d{1,3}(,\d{3})+)$/;
const GROUP3 = /^\d{3}$/;
const LEAD = /^[1-9]\d{0,2}$/;

/**
 * Reads the export: items by id (same name twice → summed) and the lines it could not use
 * (wrong format or a name not in `nameByItemId`, matched without case). The quantity may use
 * "," or " " as a thousands separator; a name may end in a number ("Widget 2 40 10.5").
 */
export function parseGameExport(
  text: string,
  nameByItemId: Map<number, string>,
): { items: Map<number, number>; unknown: string[] } {
  const idByName = new Map<string, number>();
  for (const [id, name] of [...nameByItemId].sort((a, b) => a[0] - b[0])) {
    const key = name.toLowerCase();
    if (!idByName.has(key)) idByName.set(key, id);
  }
  const items = new Map<number, number>();
  const unknown: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tokens = line.split(/\s+/);
    if (HEADER.test(tokens.join(" "))) continue;
    const hit = matchLine(tokens, idByName);
    if (!hit) {
      unknown.push(tokens.join(" "));
      continue;
    }
    if (hit.qty > 0) items.set(hit.id, (items.get(hit.id) ?? 0) + hit.qty);
  }
  return { items, unknown };
}

/** "N name… qty valuation": tries the quantity as 1, 2, 3… trailing tokens until the rest is a known name. */
function matchLine(tokens: string[], idByName: Map<string, number>): { id: number; qty: number } | null {
  if (tokens.length < 4 || !ROW_NO.test(tokens[0]) || !VALUATION.test(tokens[tokens.length - 1])) return null;
  const middle = tokens.slice(1, -1);
  for (let k = 1; k < middle.length; k++) {
    const qtyTokens = middle.slice(middle.length - k);
    if (!isQuantity(qtyTokens)) continue;
    const id = idByName.get(
      middle
        .slice(0, middle.length - k)
        .join(" ")
        .toLowerCase(),
    );
    if (id != null) return { id, qty: Number(qtyTokens.join("").replace(/,/g, "")) };
  }
  return null;
}

/** One token ("1073507", "1,073,507") or space-separated thousands ("1 073 507"). */
function isQuantity(tokens: string[]): boolean {
  if (tokens.length === 1) return QTY.test(tokens[0]);
  return LEAD.test(tokens[0]) && tokens.slice(1).every((t) => GROUP3.test(t));
}
