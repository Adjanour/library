import type { ReaderPreferences } from '$lib/readerPreferences';
import { httpTransport } from '$lib/runtime/transport';
import { bootstrap as loadBootstrap, type BootstrapResponse } from '$lib/runtime/bootstrap';
import { ApiError, httpStatusError, unreachableError } from '$lib/apiError';

const API = '';

export interface Item {
  id: number;
  title: string;
  authors: string;
  year: number;
  path: string;
  filename: string;
  type: string;
  category: string;
  tags: string;
  purpose: string;
  description: string;
  publisher?: string;
  language?: string;
  doi?: string;
  isbn?: string;
  arxiv_id?: string;
  content_hash?: string;
  size: number;
  added_at: string;
  match_snippet?: string | null;
  progress?: ReadingProgress | null;
}

export interface MetadataEvidence {
  field: string;
  value: string;
  source: 'pdf_embedded' | 'pdf_first_pages' | 'epub_opf' | 'filename' | 'ocr' | 'grobid' | 'crossref' | 'open_library' | 'manual';
  confidence: number;
  extractor_version: string;
}

export interface ContentIndexState {
  item_id: number;
  content_hash: string;
  status: 'indexed' | 'needs_ocr' | 'unavailable' | 'failed' | 'truncated';
  chunk_count: number;
  indexed_at: string;
  error: string;
}

export interface ContentIndexStats {
  indexed: number;
  truncated: number;
  needs_ocr: number;
  failed: number;
  unavailable: number;
  pending: number;
  total: number;
}

export interface ContentSearchResult {
  item: Item;
  location: string;
  heading: string;
  snippet: string;
}

export interface MetadataSuggestion {
  id: number;
  item_id: number;
  field: string;
  value: string;
  source: 'crossref' | 'open_library' | 'grobid';
  confidence: number;
  details_json: string;
  status: 'pending' | 'applied' | 'rejected';
  created_at: string;
}

export interface PendingMetadataSuggestion extends MetadataSuggestion {
  item: Item;
}

export interface ItemUpdate {
  title?: string;
  authors?: string;
  year?: number;
  category?: string;
  tags?: string;
  purpose?: string;
  description?: string;
}

export interface TagCount {
  name: string;
  count: number;
}

export interface CategoryCount {
  name: string;
  count: number;
}

export interface SearchResult {
  items: Item[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  next_cursor?: string | null;
  facets?: SearchFacets;
}

export interface SearchFacets {
  category: CategoryCount[];
  tag: TagCount[];
  purpose: TagCount[];
  type: TagCount[];
}

export interface Stats {
  total_items: number;
  by_type: Record<string, number>;
  by_category: Record<string, number>;
  by_year?: Record<string, number>;
  recent_added: Item[];
}

export interface AppSettings {
  scan_directories: string[];
  catalog_page_size?: number;
  platform: 'linux' | 'darwin' | 'windows';
  version: string;
  smoke_item_id?: number;
  smoke_prewarm?: boolean;
  reading_preferences?: ReaderPreferences;
  grobid_configured?: boolean;
  managed_library_root?: string;
}

export interface CloudStatus {
  configured: boolean;
  source: 'env' | 'settings' | null;
  bucket?: string;
  endpointHost?: string;
  region?: string;
  accessKeyHint?: string;
  latencyMs?: number;
}

export interface CloudTestResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
}

export interface CloudConnectInput {
  accountId?: string;
  endpoint?: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
}

export interface CloudSyncSummary {
  uploaded: number;
  alreadyPresent: number;
  bytesUploaded: number;
  error?: string;
}

export interface OrganizationEntry {
  id: number; batch_id: string; item_id: number; selected: number; status: string;
  work_type: 'book' | 'paper' | 'thesis' | 'needs_review'; destination_path: string;
  reason: string; confidence: number; result_json: string; item: Item;
}

export interface Collection {
  id: number;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
  item_count: number;
  preview_item_ids?: number[];
}

export interface ReadingProgress {
  item_id: number;
  status: string;
  progress_percent: number;
  current_page: number;
  total_pages: number;
  started_at: string;
  finished_at: string;
  last_read_at: string;
  location?: string | null;
}

export interface ReadingProgressUpdate {
  progress_percent: number;
  current_page: number;
  total_pages: number;
  location?: string | null;
}

