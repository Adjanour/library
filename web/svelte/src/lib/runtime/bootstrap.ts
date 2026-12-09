import { httpTransport } from './transport';
import { ApiError, unreachableError } from '$lib/apiError';
import { configurePerformanceTraceBridge } from '$lib/performanceTrace';

export interface BootstrapResponse {
  protocol_version: string;
  app_version: string;
  runtime_mode: 'browser' | 'desktop';
  platform: string;
  capabilities: Record<string, boolean>;
  schema_version: number;
  lifecycle_state: string;
}

let cached: BootstrapResponse | null = null;
let pending: Promise<BootstrapResponse> | null = null;

export async function bootstrap(force = false): Promise<BootstrapResponse> {
  if (cached && !force) return cached;
  if (pending && !force) return pending;
  pending = (async () => {
    let response: Response;
    try {
      response = await httpTransport.request('/api/bootstrap');
    } catch (cause) {
      throw unreachableError(
        cause instanceof Error ? cause.message : 'Bootstrap request failed',
      );
    }
    if (!response.ok) {
      const detail = `Bootstrap failed (${response.status})`;
      throw response.status >= 502
        ? unreachableError(detail)
        : new ApiError('The Library runtime failed to start.', detail, response.status);
    }
    cached = await response.json() as BootstrapResponse;
    configurePerformanceTraceBridge(cached.capabilities.performance_trace === true);
    return cached;
  })().finally(() => { pending = null; });
  return pending;
}

export function resetBootstrap(): void { cached = null; pending = null; }
