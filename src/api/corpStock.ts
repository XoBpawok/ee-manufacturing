import type { CorpStockRow } from "../domain/corpStock";

// Corp market stock: a public Google Sheet tab, read as CSV straight from the browser (the
// export endpoint answers with CORS for any origin). Columns used: `name` (EN), `price ISK`,
// `count` — found by header text, so reordered columns still work (`price corp coins` is ignored).
const SHEET_ID = "1RMnAbxc5rn8Nf1hg8D4UFxJgHzJNnQ_CKZiV4yOSOvU";
const SHEET_GID = "0";
export const CORP_SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=${SHEET_GID}#gid=${SHEET_GID}`;
const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`;

export interface CorpSheet {
  rows: CorpStockRow[];
  /** "Last update" stamp written in the sheet, as is (null when absent). */
  updatedAt: string | null;
}

/** Minimal RFC 4180 CSV parser (quoted fields, "" escapes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** "1 900,00" / "140 000 000" (spaces of any kind as thousands, comma as decimal) → number. */
export function parseSheetNumber(v: string | undefined): number {
  if (!v) return NaN;
  const s = v.replace(/[\s  ]/g, "").replace(",", ".");
  return s === "" ? NaN : Number(s);
}

const NAME_RE = /^(name|item\b)/i;
const PRICE_RE = /^price\s*isk$/i;
const QTY_RE = /^(count|кількість|quantity|qty)/i;

const findCol = (header: string[], re: RegExp) => header.findIndex((h) => re.test(h.trim()));

/** Pure: sheet CSV → rows. Throws when the header row or a needed column is missing. */
export function parseCorpSheet(csv: string): CorpSheet {
  const table = parseCsv(csv);
  const headerAt = table.findIndex((r) => findCol(r, NAME_RE) >= 0 && findCol(r, PRICE_RE) >= 0);
  if (headerAt < 0) throw new Error("corp sheet: header row (name / price ISK) not found");
  const header = table[headerAt];
  const nameCol = findCol(header, NAME_RE);
  const priceCol = findCol(header, PRICE_RE);
  const qtyCol = findCol(header, QTY_RE);
  if (qtyCol < 0) throw new Error("corp sheet: count column not found");

  const rows: CorpStockRow[] = [];
  for (const r of table.slice(headerAt + 1)) {
    const name = (r[nameCol] ?? "").trim();
    if (!name) continue;
    rows.push({ name, price: parseSheetNumber(r[priceCol]), quantity: parseSheetNumber(r[qtyCol]) });
  }

  let updatedAt: string | null = null;
  for (const r of table.slice(0, headerAt)) {
    for (const cell of r) {
      const m = /(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?)/.exec(cell);
      if (m) {
        updatedAt = m[1];
        break;
      }
    }
    if (updatedAt) break;
  }
  return { rows, updatedAt };
}

/** Loads the sheet now (no cache: the corp updates it by hand). */
export async function fetchCorpSheet(): Promise<CorpSheet> {
  const res = await fetch(CSV_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`corp sheet → HTTP ${res.status}`);
  return parseCorpSheet(await res.text());
}
