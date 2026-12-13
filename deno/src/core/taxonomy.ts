// Category/tag/purpose guessing from title+path+filename.
// Extracted verbatim from scanner.ts (behavior locked by taxonomy_test.ts);
// the rules are data (CATEGORY_RULES / TAG_MAP) so they can be tuned and
// tested without touching the scanning pipeline.

import { ARXIV_ID } from "./identifiers.ts";

function wordBoundaryPattern(p: string): RegExp {
  const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Tolerate simple plurals so "algorithm" matches "algorithms" too.
  return new RegExp(`\\b${escaped}(?:s|es)?\\b`, "i");
}

const CATEGORY_RULES: { patterns: string[]; category: string }[] = [
  { patterns: ["thesis", "dissertation"], category: "thesis" },
  {
    patterns: ["papers", "research", "arxiv", "proceedings", "journal"],
    category: "research",
  },
  {
    patterns: ["interview", "leetcode", "dsa", "coding interview"],
    category: "interview-prep",
  },
  {
    patterns: ["compiler", "interpreters", "programming language", "parser"],
    category: "compilers",
  },
  {
    patterns: ["operating system", "linux kernel", "unix", "kernel"],
    category: "systems",
  },
  { patterns: ["network", "tcp", "http", "protocol"], category: "networking" },
  {
    patterns: ["database", "sql", "postgresql", "nosql", "redis", "mongodb"],
    category: "databases",
  },
  {
    patterns: [
      "machine learning",
      "deep learning",
      "neural",
      "artificial intelligence",
      "llm",
      "large language model",
      "transformer",
      "natural language processing",
      "nlp",
      "computer vision",
      "data science",
    ],
    category: "machine-learning",
  },
  {
    patterns: [
      "security",
      "cryptography",
      "cybersecurity",
      "vulnerability",
      "penetration",
    ],
    category: "security",
  },
  {
    patterns: ["docker", "kubernetes", "devops", "ci cd", "terraform", "ansible"],
    category: "devops",
  },
  { patterns: ["algorithm", "data structure"], category: "algorithms" },
  {
    patterns: ["design pattern", "software design", "clean code", "refactoring"],
    category: "software-design",
  },
  {
    patterns: [
      "haskell", "ocaml", "elixir", "erlang", "clojure", "lisp", "scheme",
      "functional programming", "lambda calculus",
    ],
    category: "functional-programming",
  },
  {
    patterns: ["rust", "zig", "systems programming"],
    category: "systems-programming",
  },
  {
    patterns: ["architecture", "distributed system", "microservice", "scalability"],
    category: "system-design",
  },
  {
    patterns: ["python", "django", "pandas", "numpy"],
    category: "python",
  },
  { patterns: ["golang"], category: "go" },
  {
    patterns: [
      "javascript", "react", "vue", "typescript", "node", "web",
      "css", "html", "svelte",
    ],
    category: "web-dev",
  },
  {
    patterns: ["management", "agile", "project management", "scrum", "leadership"],
    category: "management",
  },
  {
    patterns: [
      "math", "numerical", "geometry", "statistics", "linear algebra",
      "calculus", "probability",
    ],
    category: "mathematics",
  },
  {
    patterns: ["physics", "quantum", "mechanics", "thermodynamics"],
    category: "physics",
  },
  {
    patterns: ["biology", "genetics", "neuroscience", "evolution"],
    category: "biology",
  },
  {
    patterns: ["philosophy", "african", "nkrumah", "pan african", "stoic", "ethics"],
    category: "philosophy",
  },
  {
    patterns: ["history", "historical", "ancient", "medieval"],
    category: "history",
  },
  {
    patterns: ["economics", "finance", "investing", "stock", "trading"],
    category: "economics",
  },
  {
    patterns: ["productivity", "habit", "mindfulness", "essentialism"],
    category: "self-help",
  },
  {
    patterns: ["fiction", "novel", "science fiction", "fantasy"],
    category: "fiction",
  },
];

