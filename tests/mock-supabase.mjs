import http from "node:http";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const clientId = "33333333-3333-4333-8333-333333333333";
const itemId = "44444444-4444-4444-8444-444444444444";
const riderId = "55555555-5555-4555-8555-555555555555";
const runId = "66666666-6666-4666-8666-666666666666";
const dispatchLineId = "77777777-7777-4777-8777-777777777777";
const token = "e2e-access-token";
const passwordTestToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyMjIyMjIyMi0yMjIyLTQyMjItODIyMi0yMjIyMjIyMjIyMjIiLCJleHAiOjE4OTM0NTYwMDAsInJvbGUiOiJhdXRoZW50aWNhdGVkIiwiYXVkIjoiYXV0aGVudGljYXRlZCJ9.mock-signature";
const acceptedTokens = new Set([token, passwordTestToken]);
const now = new Date();
const movements = [{
  id: "88888888-8888-4888-8888-888888888888",
  workspace_id: workspaceId,
  item_id: itemId,
  user_id: userId,
  type: "out",
  qty: 3,
  rider_id: riderId,
  run_id: runId,
  source_movement_id: null,
  corrects_movement_id: null,
  cancels_dispatch: false,
  reference: null,
  destination: "Asaba",
  note: null,
  created_at: now.toISOString(),
  device_time: now.toISOString(),
  entry_time: now.toISOString(),
}];

function itemBalance() {
  return movements.reduce((balance, row) => balance + (row.type === "in" ? Number(row.qty) : row.type === "out" ? -Number(row.qty) : Number(row.qty)), 0);
}

function json(response, status, value, extraHeaders = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, apikey, content-type, prefer, x-client-info",
    "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    ...extraHeaders,
  });
  response.end(JSON.stringify(value));
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : null;
}

function session() {
  return {
    access_token: token,
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, aud: "authenticated", role: "authenticated", email: "owner@example.com", app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, created_at: now.toISOString() },
  };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1:54321");
  if (request.method === "OPTIONS") return json(response, 204, {});
  if (url.pathname === "/health") return json(response, 200, { ok: true });

  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const credentials = await body(request);
    if (credentials?.email !== "owner@example.com" || credentials?.password !== "test-password") {
      return json(response, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    }
    return json(response, 200, session());
  }
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") return json(response, 200, session());
  if (url.pathname === "/auth/v1/user") {
    if (!acceptedTokens.has(request.headers.authorization?.replace(/^Bearer /, ""))) return json(response, 401, { message: "Invalid token" });
    return json(response, 200, session().user);
  }
  if (!url.pathname.startsWith("/rest/v1/")) return json(response, 404, { message: "Not found" });
  if (!acceptedTokens.has(request.headers.authorization?.replace(/^Bearer /, ""))) return json(response, 401, { message: "Unauthorized" });

  const table = url.pathname.slice("/rest/v1/".length);
  if (table === "members") return json(response, 200, [{ workspace_id: workspaceId, user_id: userId, role: "owner" }]);
  if (table === "clients") return json(response, 200, [{ id: clientId, workspace_id: workspaceId, name: "Test Client" }]);
  if (table === "items") {
    const item = { id: itemId, workspace_id: workspaceId, client_id: clientId, name: "Test Item", sku: "TEST-1", unit: "units", reorder_level: 2 };
    if (request.method === "POST") {
      const incoming = await body(request);
      const created = { ...item, ...incoming, id: "55555555-5555-4555-8555-555555555555" };
      const bodyValue = request.headers.prefer?.includes("return=representation") ? [created] : [created];
      return json(response, 201, bodyValue);
    }
    return json(response, 200, [item]);
  }
  if (table === "stock_levels") {
    const row = { workspace_id: workspaceId, client_id: clientId, item_id: itemId, on_hand: itemBalance() };
    return json(response, 200, url.searchParams.has("item_id") ? [row] : [row]);
  }
  if (table === "riders") return json(response, 200, [{ id: riderId, workspace_id: workspaceId, name: "Test Rider", active: true }]);
  if (table === "dispatch_run_lines") return json(response, 200, [{ id: dispatchLineId, workspace_id: workspaceId, run_id: runId, movement_id: movements[0].id }]);
  if (table === "dispatch_delivery_entry_times") return json(response, 200, []);
  if (table === "movement_entry_times") {
    const type = url.searchParams.get("type");
    const item = url.searchParams.get("item_id");
    const rows = movements.filter((row) => (!type || type === `eq.${row.type}`) && (!item || item === `eq.${row.item_id}`));
    return json(response, 200, rows, { "content-range": `0-${Math.max(rows.length - 1, 0)}/*` });
  }
  if (table === "movements") {
    if (request.method === "POST") {
      const incoming = await body(request);
      const rows = Array.isArray(incoming) ? incoming : [incoming];
      const inserted = [];
      for (const row of rows) {
        if (!movements.some((current) => current.id === row.id)) {
          movements.push(row);
          inserted.push({ id: row.id });
        }
      }
      return json(response, 201, inserted, { "content-range": `0-${Math.max(inserted.length - 1, 0)}/*` });
    }
    const rows = movements.filter((row) => {
      const item = url.searchParams.get("item_id");
      const type = url.searchParams.get("type");
      const filters = url.searchParams.getAll("created_at");
      return (!item || item === `eq.${row.item_id}`) && (!type || type === `eq.${row.type}`)
        && filters.filter((filter) => filter.startsWith("gte.")).every((filter) => row.created_at >= filter.slice(4))
        && filters.filter((filter) => filter.startsWith("lt.")).every((filter) => row.created_at < filter.slice(3));
    });
    return json(response, 200, rows, { "content-range": `0-${Math.max(rows.length - 1, 0)}/*` });
  }
  if (table === "daily_closing") {
    const sum = (type) => movements.filter((row) => row.type === type).reduce((total, row) => total + Number(row.qty), 0);
    const received = sum("in");
    const dispatched = sum("out");
    return json(response, 200, [{
      workspace_id: workspaceId,
      date: url.searchParams.get("date")?.replace(/^eq\./, "") ?? new Date().toISOString().slice(0, 10),
      client_id: clientId,
      client_name: "Test Client",
      item_id: itemId,
      item_name: "Test Item",
      unit: "units",
      opening: 0,
      in: received,
      out: dispatched,
      adjust: 0,
      closing: received - dispatched,
    }]);
  }
  return json(response, 404, { message: `Unknown table ${table}` });
});

server.listen(54321, "127.0.0.1");
