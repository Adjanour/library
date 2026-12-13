import type { DB } from "../db.ts";
import { openFile } from "../open.ts";
import { HybridFileStore, loadCloudConfig } from "./cloud.ts";
import { LocalFileStore, type FileStore } from "./storage.ts";

export class FilesService {
  private readonly localStore = new LocalFileStore();
  private storePromise: Promise<FileStore> | null = null;

  constructor(private readonly db: DB) {}

  /**
   * The active blob store: hybrid (local → cache → R2) when cloud is
   * configured, plain local otherwise. Cached after first resolution;
   * connect/disconnect calls resetStore() to pick up changes.
   */
  store(): Promise<FileStore> {
    this.storePromise ??= loadCloudConfig(this.db).then((config) =>
      config ? new HybridFileStore(config) : this.localStore
    );
    return this.storePromise;
  }

  resetStore(): void {
    this.storePromise = null;
  }

  open(id: number) {
    return openFile(this.db, id);
  }
  item(id: number) {
    return this.db.getItem(id);
  }
}
