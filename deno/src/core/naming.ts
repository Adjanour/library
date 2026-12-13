// Filename grammar: turning download-site filenames into title/author/year.
// Pure functions — no I/O. Extracted from scanner.ts with the naming-quality
// fixes: "Unknown author" placeholder tokens are stripped everywhere, and
// normalizeWorkKey provides the identity key for grouping copies/editions
// of the same work (foundation for work-level dedupe in the catalog).

import { basename, extname } from "@std/path";
import { ARXIV_ID } from "./identifiers.ts";

export const YEAR_RE = /\b(?:19|20)\d{2}\b(?![.,]\d)/;
export const AUTHOR_PARENS = /\(([^)]+)\)/g;
export const ZLIBRARY_SK = /\s*\(z-library\.sk.*?\)\s*/g;
export const ZLIB_ORG = /\s*\(z-lib\.org.*?\)\s*/g;
export const ONELIB_SK = /\s*\(1lib\.sk.*?\)\s*/g;
export const ZLIBRARY_CAP = /\s*\(Z-Library\)\s*/g;
export const TRAILING_NUMS = /\s*\(\d+\)\s*$/g;
export const PARENS = /\([^)]*\)/g;
export const CLEAN_TITLE = /[_\-,.]+/g;
export const WHITESPACE = /\s+/g;
const UNKNOWN_AUTHOR = /\bunknown authors?\b/gi;

const AUTHORISH = /^[A-Z][\p{L} .,'’&;–—-]{1,79}$/u;
const AUTHOR_SUBTITLE_NOUNS =
  /\b(edition|handbook|handbooks|guide|guides|introduction|intro|primer|principles|notes|note|volume|part|version|series|review|tutorial|coursework|course)\b/i;

const NON_AUTHOR_TOKENS = new Set([
  "wikipedia",
  "wikimedia",
  "unknown",
  "various",
  "home",
  "anonymous",
]);

export function looksLikeAuthor(segment: string): boolean {
  const s = segment.trim();
  if (!s || s.length > 80) return false;
  if (!AUTHORISH.test(s)) return false;
  if (NON_AUTHOR_TOKENS.has(s.toLowerCase())) return false;
  // Articles must be standalone words; "A." in "A. M. Turing" is an initial.
  if (/^(?:a|an|the)\s/i.test(s)) return false;
  if (AUTHOR_SUBTITLE_NOUNS.test(s)) return false;
  // Subtitle prose usually carries lowercase stop words between its words;
  // author lists are name tokens, initials, and separators like "and"/"&".
  // Single-letter tokens are initials ("A. M. Turing"), not articles.
  const stopwordText = s
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.replace(/[^a-z]/g, "").length > 1)
    .join(" ");
  if (/\b(the|of|with|for|in|on|to|from|by|at|an)\b/.test(stopwordText)) return false;
  const words = s.split(/\s+/);
  if (words.length > 12) return false;
  return true;
}

export function splitTitleAuthor(
  filename: string,
): { title: string; authors: string } {
  let stem = basename(filename, extname(filename));
  stem = stem.replaceAll(ZLIBRARY_SK, "");
  stem = stem.replaceAll(ZLIB_ORG, "");
  stem = stem.replaceAll(ONELIB_SK, "");
  stem = stem.replaceAll(ZLIBRARY_CAP, "");
  // "Unknown author" is a placeholder some sources embed in filenames
  // ("Title - Unknown author", "Unknown author - Title"); it is never a
  // real author and pollutes both the title and the authors field.
  stem = stem.replaceAll(UNKNOWN_AUTHOR, " ");
  stem = stem.replaceAll(TRAILING_NUMS, "");
  stem = stem.replaceAll(PARENS, "");
  stem = stem.replaceAll(WHITESPACE, " ").trim();
  // Collapse separators left behind by placeholder removal ("Title - .epub").
  stem = stem.replace(/\s*-\s*$/, "").replace(/^\s*-\s*/, "").trim();

  // Legacy library layout: "Author — Title" (em dash separates author first).
  const emDash = stem.split(" — ");
  if (emDash.length === 2 && looksLikeAuthor(emDash[0]!)) {
    return { title: emDash[1]!.trim(), authors: emDash[0]!.trim() };
  }
  // Migration layout: "Title - Author" (the last " - " segment is the author).
  const hyphen = stem.lastIndexOf(" - ");
  if (hyphen > 0) {
    const authorPart = stem.slice(hyphen + 3);
    const titlePart = stem.slice(0, hyphen);
    if (looksLikeAuthor(authorPart)) {
      return { title: titlePart.trim(), authors: authorPart.trim() };
    }
  }
  return { title: stem, authors: "" };
}

