import { timingSafeEqual } from "node:crypto";

export function hasValidCronAuthorization(authorization: string | null, secret: string | undefined): boolean {
  if (!secret) return false;

  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const actual = Buffer.from(authorization ?? "", "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
