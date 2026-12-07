export type DailyMovement = {
  itemId: string;
  type: "in" | "out" | "return" | "adjust";
  qty: number;
  createdAt: string;
};

export type DailyReportProduct = {
  workspaceId: string;
  clientId: string;
  clientName: string;
  itemId: string;
  itemName: string;
  unit: string;
};

export type DailyReportRow = DailyReportProduct & {
  date: string;
  opening: number;
  in: number;
  out: number;
  returned: number;
  delivered: number;
  adjusted: number;
  closing: number;
};

export type DailyDelivery = { itemId: string; qtyDelta: number; createdAt: string };

function utcDateBoundary(date: string, dayOffset: number) {
  const boundary = new Date(`${date}T00:00:00.000Z`);
  boundary.setUTCDate(boundary.getUTCDate() + dayOffset);
  return boundary.getTime();
}

export function buildDailyReportRows(
  products: DailyReportProduct[],
  movements: DailyMovement[],
  date: string,
  deliveries: DailyDelivery[] = [],
): DailyReportRow[] {
  const start = utcDateBoundary(date, 0);
  const end = utcDateBoundary(date, 1);
  const rows = new Map(products.map((product) => [product.itemId, {
    ...product, date, opening: 0, in: 0, out: 0, returned: 0, delivered: 0, adjusted: 0, closing: 0,
  }]));

  for (const movement of movements) {
    const row = rows.get(movement.itemId);
    if (!row) continue;
    const timestamp = Date.parse(movement.createdAt);
    if (!Number.isFinite(timestamp) || timestamp >= end) continue;
    const impact = movement.type === "out" ? -movement.qty : movement.qty;
    if (timestamp < start) {
      row.opening += impact;
      continue;
    }
    if (movement.type === "in") row.in += movement.qty;
    else if (movement.type === "out") row.out += movement.qty;
    else if (movement.type === "return") row.returned += movement.qty;
    else row.adjusted += movement.qty;
  }

  for (const delivery of deliveries) {
    const row = rows.get(delivery.itemId);
    if (!row) continue;
    const timestamp = Date.parse(delivery.createdAt);
    if (Number.isFinite(timestamp) && timestamp >= start && timestamp < end) row.delivered += delivery.qtyDelta;
  }

  for (const row of rows.values()) {
    row.closing = row.opening + row.in - row.out + row.returned + row.adjusted;
  }
  return [...rows.values()].filter((row) =>
    row.closing !== 0 || row.in !== 0 || row.out !== 0 || row.returned !== 0 || row.delivered !== 0 || row.adjusted !== 0,
  );
}
