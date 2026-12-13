// Identifier extraction from filenames and document text.
// Pure functions — no I/O — so they can be unit-tested directly.

export const ARXIV_ID = /(?<!\d)\d{4}\.\d{4,}(v\d+)?/;
export const DOI = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;
export const ISBN_CANDIDATE =
  /(?:ISBN(?:-1[03])?\s*:?\s*)?((?:97[89][\s-]?)?\d[\d\s-]{8,16}[\dXx])/gi;

export function validISBN(value: string): boolean {
  if (value.length === 10) {
    let total = 0;
    for (let i = 0; i < 10; i++) {
      const char = value[i]!;
      const digit = i === 9 && char === "X" ? 10 : Number(char);
      if (!Number.isInteger(digit)) return false;
      total += (10 - i) * digit;
    }
    return total % 11 === 0;
  }
  if (value.length === 13) {
    let total = 0;
    for (let i = 0; i < 13; i++) {
      const digit = Number(value[i]);
      if (!Number.isInteger(digit)) return false;
      total += digit * (i % 2 === 0 ? 1 : 3);
    }
    return total % 10 === 0;
  }
  return false;
}

export function extractIdentifiers(text: string): {
  doi: string;
  isbn: string;
  arxiv_id: string;
} {
  const doiMatch = text.match(DOI)?.[0] ?? "";
  const doi = doiMatch.replace(/[.,;:]+$/, "").replace(/\)+$/, (suffix) => {
    const prefix = doiMatch.slice(0, -suffix.length);
    const opens = (prefix.match(/\(/g) ?? []).length;
    const closes = (prefix.match(/\)/g) ?? []).length;
    return opens > closes ? suffix.slice(0, opens - closes) : "";
  });
  let isbn = "";
  for (const match of text.matchAll(ISBN_CANDIDATE)) {
    const candidate = (match[1] ?? "").replace(/[\s-]/g, "").toUpperCase();
    if (validISBN(candidate)) {
      isbn = candidate;
      break;
    }
  }
  const arxiv_id = text.match(ARXIV_ID)?.[0] ?? "";
  return { doi, isbn, arxiv_id };
}
