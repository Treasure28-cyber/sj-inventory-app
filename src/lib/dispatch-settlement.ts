export type SettlementMovement = {
  id: string;
  type: "out" | "return" | "adjust";
  qty: number;
  sourceMovementId?: string | null;
  correctsMovementId?: string | null;
  note?: string | null;
};

export type DeliveryEvent = { dispatchLineId: string; qtyDelta: number };

export function cancelledForOut(out: SettlementMovement, movements: SettlementMovement[]) {
  return movements.filter((movement) => movement.type === "adjust" && movement.qty > 0 &&
    (movement.correctsMovementId === out.id || movement.note?.endsWith(`\n[correction:${out.id}]`)))
    .reduce((sum, movement) => sum + movement.qty, 0);
}

export function settlementForLine(
  out: SettlementMovement,
  lineId: string,
  movements: SettlementMovement[],
  deliveries: DeliveryEvent[],
) {
  if (out.type !== "out") throw new TypeError("Settlement balances require an Out movement");
  const returns = movements.filter((movement) => movement.type === "return" && movement.sourceMovementId === out.id);
  const returned = returns.reduce((sum, movement) => sum + movement.qty, 0) + movements
    .filter((movement) => movement.type === "adjust" && movement.qty < 0 && returns.some((returnedMovement) => returnedMovement.id === movement.correctsMovementId))
    .reduce((sum, movement) => sum + movement.qty, 0);
  const cancelled = cancelledForOut(out, movements);
  const delivered = deliveries.filter((event) => event.dispatchLineId === lineId)
    .reduce((sum, event) => sum + event.qtyDelta, 0);
  const remaining = out.qty - returned - cancelled - delivered;
  return { returned, cancelled, delivered, remaining: Math.max(0, remaining), settled: remaining <= 0 };
}

export function totalUnsettled(movements: SettlementMovement[], lines: Array<{ id: string; movementId: string }>, deliveries: DeliveryEvent[]) {
  const byId = new Map(movements.map((movement) => [movement.id, movement]));
  return lines.reduce((total, line) => {
    const out = byId.get(line.movementId);
    if (!out || out.type !== "out") return total;
    return total + settlementForLine(out, line.id, movements, deliveries).remaining;
  }, 0);
}
