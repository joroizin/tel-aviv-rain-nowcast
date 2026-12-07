/**
 * Data access for the UI. The nowcast is computed in the browser by the engine Web Worker
 * (src/engine); the only network calls are to the same-origin IMS proxy under /api/ims.
 */

import {
  DEFAULT_LOCATION,
  NOWCAST_HORIZON_MINUTES,
  RADAR_BOUNDS,
  TEL_AVIV_PRESETS,
  boundsToLeaflet,
  getColorbarLegend,
} from "./engine/config";
import type { EngineReply, EngineRequest } from "./engine/engine.worker";
import { AppConfigResponse, NowcastResponse } from "./types";

export async function fetchConfig(): Promise<AppConfigResponse> {
  return {
    default_location: DEFAULT_LOCATION,
    presets: TEL_AVIV_PRESETS,
    colorbar: getColorbarLegend(),
    bounds: Object.fromEntries(Object.entries(RADAR_BOUNDS).map(([k, v]) => [k, boundsToLeaflet(v)])),
    horizon_minutes: NOWCAST_HORIZON_MINUTES,
  };
}

interface Pending {
  resolve: (value: NowcastResponse) => void;
  reject: (reason: Error) => void;
}

let worker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<number, Pending>();

/** Object URLs of forecast overlay PNGs, keyed by radar frame id. */
const overlayUrls = new Map<string, string>();
/** How long a superseded overlay stays loadable, so a map still showing it can finish. */
const OVERLAY_RETIRE_MS = 60_000;

function attachOverlayUrls(reply: Extract<EngineReply, { ok: true }>): NowcastResponse {
  const { response, overlays } = reply.result;
  const current = new Set(overlays.map((o) => o.frameId));
  for (const { frameId, png } of overlays) {
    if (!overlayUrls.has(frameId)) {
      overlayUrls.set(frameId, URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" })));
    }
  }
  for (const [frameId, url] of overlayUrls) {
    if (current.has(frameId)) continue;
    overlayUrls.delete(frameId);
    window.setTimeout(() => URL.revokeObjectURL(url), OVERLAY_RETIRE_MS);
  }
  for (const frame of response.radar_frames) {
    if (frame.kind === "forecast") frame.url = overlayUrls.get(frame.id) ?? "";
  }
  return response;
}

function failAll(message: string): void {
  for (const { reject } of pending.values()) reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./engine/engine.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<EngineReply>) => {
    const reply = event.data;
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    if (reply.ok) request.resolve(attachOverlayUrls(reply));
    else request.reject(new Error(reply.error));
  };
  created.onerror = (event) => {
    // Start from a clean worker on the next request
    failAll(event.message || "The forecast engine failed to load.");
    created.terminate();
    if (worker === created) worker = null;
  };
  worker = created;
  return created;
}

export function fetchNowcast(lat: number, lon: number, refresh = false): Promise<NowcastResponse> {
  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, { resolve, reject });
    const request: EngineRequest = { id, lat, lon, refresh };
    try {
      getWorker().postMessage(request);
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
