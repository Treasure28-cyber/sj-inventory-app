export type BalanceMovement = {
  id: string;
  type: "out" | "return" | "adjust";
  qty: number;
  sourceMovementId?: string | null;
  correctsMovementId?: string | null;
  cancelsDispatch?: boolean;
  note?: string | null;
};

export type BalanceDeliveryEvent = { qtyDelta: number };

export function settlementForLine(out: BalanceMovement, movements: BalanceMovement[], deliveries: BalanceDeliveryEvent[]) {
  if (out.type !== "out") throw new TypeError("Settlement balances require an Out movement");
  const returns = movements.filter((row) => row.type === "return" && row.sourceMovementId === out.id);
  const returnReversals = movements.filter((row) => row.type === "adjust" && row.qty < 0 && row.correctsMovementId &&
    returns.some((returned) => returned.id === row.correctsMovementId)).reduce((sum, row) => sum + row.qty, 0);
  const returned = returns.reduce((sum, row) => sum + row.qty, 0) + returnReversals;
  const cancelled = movements.filter((row) => row.type === "adjust" && row.qty > 0 &&
    (row.correctsMovementId === out.id || row.note?.endsWith(`\n[correction:${out.id}]`)))
    .reduce((sum, row) => sum + row.qty, 0);
  const delivered = deliveries.reduce((sum, row) => sum + row.qtyDelta, 0);
  return { returned, cancelled, delivered, remaining: Math.max(0, out.qty - returned - cancelled - delivered) };
}
