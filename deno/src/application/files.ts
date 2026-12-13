import type { DB } from "../db.ts";
import { openFile } from "../open.ts";
import { LocalFileStore, type FileStore } from "./storage.ts";

export class FilesService {
  // Blob resolution seam: local disk today; a hybrid R2-backed store
  // implements the same interface when cloud sync is enabled, with no
  // route or frontend changes.
  readonly store: FileStore = new LocalFileStore();

  constructor(private readonly db: DB) {}
  open(id: number) {
    return openFile(this.db, id);
  }
  item(id: number) {
    return this.db.getItem(id);
  }
}