export interface Bookmark {
  id: number;
  item_id: number;
  location: string;
  label: string;
  percent: number;
  created_at: string;
}
export interface Annotation { id: number; item_id: number; cfi_range: string; text: string; note: string; created_at: string; }

export interface ReadingSession {
  id: number;
  item_id: number;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  pages_read: number;
  last_activity_at: string | null;
}

export interface ReadingQueueItem {
  id: number;
  item_id: number | null;
  focusd_book_number: number | null;
  title: string;
  author: string;
  priority: number;
  added_at: string;
  file_path?: string;
  filename?: string;
  file_type?: string;
}

export interface DailyMinutes { date: string; minutes: number; }

export interface ReadingStatusEntry {
  item: Item;
  progress: ReadingProgress;
  today_minutes?: number;
  total_minutes?: number;
}

export interface ReadingDashboard {
  currently_reading: ReadingStatusEntry[];
  recent: ReadingStatusEntry[];
  queue: ReadingQueueItem[];
  total_read_books: number;
  total_reading_minutes: number;
  today_reading_minutes: number;
  week_reading_minutes: number;
  daily_minutes?: DailyMinutes[];
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  try {
    if (path !== '/api/bootstrap') await loadBootstrap();
    return await httpTransport.request(API + path, init);
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw unreachableError(cause instanceof Error ? cause.message : 'Network request failed');
  }
}

async function checked(res: Response): Promise<Response> {
  if (!res.ok) {
    const error = httpStatusError(res.status, res.statusText);
    // Surface the server's own explanation when it sent one (validation
    // failures, cloud connection errors) instead of a generic status line.
    try {
      const body = await res.clone().json() as { error?: unknown };
      if (typeof body?.error === 'string' && body.error.trim()) error.message = body.error;
    } catch { /* non-JSON error body: keep the generic message */ }
    throw error;
  }
  return res;
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await checked(await send(path, { signal }))).json();
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await send(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  return (await checked(res)).json();
}

