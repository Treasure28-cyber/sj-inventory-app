export type RangeQuery<T> = {
  range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }>;
};

export async function fetchAllPages<T>(query: RangeQuery<T>, pageSize = 1000): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new RangeError("Page size must be a positive integer");
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
