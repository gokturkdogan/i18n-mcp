import { describe, expect, it } from "vitest";
import { analyzeHtml } from "../../src/extract/html-adapter.js";
import { matchFile, resolveMoves, type FileMatch } from "../../src/extract/matching.js";
import { splitLines } from "../../src/scope/line-diff.js";

/** PHASE 04 final acceptance review: structural matching, movement safety, attributes, rendered text. */

const CTX = { mechanisms: new Set<string>(), frameworks: new Set<string>(), maxNodes: 100_000 };
const LIMITS = { maxEditDistance: 2000, maxCells: 1_000_000 };
const side = (text: string) => ({ text, lines: splitLines(text), occurrences: analyzeHtml(text, CTX).occurrences });
const match = (base: string | null, cur: string): FileMatch => matchFile(side(cur), base === null ? null : side(base), LIMITS);
const resolved = (...files: Array<[string, FileMatch]>): void => resolveMoves(files.map(([path, m]) => ({ path, match: m })));
const view = (m: FileMatch) =>
  m.current
    .filter((c) => c.occurrence.status === "CANDIDATE_CONTEXT")
    .map((c) => `${c.occurrence.display}:${c.classification}${c.classification === "MODIFIED" && c.baseline ? `<${c.baseline.value}` : ""}${c.classification === "AMBIGUOUS" ? `(${c.reason ?? ""})` : ""}`);