async function del<T>(path: string): Promise<T> {
  const res = await send(path, { method: 'DELETE' });
  return (await checked(res)).json();
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await send(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return (await checked(res)).json();
}

async function patch<T>(path: string, body: unknown): Promise<T> {
  const res = await send(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return (await checked(res)).json();
}

export const api = {
  bootstrap: (_signal?: AbortSignal): Promise<BootstrapResponse> => loadBootstrap(),
  search: (q: string, opts?: { type?: string | string[]; category?: string | string[]; tag?: string | string[]; purpose?: string | string[]; status?: string; sort?: string; page?: number; limit?: number; cursor?: string }, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    for (const [key, value] of Object.entries({ type: opts?.type, category: opts?.category, tag: opts?.tag, purpose: opts?.purpose })) {
      if (Array.isArray(value)) value.filter(Boolean).forEach((entry) => params.append(key, entry));
      else if (value) params.set(key, value);
    }
    if (opts?.status) params.set('status', opts.status);
    if (opts?.sort) params.set('sort', opts.sort);
    if (opts?.page) params.set('page', String(opts.page));
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    return get<SearchResult>('/api/search?' + params, signal);
  },
  stats: (signal?: AbortSignal) => get<Stats>('/api/stats', signal),
  contentIndexStats: (signal?: AbortSignal) => get<ContentIndexStats>('/api/content-index/stats', signal),
  health: (signal?: AbortSignal) => get<Record<string, unknown>>('/api/health', signal),
  startupDiagnostics: (signal?: AbortSignal) => get<Record<string, unknown>>('/api/diagnostics/startup', signal),
  epubDiagnostics: (signal?: AbortSignal) => get<Record<string, unknown>[]>('/api/diagnostics/epub', signal),
  categories: (signal?: AbortSignal) => get<CategoryCount[]>('/api/categories', signal),
  open: (id: number) => post(`/api/open/${id}`),
  item: (id: number, signal?: AbortSignal) => get<Item>(`/api/items/${id}`, signal),
  updateItem: (id: number, updates: ItemUpdate) => put<Item>(`/api/items/${id}`, updates),
  metadataEvidence: (id: number, signal?: AbortSignal) => get<MetadataEvidence[]>(`/api/items/${id}/evidence`, signal),
  metadataSuggestions: (id: number, signal?: AbortSignal) => get<MetadataSuggestion[]>(`/api/items/${id}/suggestions`, signal),
  pendingMetadataSuggestions: (signal?: AbortSignal) => get<PendingMetadataSuggestion[]>('/api/metadata-suggestions/pending', signal),
  pendingMetadataSuggestionCount: (signal?: AbortSignal) => get<{ count: number }>('/api/metadata-suggestions/pending/count', signal),
  enrich: (id: number, allowTitleLookup = true) => post<{ saved: number; suggestions: MetadataSuggestion[] }>(`/api/items/${id}/enrich`, { allow_title_lookup: allowTitleLookup }),
  extractGrobid: (id: number) => post<{ saved: number; suggestions: MetadataSuggestion[] }>(`/api/items/${id}/extract-grobid`),
  resolveSuggestion: (id: number, apply: boolean) => post<Item | null>(`/api/metadata-suggestions/${id}/${apply ? 'apply' : 'reject'}`),
  relatedCopies: (id: number, signal?: AbortSignal) => get<Item[]>(`/api/items/${id}/related`, signal),
  searchContent: (q: string, limit = 8, signal?: AbortSignal) => get<ContentSearchResult[]>(`/api/search/content?q=${encodeURIComponent(q)}&limit=${limit}`, signal),
  contentIndexState: (id: number, signal?: AbortSignal) => get<ContentIndexState | null>(`/api/items/${id}/content-index`, signal),
  indexContent: (id: number, ocr = false) => post<{ status: ContentIndexState['status']; chunks: number; error: string }>(`/api/items/${id}/content-index`, { ocr }),
  bulkUpdate: (ids: number[], updates: ItemUpdate) => patch<{ batch_id: string; updated: number }>('/api/items/bulk', { ids, updates }),
  undoEdits: (batchId: string) => post<{ restored: number }>(`/api/edits/${batchId}/undo`),
  delete: (id: number) => del(`/api/items/${id}`),
  scan: () => post<{ indexed: number; total: number }>('/api/scan'),
  settings: (signal?: AbortSignal) => get<AppSettings>('/api/settings', signal),
  updateSettings: (settings: Pick<AppSettings, 'scan_directories' | 'catalog_page_size'>) => put<AppSettings>('/api/settings', settings),
  updateManagedLibraryRoot: (root: string) => put<{ managed_library_root: string }>('/api/settings/managed-library', { root }),
  enrichMissingMetadata: () => post<{ attempted: number; saved: number }>('/api/organization/enrich-missing'),
  prepareOrganization: () => post<{ id: string; entries: OrganizationEntry[] }>('/api/organization/prepare'),
  organizationBatch: (id: string) => get<{ id: string; entries: OrganizationEntry[] }>(`/api/organization/${id}`),
  applyOrganization: (id: string, itemIDs: number[]) => post<{ applied: number; skipped: number; errors: string[] }>(`/api/organization/${id}/apply`, { item_ids: itemIDs }),
  epubDiagnostic: (payload: Record<string, unknown>) => post<{ ok: true }>('/api/diagnostics/epub', payload),
  updateReadingPreferences: (preferences: ReaderPreferences) => put<ReaderPreferences>('/api/settings/reading', preferences),
  cloudStatus: (signal?: AbortSignal) => get<CloudStatus>('/api/settings/cloud', signal),
  testCloud: (input: CloudConnectInput) => post<CloudTestResult>('/api/settings/cloud/test', input),
  connectCloud: (input: CloudConnectInput) => put<CloudStatus>('/api/settings/cloud', input),
  disconnectCloud: () => del<CloudStatus>('/api/settings/cloud'),
  syncCloud: () => post<CloudSyncSummary>('/api/cloud/sync', {}),
  quit: () => post<{ status: string }>('/api/quit'),
  tags: (signal?: AbortSignal) => get<TagCount[]>('/api/tags', signal),
  purposes: (signal?: AbortSignal) => get<TagCount[]>('/api/purposes', signal),

  // Collections
  collections: (signal?: AbortSignal) => get<Collection[]>('/api/collections', signal),
  collection: (id: number, signal?: AbortSignal) => get<Collection>(`/api/collections/${id}`, signal),
  collectionItems: (id: number, signal?: AbortSignal) => get<Item[]>(`/api/collections/${id}/items`, signal),
  createCollection: (name: string, description = '') =>
    post<Collection>('/api/collections', { name, description }),
  updateCollection: (id: number, name: string, description: string) =>
    put<Collection>(`/api/collections/${id}`, { name, description }),
  deleteCollection: (id: number) => del(`/api/collections/${id}`),
  addToCollection: (collectionId: number, itemId: number) =>
    post(`/api/collections/${collectionId}/items`, { item_id: itemId }),
  removeFromCollection: (collectionId: number, itemId: number) =>
    del(`/api/collections/${collectionId}/items/${itemId}`),
  reorderCollection: (collectionId: number, ids: number[]) => post(`/api/collections/${collectionId}/reorder`, { ids }),

  // Reading progress
  readingProgress: (id: number, signal?: AbortSignal) => get<ReadingProgress>(`/api/reading/progress/${id}`, signal),
  updateProgress: (id: number, progress: ReadingProgressUpdate) => post<ReadingProgress>(`/api/reading/progress/${id}`, progress),
  readingDashboard: (signal?: AbortSignal) => get<ReadingDashboard>('/api/reading/dashboard', signal),

  // Reading sessions
  startReading: (id: number) => post<ReadingSession>(`/api/reading/start/${id}`),
  heartbeatReading: (id: number) => post<{ active: boolean }>(`/api/reading/heartbeat/${id}`),
  bookmarks: (id: number) => get<Bookmark[]>(`/api/reading/bookmarks/${id}`),
  addBookmark: (id: number, bookmark: Pick<Bookmark, 'location' | 'label' | 'percent'>) => post<Bookmark>(`/api/reading/bookmarks/${id}`, bookmark),
  removeBookmark: (id: number, location: string) => del<{ removed: boolean }>(`/api/reading/bookmarks/${id}?location=${encodeURIComponent(location)}`),
  annotations: (id: number) => get<Annotation[]>(`/api/reading/annotations/${id}`),
  addAnnotation: (id: number, annotation: Pick<Annotation, 'cfi_range' | 'text' | 'note'>) => post<Annotation>(`/api/reading/annotations/${id}`, annotation),
  removeAnnotation: (id: number, range: string) => del<{ removed: boolean }>(`/api/reading/annotations/${id}?cfi_range=${encodeURIComponent(range)}`),
  stopReading: (id: number, pagesRead?: number) => post(`/api/reading/stop/${id}`, { pages_read: pagesRead || 0 }),
  readingSessions: (id: number, signal?: AbortSignal) => get<ReadingSession[]>(`/api/reading/sessions/${id}`, signal),

  // Reading queue
  readingQueue: (signal?: AbortSignal) => get<ReadingQueueItem[]>('/api/reading/queue', signal),
  addToQueue: (item: Partial<ReadingQueueItem>) => post('/api/reading/queue', item),
  removeFromQueue: (id: number) => del(`/api/reading/queue/${id}`),
  reorderQueue: (ids: number[]) => post('/api/reading/queue/reorder', { ids }),

  // Finish & sync
  finishReading: (id: number) => post<{ status: string; next_item_id: number | null }>(`/api/reading/finish/${id}`),
  dropReading: (id: number) => post(`/api/reading/drop/${id}`),
  syncFocusd: () => post<{ added: number }>('/api/reading/sync-focusd'),

  // Readest sync
  readestStatus: () => get<ReadestStatus>('/api/reading/readest-status'),
  syncReadest: () => post<ReadestSyncResult>('/api/reading/sync-readest'),
};

export interface ReadestStatus {
  enabled: boolean;
  last_sync_at: string | null;
  total_books: number;
  currently_reading: number;
}

export interface ReadestSyncResult {
  success: boolean;
  message: string;
  synced_at: string;
  total_books: number;
  matched_books: number;
  unmatched_books: number;
  updated_progress: number;
  books: ReadestSyncedBook[];
}

export interface ReadestSyncedBook {
  hash: string;
  title: string;
  library_item_id: number;
  current_page: number;
  total_pages: number;
  progress_percent: number;
  match_strategy: string;
  confidence: number;
}
