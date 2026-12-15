import { formatISK } from "../domain/format";

/** ISK, or "—" when unknown. */
export const isk = (v: number | null) => (v == null ? "—" : formatISK(v));

/** Profit colour from the theme's plus / minus variables. */
export const profitColor = (v: number | null) => (v == null ? undefined : v >= 0 ? "var(--ec-pos)" : "var(--ec-neg)");
