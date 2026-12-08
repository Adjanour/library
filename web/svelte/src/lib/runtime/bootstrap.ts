import { httpTransport } from './transport';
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
  pending = httpTransport.request('/api/bootstrap')
    .then(async (response) => {
      if (!response.ok) throw new Error(`Bootstrap failed (${response.status})`);
      cached = await response.json() as BootstrapResponse;
      configurePerformanceTraceBridge(cached.capabilities.performance_trace === true);
      return cached;
    })
    .finally(() => { pending = null; });
  return pending;
}

export function resetBootstrap(): void { cached = null; pending = null; }