describe("Review §1 structural occurrence identity beats identical text", () => {
  it("Case A: id-anchored modification plus identical old value added elsewhere", () => {
    const m = match('<button id="primary">Keşfet</button>\n', '<button id="primary">Hemen Satın Al</button>\n<button id="secondary">Keşfet</button>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Hemen Satın Al:MODIFIED<Keşfet", "Keşfet:ADDED"]);
  });

  it("Case A (class signatures): structural signature beats identical text", () => {
    const m = match('<button class="primary">Keşfet</button>\n', '<button class="primary">Hemen Satın Al</button>\n<button class="secondary">Keşfet</button>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Hemen Satın Al:MODIFIED<Keşfet", "Keşfet:ADDED"]);
  });

  it("an identifier is not unconditional proof: duplicated ids or a different element type are not used as anchors", () => {
    const dup = match('<p id="x">Bir</p>\n<p id="x">İki</p>\n', '<p id="x">İki</p>\n<p id="x">Üç</p>\n');
    resolved(["a.html", dup]);
    expect(view(dup).every((v) => !v.includes("<Bir"))).toBe(true);
    const tag = match('<span id="t">Eski</span>\n', '<div id="t">Eski</div>\n<span class="n">Yeni</span>\n');
    resolved(["b.html", tag]);
    expect(view(tag)).toEqual(["Eski:FORMATTING_ONLY", "Yeni:ADDED"]);
  });

  it("Case B: identical text in a distinct new context", () => {
    const m = match('<section class="existing">\n  <button>Keşfet</button>\n</section>\n', '<section class="existing">\n  <button>Keşfet</button>\n</section>\n<section class="new-campaign">\n  <button>Keşfet</button>\n</section>\n');
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Keşfet:UNCHANGED", "Keşfet:ADDED"]);
  });

  it("Case C: reordering distinct existing elements yields zero candidates", () => {
    const m = match('<button id="discover">Keşfet</button>\n<button id="cart">Sepete Ekle</button>\n', '<button id="cart">Sepete Ekle</button>\n<button id="discover">Keşfet</button>\n');
    resolved(["a.html", m]);
    expect(m.current.filter((c) => c.classification === "ADDED" || c.classification === "MODIFIED")).toEqual([]);
    const plain = match("<button>Keşfet</button>\n<button>Sepete Ekle</button>\n", "<button>Sepete Ekle</button>\n<button>Keşfet</button>\n");
    resolved(["b.html", plain]);
    expect(plain.current.filter((c) => c.classification === "ADDED" || c.classification === "MODIFIED")).toEqual([]);
  });

  it("Case D/E: identical new occurrences stay separate; identical siblings are excluded, not guessed", () => {
    const d = match("<main>\n</main>\n", '<main>\n<div class="a"><button>Keşfet</button></div>\n<div class="b"><button>Keşfet</button></div>\n</main>\n');
    resolved(["a.html", d]);
    const added = d.current.filter((c) => c.classification === "ADDED");
    expect(added.map((c) => c.occurrence.start)).toHaveLength(2);
    expect(new Set(added.map((c) => c.occurrence.start)).size).toBe(2);
    const e = match("<ul>\n<li>Aynı</li>\n</ul>\n", "<ul>\n<li>Aynı</li>\n<li>Aynı</li>\n</ul>\n");
    resolved(["b.html", e]);
    expect(view(e)).toContain("Aynı:AMBIGUOUS(REPEATED_IDENTICAL_SIBLINGS)");
    expect(e.current.filter((c) => c.classification === "ADDED")).toEqual([]);
  });
});

describe("Review §2 movement safety for ADDED and MODIFIED", () => {
  it("existing text moved into a slot that held different text is not a trusted MODIFIED candidate", () => {
    const m = match("<p>Eski metin</p>\n<p>Ayırıcı 1</p>\n<p>Ayırıcı 2</p>\n<p>Taşınan</p>\n", "<p>Taşınan</p>\n<p>Ayırıcı 1</p>\n<p>Ayırıcı 2</p>\n");
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Taşınan:AMBIGUOUS(MOVE_OR_MODIFICATION_UNCERTAIN)", "Ayırıcı 1:UNCHANGED", "Ayırıcı 2:UNCHANGED"]);
  });

  it("moved into an existing element (id anchor) from another file is excluded", () => {
    const target = match('<h2 id="title">Eski Başlık</h2>\n', '<h2 id="title">Yaz Fırsatları</h2>\n');
    const source = match("<p>Yaz Fırsatları</p>\n<p>Kalan</p>\n", "<p>Kalan</p>\n");
    resolved(["target.html", target], ["source.html", source]);
    expect(view(target)).toEqual(["Yaz Fırsatları:AMBIGUOUS(MOVE_OR_MODIFICATION_UNCERTAIN)"]);
  });

  it("weakly replaced text that reappears elsewhere is a move, and the replacement stays a genuine modification", () => {
    const m = match("<p>A metni</p>\n<hr>\n<hr>\n<hr>\n", "<p>Yepyeni</p>\n<hr>\n<hr>\n<hr>\n<p>A metni</p>\n");
    resolved(["a.html", m]);
    expect(view(m)).toEqual(["Yepyeni:MODIFIED<A metni", "A metni:MOVED_UNCHANGED"]);
  });

  it("movement within the same changed block and across changed blocks is not new text", () => {
    const same = match("<div>\n<p>Bir</p>\n<p>İki</p>\n</div>\n", '<div class="x">\n<p>İki</p>\n<p>Bir</p>\n</div>\n');
    resolved(["a.html", same]);
    expect(same.current.filter((c) => c.classification === "ADDED" || c.classification === "MODIFIED")).toEqual([]);
  });

  it("copies with surviving originals stay ADDED; moved-and-edited text is a genuine new value", () => {
    const keep = match("<p>Kalıcı</p>\n", "<p>Kalıcı</p>\n");
    const copy = match(null, "<p>Kalıcı</p>\n");
    resolved(["keep.html", keep], ["copy.html", copy]);
    expect(view(copy)).toEqual(["Kalıcı:ADDED"]);
    const from = match("<p>Kargo bedava</p>\n<p>Son</p>\n", "<p>Son</p>\n");
    const to = match(null, "<p>Kargo ücretsiz</p>\n");
    resolved(["from.html", from], ["to.html", to]);
    expect(view(to)).toEqual(["Kargo ücretsiz:ADDED"]);
  });

  it("several plausible sources: enough deletions → moved; fewer deletions than claimants → ambiguous", () => {
    const src = match("<p>Ortak</p>\n<p>Ortak</p>\n<p>X</p>\n", "<p>X</p>\n");
    const dst = match(null, "<p>Ortak</p>\n");
    resolved(["src.html", src], ["dst.html", dst]);
    expect(view(dst)).toEqual(["Ortak:MOVED_UNCHANGED"]);
  });
});

describe("Review §3 attribute semantics", () => {
  const statuses = (html: string) => analyzeHtml(html, CTX).occurrences.map((o) => `${o.attrName ?? o.kind}:${o.status}${o.reason ? `:${o.reason}` : ""}`);

  it("only human-readable aria attributes are candidates; technical aria-* never are", () => {
    const html =
      '<button aria-label="Menüyü Aç" aria-description="Ana menü" aria-roledescription="Kaydırıcı" aria-valuetext="Orta" aria-hidden="true" aria-expanded="false" aria-controls="menu" aria-labelledby="lbl" aria-describedby="desc" aria-live="polite" aria-checked="true" aria-selected="false" aria-valuenow="5" aria-haspopup="menu"></button>';
    expect(statuses(html)).toEqual(["aria-label:CANDIDATE_CONTEXT", "aria-description:CANDIDATE_CONTEXT", "aria-roledescription:CANDIDATE_CONTEXT", "aria-valuetext:CANDIDATE_CONTEXT"]);
    expect(analyzeHtml(html, CTX).technical).toMatchObject({ "aria-hidden": 1, "aria-expanded": 1, "aria-controls": 1, "aria-labelledby": 1, "aria-describedby": 1, "aria-live": 1, "aria-checked": 1, "aria-selected": 1, "aria-valuenow": 1, "aria-haspopup": 1 });
  });

  it("value/label/title/placeholder/alt/meta only in their semantic contexts", () => {
    expect(
      statuses(
        '<input type="submit" value="Gönder"><input type="reset" value="Temizle"><input type="hidden" value="Gizli Değer"><input type="text" value="Varsayılan"><button value="Ekle"></button><option label="Seçenek"></option><div label="Etiket"></div><div placeholder="Ara"></div><img alt="Görsel"><div alt="Alt"></div><meta name="description" content="Sayfa açıklaması"><meta name="viewport" content="width=device-width"><meta property="og:title" content="Başlık">',
      ),
    ).toEqual(["value:CANDIDATE_CONTEXT", "value:CANDIDATE_CONTEXT", "label:CANDIDATE_CONTEXT", "alt:CANDIDATE_CONTEXT", "content:CANDIDATE_CONTEXT", "content:CANDIDATE_CONTEXT"]);
  });

  it("template expressions are never accepted as static attribute values; technical values are excluded", () => {
    expect(statuses('<input placeholder="{{ placeholderText }}"><img alt="<%= alt %>"><a title="${title}">x</a><input placeholder="https://ornek.com">')).toEqual([
      "placeholder:UNSUPPORTED:TEMPLATE_EXPRESSION_OR_INTERPOLATION",
      "alt:UNSUPPORTED:TEMPLATE_EXPRESSION_OR_INTERPOLATION",
      "title:UNSUPPORTED:TEMPLATE_EXPRESSION_OR_INTERPOLATION",
      "text:CANDIDATE_CONTEXT",
      "placeholder:TECHNICAL:URL",
    ]);
  });
});

describe("Review §4 rendered text and language safety", () => {
  it("identifier-looking visible labels stay candidates (flagged for review), URLs and e-mail addresses do not", () => {
    const o = analyzeHtml("<span>#YeniSezon</span><span>Kod_A1</span><span>/kampanya</span><span>destek@ornek.com</span>", CTX).occurrences;
    expect(o.map((x) => `${x.status}:${x.hints.join(",")}`)).toEqual(["CANDIDATE_CONTEXT:LOOKS_LIKE_IDENTIFIER", "CANDIDATE_CONTEXT:LOOKS_LIKE_IDENTIFIER", "CANDIDATE_CONTEXT:LOOKS_LIKE_IDENTIFIER", "TECHNICAL:"]);
  });

  it("internal whitespace changes are not silently formatting-only; inline white-space styles are preformatted", () => {
    const ws = match("<p>Ücretsiz Kargo</p>\n", "<p>Ücretsiz  Kargo</p>\n");
    resolved(["a.html", ws]);
    expect(view(ws)).toEqual(["Ücretsiz Kargo:AMBIGUOUS(WHITESPACE_CHANGE_SEMANTICS_UNKNOWN)"]);
    const edge = match("<p>Kargo</p>\n", "<p>\n  Kargo\n</p>\n");
    resolved(["b.html", edge]);
    expect(view(edge)).toEqual(["Kargo:FORMATTING_ONLY"]);
    const styled = match('<p style="white-space: pre-wrap">A  B</p>\n', '<p style="white-space: pre-wrap">A B</p>\n');
    resolved(["c.html", styled]);
    expect(view(styled)).toEqual(["A B:MODIFIED<A  B"]);
  });

  it("entities and NBSP are distinct rendered values; an equivalent entity spelling is formatting only", () => {
    const nbsp = match("<p>Ücretsiz Kargo</p>\n", "<p>Ücretsiz&nbsp;Kargo</p>\n");
    resolved(["a.html", nbsp]);
    expect(view(nbsp)[0]).toMatch(/:MODIFIED</);
    const amp = match("<p>Kaşık &amp; Çatal</p>\n", "<p>Kaşık &#38; Çatal</p>\n");
    resolved(["b.html", amp]);
    expect(view(amp)).toEqual(["Kaşık & Çatal:FORMATTING_ONLY"]);
  });
});
