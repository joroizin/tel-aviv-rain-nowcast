/**
 * Cloudflare Pages Function: a thin, cached, read-only proxy for IMS radar data.
 *
 * The browser cannot read ims.gov.il directly (no CORS headers), so this function relays
 * exactly two things and nothing else:
 *
 *   GET /api/ims/manifest      -> the radar frame list (JSON)
 *   GET /api/ims/file/<path>   -> one radar image under /sites/default/files/ims_data/map_images/
 *
 * The file name makes it the handler for every /api/* request. All forecasting runs in the
 * browser, so each invocation only does I/O and stays far below the free plan's 10 ms CPU
 * limit. Everything else (the built app in ./dist) is served by Pages as static files
 * without invoking this script.
 */

/** The part of the Pages Functions context this handler uses. */
interface FunctionContext {
  request: Request;
  waitUntil(promise: Promise<unknown>): void;
}

const IMS_ORIGIN = "https://ims.gov.il";
const MANIFEST_PATH = "/radar_satellite/0";
const USER_AGENT = "TelAvivRainNowcast/1.0 (IMS Radar Analyzer)";

/** Only radar/satellite map images may be proxied. */
const IMAGE_PATH = /^\/sites\/default\/files\/ims_data\/map_images\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(png|gif|jpe?g)$/;

/** Radar scans arrive every 5 minutes; a short TTL keeps the frame list fresh. */
const MANIFEST_TTL_SEC = 30;
/** Image files are immutable once published (the timestamp is part of the file name). */
const IMAGE_TTL_SEC = 86_400;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

async function fetchManifest(): Promise<Response> {
  const upstream = await fetch(IMS_ORIGIN + MANIFEST_PATH, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    redirect: "follow",
  });
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !type.includes("json")) {
    return json({ detail: `IMS manifest request failed (HTTP ${upstream.status})` }, 502);
  }
  return new Response(upstream.body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": `public, max-age=${MANIFEST_TTL_SEC}`,
    },
  });
}

async function fetchImage(path: string): Promise<Response> {
  const upstream = await fetch(IMS_ORIGIN + path, {
    headers: { "user-agent": USER_AGENT, accept: "image/png, image/*" },
    redirect: "follow",
  });
  const type = upstream.headers.get("content-type") ?? "";
  if (upstream.status === 404) return json({ detail: "Radar frame not found" }, 404);
  if (!upstream.ok || !type.startsWith("image/")) {
    return json({ detail: `IMS radar fetch error (HTTP ${upstream.status})` }, 502);
  }
  return new Response(upstream.body, {
    headers: {
      "content-type": type,
      "cache-control": `public, max-age=${IMAGE_TTL_SEC}, immutable`,
    },
  });
}

/** Serve from the edge cache when possible so IMS sees few requests however many visitors there are. */
async function cached(request: Request, ctx: FunctionContext, load: () => Promise<Response>): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(new URL(request.url).origin + new URL(request.url).pathname, { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await load();
  if (response.ok) ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}

export async function onRequest(ctx: FunctionContext): Promise<Response> {
  const { request } = ctx;
  const { pathname } = new URL(request.url);
  if (request.method !== "GET") return json({ detail: "Method not allowed" }, 405, { allow: "GET" });

  try {
    if (pathname === "/api/health") return json({ status: "ok" });
    if (pathname === "/api/ims/manifest") return await cached(request, ctx, fetchManifest);
    if (pathname.startsWith("/api/ims/file/")) {
      const path = pathname.slice("/api/ims/file".length);
      if (!IMAGE_PATH.test(path)) return json({ detail: "Path not allowed" }, 400);
      return await cached(request, ctx, () => fetchImage(path));
    }
    return json({ detail: "Not found" }, 404);
  } catch (err) {
    return json({ detail: `Failed to reach ims.gov.il: ${err instanceof Error ? err.message : err}` }, 502);
  }
}
