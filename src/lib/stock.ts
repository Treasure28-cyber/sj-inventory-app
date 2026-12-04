export type MovementType = "in" | "out" | "return" | "adjust";

export interface StockMovement {
  type: MovementType;
  qty: number;
  createdAt?: string | Date;
}

export interface DailyClosing {
  date: string;
  opening: number;
  in: number;
  out: number;
  returned: number;
  adjust: number;
  closing: number;
}

function signedQuantity(movement: StockMovement): number {
  if (!Number.isFinite(movement.qty)) throw new TypeError("Movement quantity must be a finite number");
  if (!Number.isInteger(movement.qty)) throw new RangeError("Movement quantity must be a whole number");
  if ((movement.type === "in" || movement.type === "out" || movement.type === "return") && movement.qty <= 0) {
    throw new RangeError(`${movement.type} quantity must be greater than zero`);
  }
  if (movement.type === "adjust" && movement.qty === 0) throw new RangeError("Adjustment quantity must not be zero");
  switch (movement.type) {
    case "in": return movement.qty;
    case "out": return -movement.qty;
    case "return": return movement.qty;
    case "adjust": return movement.qty;
  }
}

export function calculateStock(movements: readonly StockMovement[]): number {
  return movements.reduce((balance, movement) => balance + signedQuantity(movement), 0);
}

/** Builds daily closing rows for days with movements, using UTC dates like the SQL view. */
export function calculateDailyClosing(movements: readonly StockMovement[]): DailyClosing[] {
  const byDate = new Map<string, { in: number; out: number; returned: number; adjust: number }>();
  for (const movement of movements) {
    if (!movement.createdAt) throw new TypeError("Each movement needs a createdAt date for daily closing");
    const date = new Date(movement.createdAt).toISOString().slice(0, 10);
    const totals = byDate.get(date) ?? { in: 0, out: 0, returned: 0, adjust: 0 };
    signedQuantity(movement);
    if (movement.type === "in") totals.in += movement.qty;
    if (movement.type === "out") totals.out += movement.qty;
    if (movement.type === "return") totals.returned += movement.qty;
    if (movement.type === "adjust") totals.adjust += movement.qty;
    byDate.set(date, totals);
  }

  let balance = 0;
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, totals]) => {
    const opening = balance;
    balance += totals.in - totals.out + totals.returned + totals.adjust;
    return { date, opening, ...totals, closing: balance };
  });
}
