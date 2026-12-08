import { traceRequest } from "$lib/performanceTrace";

export interface Transport {
  request(path: string, init?: RequestInit): Promise<Response>;
}

/** Browser preview and desktop both use the same HTTP boundary. */
export const httpTransport: Transport = {
  request: (path, init) => traceRequest(path, init?.method ?? "GET", () => fetch(path, init))
};
