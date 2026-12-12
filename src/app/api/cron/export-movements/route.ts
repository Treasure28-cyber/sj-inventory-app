import { createClient } from "@supabase/supabase-js";
import Papa from "papaparse";
import { NextResponse, type NextRequest } from "next/server";
import { hasValidCronAuthorization } from "../../../../lib/cron-auth";
import { neutralizeSpreadsheetRecord } from "../../../../lib/spreadsheet-safety";

export const runtime = "nodejs";
export const maxDuration = 300;

const columns = [
  "id", "workspace_id", "item_id", "user_id", "type", "qty", "reference",
  "destination", "note", "created_at", "device_time",
];

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!hasValidCronAuthorization(request.headers.get("authorization"), cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !secretKey) {
    return NextResponse.json({ error: "Server Supabase configuration is missing." }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const movements: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from("movements")
        .select(columns.join(","))
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + 999);
      if (error) throw error;
      movements.push(...(data as unknown as Record<string, unknown>[]).map(neutralizeSpreadsheetRecord));
      if (data.length < 1000) break;
    }

    const csv = Papa.unparse({ fields: columns, data: movements });
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const path = `nightly/movements/${date}.csv`;
    const { error: uploadError } = await supabase.storage.from("movement-exports").upload(path, csv, {
      contentType: "text/csv; charset=utf-8",
      cacheControl: "3600",
      upsert: true,
    });
    if (uploadError) throw uploadError;

    return NextResponse.json({ ok: true, bucket: "movement-exports", path, movementCount: movements.length });
  } catch (error) {
    console.error("Nightly movement export failed.", error);
    return NextResponse.json({ error: "Movement export failed." }, { status: 500 });
  }
}
