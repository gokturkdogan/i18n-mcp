import { describe, expect, it } from "vitest";
import { analyzeHtml } from "../../src/extract/html-adapter.js";
import { matchFile, resolveMoves, type Classified, type FileMatch } from "../../src/extract/matching.js";
import { splitLines } from "../../src/scope/line-diff.js";

const CTX = { mechanisms: new Set<string>(), frameworks: new Set<string>(), maxNodes: 100_000 };
const LIMITS = { maxEditDistance: 2000, maxCells: 1_000_000 };

function side(text: string) {
  return { text, lines: splitLines(text), occurrences: analyzeHtml(text, CTX).occurrences };
}

function match(base: string | null, cur: string): FileMatch {
  return matchFile(side(cur), base === null ? null : side(base), LIMITS);
}

function resolved(...files: Array<[string, FileMatch]>): void {
  resolveMoves(files.map(([path, m]) => ({ path, match: m })));
}

const view = (m: FileMatch) => m.current.filter((c: Classified) => c.occurrence.status === "CANDIDATE_CONTEXT").map((c) => `${c.occurrence.display}:${c.classification}${c.baseline && c.classification === "MODIFIED" ? `<${c.baseline.value}` : ""}`);

describe("REQ-GIT-006 / REQ-GIT-011 occurrence-aware matching (EXTRACTION_POLICY §7)", () => {
  it("Case A/B/G: unchanged, modified (baseline kept) and deleted occurrences", () => {
    const m = match("<div>\n<button>Keşfet</button>\n<button>Sepete Ekle</button>\n<p>Silinecek</p>\n</div>\n", "<div>\n<button>Keşfet</button>\n<button>Hemen Satın Al</button>\n</div>\n");
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Keşfet:UNCHANGED", "Hemen Satın Al:MODIFIED<Sepete Ekle"]);
    expect(m.deleted.map((d) => d.display)).toEqual(["Silinecek"]);
  });

  it("brief §4 workflow: only the two new texts are new; existing texts and classes are untouched", () => {
    const m = match(
      '<div class="product-card">\n  <h2>Ürün Detayları</h2>\n  <button>Sepete Ekle</button>\n</div>\n',
      '<div class="product-card">\n  <h2>Ürün Detayları</h2>\n  <button>Sepete Ekle</button>\n  <span>Ücretsiz Kargo</span>\n  <button>Keşfet</button>\n</div>\n',
    );
    resolved(["card.html", m]);
    expect(view(m)).toEqual(["Ürün Detayları:UNCHANGED", "Sepete Ekle:UNCHANGED", "Ücretsiz Kargo:ADDED", "Keşfet:ADDED"]);
  });

  it("Case C: a new occurrence of an existing value in a new UI context is ADDED; the original stays UNCHANGED", () => {
    const m = match("<main>\n<button>Keşfet</button>\n</main>\n", '<main>\n<button>Keşfet</button>\n<section class="campaign">\n  <button>Keşfet</button>\n</section>\n</main>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Keşfet:UNCHANGED", "Keşfet:ADDED"]);
  });

  it("Case D: two new identical values in separate contexts are two separate ADDED occurrences", () => {
    const m = match("<main>\n</main>\n", '<main>\n<section class="summer">\n  <button>Keşfet</button>\n</section>\n<section class="winter">\n  <button>Keşfet</button>\n</section>\n</main>\n');
    resolved(["a.html", m]);
    const added = m.current.filter((c) => c.classification === "ADDED");
    expect(added).toHaveLength(2);
    expect(added[0]!.occurrence.start).not.toBe(added[1]!.occurrence.start);
  });

  it("Case E: formatting-only change of the same occurrence is not new; whitespace inside preformatted text is significant", () => {
    const m = match("<p>A</p>\n<button>Keşfet</button>\n<p>B</p>\n", '<p>A</p>\n<button\n  class="campaign-button"\n>\n  Keşfet\n</button>\n<p>B</p>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["A:UNCHANGED", "Keşfet:FORMATTING_ONLY", "B:UNCHANGED"]);
    const pre = match("<pre>Satır  bir</pre>\n", "<pre>Satır bir</pre>\n");
    resolved(["b.html", pre]);
    expect(view(pre)).toEqual(["Satır bir:MODIFIED<Satır  bir"]);
  });

  it("unchanged text on a changed line (attribute change) is not new", () => {
    const m = match("<p>Kargo</p>\n", '<p class="vurgu">Kargo</p>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Kargo:FORMATTING_ONLY"]);
  });

  it("insertions that shift sibling indexes do not change identities", () => {
    const m = match("<ul>\n<li>Bir</li>\n<li>İki</li>\n<li>Üç</li>\n</ul>\n", "<ul>\n<li>Yeni</li>\n<li>Bir</li>\n<li>Ara</li>\n<li>İki</li>\n<li>Üç</li>\n</ul>\n");
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Yeni:ADDED", "Bir:UNCHANGED", "Ara:ADDED", "İki:UNCHANGED", "Üç:UNCHANGED"]);
  });

  it("Case F: moved unchanged occurrence within the file is MOVED_UNCHANGED", () => {
    const m = match('<div class="first">\n  <button>Keşfet</button>\n</div>\n<p>Sabit</p>\n<div class="second">\n</div>\n', '<div class="first">\n</div>\n<p>Sabit</p>\n<div class="second">\n  <button>Keşfet</button>\n</div>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Sabit:UNCHANGED", "Keşfet:MOVED_UNCHANGED"]);
  });

  it("Case H: cross-file move is MOVED_UNCHANGED; a copy whose original survives is ADDED", () => {
    const from = match("<p>Kalan</p>\n<p>Taşınan Metin</p>\n", "<p>Kalan</p>\n");
    const to = match(null, "<section>\n  <p>Taşınan Metin</p>\n  <p>Kalan</p>\n</section>\n");
    resolved(["from.html", from], ["to.html", to]);
    expect(view(to)).toEqual(["Taşınan Metin:MOVED_UNCHANGED", "Kalan:ADDED"]);
    // Deleted file as move source.
    const deleted: FileMatch = { current: [], deleted: analyzeHtml("<p>Eski Sayfa</p>", CTX).occurrences, replaced: [], hunks: [], precision: "exact", cellsExceeded: false };
    const fresh = match(null, "<p>Eski Sayfa</p>\n<p>Yepyeni</p>\n");
    resolved(["old.html", deleted], ["new.html", fresh]);
    expect(view(fresh)).toEqual(["Eski Sayfa:MOVED_UNCHANGED", "Yepyeni:ADDED"]);
  });

  it("ADR-059 a weak positional MODIFIED whose new value equals an unchanged identical sibling is AMBIGUOUS (PHASE 04.1)", () => {
    const m = match("<ul>\n<li>Aynı</li>\n<li>Başka</li>\n</ul>\n", "<ul>\n<li>Aynı</li>\n<li>Aynı</li>\n</ul>\n");
    resolved(["a.html", m]);
    expect(m.current.filter((c) => c.occurrence.status === "CANDIDATE_CONTEXT").map((c) => `${c.classification}:${c.reason ?? ""}`)).toEqual(["UNCHANGED:", "AMBIGUOUS:REPEATED_IDENTICAL_SIBLINGS"]);
  });

  it("Case I / ambiguity: identical repeated siblings and more additions than deletions are AMBIGUOUS", () => {
    const m = match("<ul>\n<li>Aynı</li>\n<li>Aynı</li>\n</ul>\n", "<ul>\n<li>Aynı</li>\n<li>Aynı</li>\n<li>Aynı</li>\n</ul>\n");
    resolved(["a.html", m]);
    expect(m.current.filter((c) => c.classification === "AMBIGUOUS").map((c) => c.reason)).toEqual(["REPEATED_IDENTICAL_SIBLINGS"]);
    const src = match("<p>Ortak</p>\n<p>Diğer</p>\n", "<p>Diğer</p>\n");
    const a = match(null, "<p>Ortak</p>\n");
    const b = match(null, "<div><p>Ortak</p></div>\n");
    resolved(["src.html", src], ["a.html", a], ["b.html", b]);
    expect([...view(a), ...view(b)]).toEqual(["Ortak:AMBIGUOUS", "Ortak:AMBIGUOUS"]);
  });

  it("new text next to an old identical value in a different parent is ADDED", () => {
    const m = match("<div>\n<p>Fiyat</p>\n</div>\n", "<div>\n<p>Fiyat</p>\n</div>\n<aside>\n<p>Fiyat</p>\n</aside>\n");
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Fiyat:UNCHANGED", "Fiyat:ADDED"]);
  });

  it("a text span crossing the border of a changed range is never editable", () => {
    const m = match("<p>Ücretsiz\nKargo</p>\n", "<p>Ücretsiz\nTeslimat</p>\n");
    resolved(["a.html", m]);
    expect(m.current.filter((c) => c.occurrence.status === "CANDIDATE_CONTEXT").map((c) => `${c.classification}:${c.reason}`)).toEqual(["UNSUPPORTED:SPAN_OUTSIDE_AUTHORIZED_RANGES"]);
  });

  it("matching work is bounded: an oversized hunk becomes AMBIGUOUS instead of quadratic work", () => {
    const base = `<ul>\n${Array.from({ length: 40 }, (_, i) => `<li>Eski ${i}</li>`).join("\n")}\n</ul>\n`;
    const cur = `<ul>\n${Array.from({ length: 40 }, (_, i) => `<li>Yeni ${i}</li>`).join("\n")}\n</ul>\n`;
    const m = matchFile(side(cur), side(base), { maxEditDistance: 2000, maxCells: 100 });
    expect(m.cellsExceeded).toBe(true);
    expect(new Set(m.current.filter((c) => c.occurrence.status === "CANDIDATE_CONTEXT").map((c) => c.reason))).toEqual(new Set(["MATCHING_LIMIT_EXCEEDED"]));
  });
});
