/** Rupees, with more decimals for the small amounts single runs cost. */
export function formatRupees(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: value > 0 && value < 1 ? 4 : 2,
  }).format(value);
}