export function extractTitle(filename: string): string {
  let title = splitTitleAuthor(filename).title;
  title = title.replaceAll(CLEAN_TITLE, " ");
  title = title.replaceAll(WHITESPACE, " ");
  return title.trim();
}

export function titleCaseFilename(filename: string): string {
  let name = basename(filename, extname(filename));
  name = name.replaceAll(UNKNOWN_AUTHOR, " ");
  name = name.replaceAll(/[_\-\.]/g, " ");
  const words = name.split(/\s+/).filter(Boolean);
  const result = words.map((w) =>
    w.length > 0 ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w
  ).join(" ");
  return result.length < 5 ? `Untitled - ${filename}` : result;
}

/**
 * Clean an author list from any source (embedded metadata included):
 * drops placeholder segments ("Unknown author", "Anonymous") and pure
 * numbers that leaked in as creators. Comma-joined lists are preserved.
 */
export function cleanAuthorList(authors: string | undefined): string {
  if (!authors) return "";
  return authors
    .split(",")
    .map((part) => part.trim())
    .filter((part) =>
      part.length > 0 && !/^(unknown|anonymous)\b/i.test(part) && !/^\d+$/.test(part)
    )
    .join(", ");
}

export function extractAuthors(filename: string): string {
  const split = splitTitleAuthor(filename);
  if (split.authors) return split.authors;
  const matches = [...filename.matchAll(AUTHOR_PARENS)];
  if (matches.length > 0) {
    // Parenthesized groups are a legacy author signal ("(John) and (Jane)",
    // "(Gang of Four)"), but junk also appears there ("(1997)",
    // "(For Software Engineering)"). Reject pure numbers, placeholder
    // tokens, and candidates led by a stop word; keep everything else.
    const stopLead = new Set(["the", "a", "an", "of", "for", "in", "on", "at", "to", "from", "by", "with"]);
    const authors = matches
      .map((m) => m[1])
      .filter((c): c is string => {
        if (!c || c.length <= 3 || c.includes(".") || /unknown author/i.test(c)) return false;
        const trimmed = c.trim();
        if (/^\d+$/.test(trimmed) || NON_AUTHOR_TOKENS.has(trimmed.toLowerCase())) return false;
        const firstWord = (trimmed.split(/\s+/)[0] ?? "").toLowerCase().replace(/[^a-z]/g, "");
        return !(firstWord.length > 1 && stopLead.has(firstWord));
      });
    if (authors.length > 0) return authors.join(", ");
  }
  return "";
}

export function extractYear(filename: string): number {
  const arxiv = ARXIV_ID.exec(filename);
  if (arxiv) {
    const year = 2000 + parseInt(arxiv[0].slice(0, 2));
    if (year >= 2007 && year <= 2030) return year;
  }
  const matches = filename.replace(ARXIV_ID, "").match(YEAR_RE);
  if (matches) {
    const year = parseInt(matches[0]);
    if (year >= 1900 && year <= 2030) return year;
  }
  return 0;
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeTitleKey(title: string): string {
  return fold(title)
    .split(" ")
    .filter((word) => word && word !== "the" && word !== "a" && word !== "an")
    .join(" ");
}

export function primaryAuthorKey(authors: string): string {
  const first = (authors.split(/[;,]/)[0] ?? "").replace(/\b(and|&)\b.*$/i, "").trim();
  const tokens = fold(first).split(" ").filter(Boolean);
  return tokens[tokens.length - 1] ?? "";
}

/**
 * Identity key for grouping copies/editions of the same work.
 * Title-driven with the primary author's surname appended when known;
 * identifiers (DOI/ISBN) remain the stronger join when present.
 */
export function normalizeWorkKey(title: string, authors: string): string {
  const titleKey = normalizeTitleKey(title);
  const authorKey = primaryAuthorKey(authors);
  return authorKey ? `${titleKey}|${authorKey}` : titleKey;
}
