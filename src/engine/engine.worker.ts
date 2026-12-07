/** Web Worker entry point: keeps the radar decoding and optical-flow work off the UI thread. */

import { NowcastService, type NowcastResult } from "./service";

export interface EngineRequest {
  id: number;
  lat: number;
  lon: number;
  refresh: boolean;
}

export type EngineReply =
  | { id: number; ok: true; result: NowcastResult }
  | { id: number; ok: false; error: string };

interface WorkerScope {
  onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
  postMessage(message: EngineReply): void;
}

const scope = self as unknown as WorkerScope;
const service = new NowcastService();

scope.onmessage = async (event) => {
  const { id, lat, lon, refresh } = event.data;
  try {
    scope.postMessage({ id, ok: true, result: await service.getNowcast(lat, lon, refresh) });
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
