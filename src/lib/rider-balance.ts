export interface RiderBalanceMovement {
  id: string;
  type: "in" | "out" | "return" | "adjust";
  qty: number;
  riderId?: string | null;
  sourceMovementId?: string | null;
  correctsMovementId?: string | null;
  cancelsDispatch?: boolean;
  note?: string | null;
}

export function totalOutRiderBalance(rows: RiderBalanceMovement[]) {
  const riderOuts = new Map(rows.filter((row) => row.type === "out" && row.riderId).map((row) => [row.id, row.qty]));
  let balance = 0;
  for (const row of rows) {
    if (row.type === "out" && row.riderId) balance += row.qty;
    if (row.type === "return" && row.sourceMovementId && riderOuts.has(row.sourceMovementId)) balance -= row.qty;
    if (row.type === "adjust" && row.qty > 0) {
      for (const sourceId of riderOuts.keys()) {
        if (row.correctsMovementId === sourceId || row.note?.endsWith(`\n[correction:${sourceId}]`)) balance -= row.qty;
      }
    }
  }
  return Math.max(0, balance);
}

export function correctionMatchesSource(source: Pick<RiderBalanceMovement, "type" | "qty">, correction: Pick<RiderBalanceMovement, "type" | "qty" | "cancelsDispatch">, totalSettled = 0) {
  if (correction.type !== "adjust") return false;
  if (correction.cancelsDispatch) return source.type === "out" && totalSettled === source.qty;
  const sourceImpact = source.type === "out" ? -source.qty : source.qty;
  return correction.qty === -sourceImpact;
}
