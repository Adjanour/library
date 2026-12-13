import { resolveCandidates } from "./enrichment.ts";
import type { MetadataSuggestion } from "../types.ts";

type Candidate = Omit<MetadataSuggestion, "id" | "item_id" | "status" | "created_at" | "resolved_at">;

function candidate(
  field: Candidate["field"],
  value: string,
  source: Candidate["source"],
  confidence: number,
  provider: string,
): Candidate {
  return {
    field,
    value,
    source,
    confidence,
    details_json: JSON.stringify({ provider, matched_by: "test" }),
  };
}

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
}

Deno.test("enrichment: duplicate values from two providers merge into one suggestion", () => {
  const merged = resolveCandidates([
    candidate("title", "Deep Work", "crossref", 0.72, "Crossref"),
    candidate("title", "deep  work", "open_library", 0.72, "Open Library"),
  ]);
  assert(merged.length === 1, "one merged title suggestion");
  const details = JSON.parse(merged[0]!.details_json) as { providers?: string[] };
  assert(details.providers?.includes("Crossref") === true, "crossref recorded");
  assert(details.providers?.includes("Open Library") === true, "open library recorded");
});

Deno.test("enrichment: DOI duplicates merge case-insensitively with max confidence", () => {
  const merged = resolveCandidates([
    candidate("doi", "10.1000/XYZ123", "crossref", 0.99, "Crossref"),
    candidate("doi", "10.1000/xyz123", "open_library", 0.72, "Open Library"),
  ]);
  assert(merged.length === 1, "one merged doi suggestion");
  assert(merged[0]!.confidence === 0.99, "max confidence wins");
});

Deno.test("enrichment: conflicting values for a field stay separate for review", () => {
  const merged = resolveCandidates([
    candidate("authors", "Cal Newport", "crossref", 0.72, "Crossref"),
    candidate("authors", "Newport, Cal", "open_library", 0.72, "Open Library"),
  ]);
  assert(merged.length === 2, "conflicts preserved as separate suggestions");
});
