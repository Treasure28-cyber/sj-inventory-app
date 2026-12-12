import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import Papa from "papaparse";

const { createClientMock, uploadMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  uploadMock: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: createClientMock }));

import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("nightly movement export authorization", () => {
  it("returns 401 when CRON_SECRET is missing", async () => {
    vi.stubEnv("CRON_SECRET", "placeholder");
    delete process.env.CRON_SECRET;
    const response = await GET(new NextRequest("http://localhost/api/cron/export-movements", {
      headers: { authorization: "Bearer supplied-secret" },
    }));
    expect(response.status).toBe(401);
  });

  it("returns 401 when CRON_SECRET is empty", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new NextRequest("http://localhost/api/cron/export-movements", {
      headers: { authorization: "Bearer supplied-secret" },
    }));
    expect(response.status).toBe(401);
  });

  it("returns 401 for a non-matching bearer value", async () => {
    vi.stubEnv("CRON_SECRET", "configured-secret");
    const response = await GET(new NextRequest("http://localhost/api/cron/export-movements", {
      headers: { authorization: "Bearer another-secret" },
    }));
    expect(response.status).toBe(401);
  });

  it("uploads formula-safe CSV while preserving numeric values", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.example.invalid");
    vi.stubEnv("SUPABASE_SECRET_KEY", "server-secret");
    uploadMock.mockResolvedValue({ error: null });
    const query = {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [{ note: "=1+1", reference: "@SUM(A1:A2)", qty: -2 }], error: null }),
    };
    createClientMock.mockReturnValue({
      from: vi.fn(() => query),
      storage: { from: vi.fn(() => ({ upload: uploadMock })) },
    });

    const response = await GET(new NextRequest("http://localhost/api/cron/export-movements", {
      headers: { authorization: "Bearer cron-secret" },
    }));

    expect(response.status).toBe(200);
    expect(uploadMock).toHaveBeenCalledOnce();
    const uploadedCsv = uploadMock.mock.calls[0][1] as string;
    const parsed = Papa.parse<Record<string, string>>(uploadedCsv, { header: true });
    expect(parsed.data[0].note).toBe("'=1+1");
    expect(parsed.data[0].reference).toBe("'@SUM(A1:A2)");
    expect(parsed.data[0].qty).toBe("-2");
  });
});
