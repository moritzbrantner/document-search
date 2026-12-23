export { computeTextStats } from "../wasm/textCore";

export function normalizeSearchableText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}
