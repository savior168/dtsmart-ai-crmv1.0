export type TeamContributionInput = {
  cny: number;
  missing_cny: number;
  product_profit_cny: number;
  missing_profit_orders: number;
};

function roundedShares(values: number[], total: number): Array<number | null> {
  if (total <= 0) return values.map(() => null);
  const exact = values.map((value) => value / total * 1000);
  const rounded = exact.map(Math.round);
  const target = Math.round(exact.reduce((sum, value) => sum + value, 0));
  let remainder = target - rounded.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, error: value - rounded[index] }))
    .sort((a, b) => remainder > 0 ? b.error - a.error : a.error - b.error);
  for (let i = 0; remainder !== 0 && i < order.length; i += 1) {
    rounded[order[i].index] += Math.sign(remainder);
    remainder -= Math.sign(remainder);
    if (i === order.length - 1 && remainder !== 0) i = -1;
  }
  return rounded.map((value) => value / 10);
}

/** Keep the denominator identical to the visible team's rows. */
export function teamContribution(rows: TeamContributionInput[]) {
  const salesTotal = rows.reduce((sum, row) => sum + row.cny, 0);
  const salesComplete = rows.every((row) => row.missing_cny === 0);
  const profitComplete = rows.every((row) => row.missing_profit_orders === 0);
  const profitTotal = rows.reduce((sum, row) => sum + row.product_profit_cny, 0);
  const salesShares = salesComplete ? roundedShares(rows.map((row) => row.cny), salesTotal) : rows.map(() => null);
  const profitShares = profitComplete ? roundedShares(rows.map((row) => row.product_profit_cny), profitTotal) : rows.map(() => null);
  return rows.map((_, index) => ({ salesShare: salesShares[index], profitShare: profitShares[index] }));
}
