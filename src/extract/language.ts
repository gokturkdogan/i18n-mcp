/**
 * Source-language and technical-content classification (EXTRACTION_POLICY §5).
 *
 * Structural context decides eligibility; this classification only labels
 * candidates for review. It never removes a user-facing candidate because it
 * lacks Turkish-specific letters ("Kampanya", "Sepet", "Stok" are valid). No
 * language-detection service is used.
 */

export type LanguageClass = "LIKELY_TURKISH" | "MIXED_LANGUAGE" | "LANGUAGE_AMBIGUOUS" | "NON_LINGUISTIC";

const TURKISH_LETTERS = /[çğıöşüÇĞİÖŞÜ]/;
// Small, closed word lists used only as positive hints (never as exclusion criteria).
const TURKISH_HINTS = new Set(
  "ve ile için bir bu şu tüm yeni sepet sepete ekle ürün ürünler kargo ücretsiz indirim kampanya fiyat stok marka giriş çıkış ara devam geri kapat tamam iptal kaydet satın al hemen daha fazla gör göster detay detaylar adres sipariş siparişler ödeme hesap üye ol sil düzenle filtre sırala beden renk adet toplam teslimat iade favori favorilerim keşfet koleksiyon sezon mağaza yardım iletişim hakkında".split(
    " ",
  ),
);
const ENGLISH_HINTS = new Set("the and for with new free sale shop now buy add to cart more see all sign in out login view details off home menu search".split(" "));

export function classifyLanguage(display: string): LanguageClass {
  if (!/\p{L}/u.test(display)) return "NON_LINGUISTIC";
  const words = display.toLocaleLowerCase("tr").match(/\p{L}+/gu) ?? [];
  const hasTurkish = TURKISH_LETTERS.test(display) || words.some((w) => TURKISH_HINTS.has(w));
  const hasEnglish = words.some((w) => /^[a-z]+$/.test(w) && ENGLISH_HINTS.has(w) && !TURKISH_HINTS.has(w));
  if (hasTurkish && hasEnglish) return "MIXED_LANGUAGE";
  if (hasTurkish) return "LIKELY_TURKISH";
  return "LANGUAGE_AMBIGUOUS";
}

/** Values that are not translatable text even in a user-facing position: URLs and e-mail addresses only. */
export function technicalTokenReason(display: string): string | null {
  const s = display.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(s) || /^www\.\S+$/i.test(s)) return "URL";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "EMAIL_ADDRESS";
  return null;
}

/**
 * Visible text that merely LOOKS like an identifier or path ("#YeniSezon", "Kod_A1", "/kampanya").
 * Review hint only: legitimate visible text is never excluded for its shape (PHASE 04 final review §4).
 */
export function looksLikeIdentifier(display: string): boolean {
  const s = display.trim();
  return !/\s/.test(s) && (s.includes("_") || /^[/#.][^\s]+$/.test(s));
}
