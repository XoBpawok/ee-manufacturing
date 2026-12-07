/** Chart-axis ISK: K / M / B with up to 3 significant digits ("160M", "1.23B"), no suffix below 1000. */
export function formatISKShort(value: number): string {
  const abs = Math.abs(value);
  const [div, unit] = abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : abs >= 1e3 ? [1e3, "K"] : [1, ""];
  return `${Number((value / div).toPrecision(3))}${unit}`;
}