// Library boilerplate that must never contribute a category or tag match:
// container folders, author placeholders, years, ISBNs, download-site marks.
const PATH_NOISE =
  /(managed ?library|\/books?\/|\/papers?\/|\/theses?\/|unknown authors?|\b(19|20)\d{2}\b|\[\d+\]|z-?lib[a-z.]*)/gi;

export function guessCategory(title: string, path: string, filename: string): string {
  const haystack = `${title} ${path} ${filename}`
    .toLowerCase()
    .replaceAll(PATH_NOISE, " ");

  for (const rule of CATEGORY_RULES) {
    for (const p of rule.patterns) {
      if (wordBoundaryPattern(p).test(haystack)) {
        return rule.category;
      }
    }
  }
  return "";
}

const TAG_MAP: Record<string, string> = {
  "textbook": "textbook",
  "cookbook": "cookbook",
  "guide": "guide",
  "handbook": "handbook",
  "tutorial": "tutorial",
  "interview": "interview",
  "reference": "reference",
  "beginner": "beginner",
  "advanced": "advanced",
  "practical": "practical",
  "theory": "theory",
  "case study": "case-study",
  "real-world": "real-world",
  "production": "production",
  "classic": "classic",
  "foundational": "foundational",
  "survey": "survey",
  "introduction": "introductory",
  "complete": "comprehensive",
  "modern": "modern",
};

const TAG_WORD = /\b[\w'’-]+\b/g;

export function guessTags(title: string, path: string, filename: string, ext: string): string {
  const haystack = `${title} ${filename} ${path}`
    .toLowerCase()
    .replaceAll(PATH_NOISE, " ");
  const words = new Set(haystack.match(TAG_WORD) ?? []);

  const tags: string[] = [];
  for (const [keyword, tag] of Object.entries(TAG_MAP)) {
    // Word-boundary match on the keyword's own tokens ("case study" needs
    // both words adjacent, so check phrase keywords on the haystack first).
    if (keyword.includes(" ")) {
      if (haystack.includes(keyword)) tags.push(tag);
    } else if (words.has(keyword)) {
      tags.push(tag);
    }
  }

  if (/z-?lib/.test(haystack)) tags.push("ebook-download");

  const edition = filename.match(/\b(\d+)(?:st|nd|rd|th) edition\b/i) ??
    title.match(/\b(\d+)(?:st|nd|rd|th) edition\b/i);
  if (edition) tags.push(`${edition[1]}${edition[1] === "1" ? "st" : edition[1] === "2" ? "nd" : edition[1] === "3" ? "rd" : "th"}-edition`);

  const normalizedExt = ext.toLowerCase();
  if (normalizedExt === ".epub" || normalizedExt === ".mobi") tags.push("ebook");
  if (normalizedExt === ".djvu") tags.push("scan");

  return [...new Set(tags)].join(",");
}

export function guessPurpose(
  title: string,
  category: string,
  tags: string,
  description: string,
  filename: string,
): string {
  const combined =
    (title + " " + category + " " + tags + " " + description + " " + filename)
      .toLowerCase();

  if (combined.includes("interview") || combined.includes("leetcode")) {
    return "interview-prep";
  }
  if (
    combined.includes("reference") || combined.includes("handbook") ||
    combined.includes("documentation")
  ) return "reference";
  if (
    category === "research" || combined.includes("survey") ||
    ARXIV_ID.test(filename)
  ) {
    return "research";
  }
  if (combined.includes("thesis")) return "academic";
  if (
    combined.includes("textbook") || combined.includes("introduction") ||
    combined.includes("course")
  ) {
    return "learning";
  }
  if (
    combined.includes("cookbook") || combined.includes("practical") ||
    combined.includes("hands-on")
  ) {
    return "practice";
  }
  if (
    combined.includes("self help") || combined.includes("productivity") ||
    combined.includes("habit")
  ) {
    return "self-improvement";
  }
  return "reading";
}
