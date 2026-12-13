import {
  cleanAuthorList,
  extractAuthors,
  extractTitle,
  extractYear,
  normalizeWorkKey,
  splitTitleAuthor,
  titleCaseFilename,
} from "./naming.ts";
import { extractIdentifiers } from "./identifiers.ts";
import { guessCategory, guessPurpose, guessTags } from "./taxonomy.ts";

function assertEq<T>(actual: T, expected: T, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
}

Deno.test("naming: Title - Author layout", () => {
  const split = splitTitleAuthor("Deep Work - Cal Newport.epub");
  assertEq(split.title, "Deep Work", "title");
  assertEq(split.authors, "Cal Newport", "authors");
});

Deno.test("naming: Author — Title layout", () => {
  const split = splitTitleAuthor("Cal Newport — Deep Work.epub");
  assertEq(split.title, "Deep Work", "title");
  assertEq(split.authors, "Cal Newport", "authors");
});

Deno.test("naming: Unknown author placeholders are stripped, never kept as author", () => {
  const suffix = splitTitleAuthor("Principia Mathematica 1 - Unknown author.epub");
  assertEq(suffix.authors, "", "suffix authors empty");
  assert(!/unknown/i.test(suffix.title), "suffix title has no Unknown");
  assert(suffix.title.includes("Principia Mathematica"), "title keeps work name");

  const parens = extractAuthors("(Unknown author) Some Book.pdf");
  assertEq(parens, "", "parens unknown author filtered");
});

Deno.test("naming: extractTitle and titleCaseFilename", () => {
  assertEq(extractTitle("the_art_of_war.pdf"), "the art of war", "extractTitle keeps case");
  assertEq(titleCaseFilename("the_art_of_war.pdf"), "The Art Of War", "titleCaseFilename");
  assertEq(
    extractTitle("Deep Work - Cal Newport (z-library.sk).epub"),
    "Deep Work",
    "download-site marks stripped",
  );
});

Deno.test("naming: filename parens are not authors unless name-shaped", () => {
  assertEq(extractAuthors("(Cal Newport) Deep Work.pdf"), "Cal Newport", "real paren author kept");
  assertEq(extractAuthors("(For Software Engineering) Some Book.pdf"), "", "series phrase rejected");
  assertEq(extractAuthors("Some Book - Wikipedia.pdf"), "", "wikipedia token rejected");
});

Deno.test("naming: cleanAuthorList drops placeholders and numeric junk from any source", () => {
  assertEq(cleanAuthorList("Unknown author"), "", "opf unknown creator dropped");
  assertEq(cleanAuthorList("Cal Newport, Unknown author"), "Cal Newport", "mixed list cleaned");
  assertEq(cleanAuthorList("1997"), "", "numeric author dropped");
  assertEq(cleanAuthorList("Newport, Cal"), "Newport, Cal", "comma names preserved");
});

Deno.test("naming: extractYear from arXiv id and filename year", () => {
  assertEq(extractYear("1706.03762 Attention Is All You Need.pdf"), 2017, "arxiv year");
  assertEq(extractYear("Some Book (2020).pdf"), 2020, "paren year");
  assertEq(extractYear("No Year Here.pdf"), 0, "no year");
});

Deno.test("naming: normalizeWorkKey groups copies of the same work", () => {
  const a = normalizeWorkKey("Deep Work", "Cal Newport");
  const b = normalizeWorkKey("deep work!", "Newport, Cal");
  assertEq(a, b, "same work, different formatting");
  assert(normalizeWorkKey("Deep Work", "Cal Newport") !== normalizeWorkKey("Deep Work", "Someone Else"), "different author differs");
  assert(normalizeWorkKey("The Art of War", "Sun Tzu") !== normalizeWorkKey("Deep Work", "Cal Newport"), "different books differ");
});

Deno.test("identifiers: DOI, ISBN checksum, arXiv", () => {
  const found = extractIdentifiers(
    "doi:10.1000/xyz123. See also ISBN 978-3-16-148410-0 and arXiv:1706.03762",
  );
  assertEq(found.doi, "10.1000/xyz123", "doi trailing period stripped");
  assertEq(found.isbn, "9783161484100", "isbn normalized");
  assertEq(found.arxiv_id, "1706.03762", "arxiv id");

  const invalid = extractIdentifiers("ISBN 9783161484101");
  assertEq(invalid.isbn, "", "bad checksum rejected");
});

Deno.test("taxonomy: category guessing is first-match by rule priority", () => {
  assertEq(
    guessCategory("Introduction to Algorithms", "/books/intro.pdf", "intro.pdf"),
    "algorithms",
    "algorithms category",
  );
  assertEq(
    guessCategory("Operating System Concepts", "/books/osc.pdf", "osc.pdf"),
    "systems",
    "systems category",
  );
  assertEq(guessCategory("Deep Work", "/books/deep.pdf", "deep.pdf"), "", "no match stays empty");
});

Deno.test("taxonomy: tags include edition and format markers", () => {
  const tags = guessTags("Deep Work Complete Guide", "/books/deep.pdf", "deep-work 2nd edition.pdf", ".epub")
    .split(",");
  assert(tags.includes("ebook"), "epub tag");
  assert(tags.includes("comprehensive"), "complete -> comprehensive");
  assert(tags.includes("guide"), "guide tag");
  assert(tags.includes("2nd-edition"), "edition tag");
});

Deno.test("taxonomy: purpose precedence", () => {
  assertEq(
    guessPurpose("Cracking the Coding Interview", "", "", "", "cracking.pdf"),
    "interview-prep",
    "interview purpose wins first",
  );
  assertEq(
    guessPurpose("A Brief History of Time", "history", "", "", "history.pdf"),
    "reading",
    "fallback purpose",
  );
});
