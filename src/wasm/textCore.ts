import { runOperation } from "@moritzbrantner/nlp-stack-wasm/text-core-wasm";

import type { ExtractedDocument } from "../domain/types";

type TokenizeStats = {
  tokens: number;
  unique_tokens: number;
  paragraphs: number;
  basic: { sentences: number };
};

/**
 * Counts of `text.tokenize`. The package's `analyzeTextDocument` reports the same numbers, but
 * also maps every token to a UTF-16 span by scanning the text from its start for each token.
 */
export function computeTextStats(text: string): ExtractedDocument["stats"] {
  const { stats } = runOperation({
    operation: "text.tokenize",
    input: { includePunctuation: false, text },
  }).value as { stats: TokenizeStats };
  return {
    words: stats.tokens,
    sentences: stats.basic.sentences,
    paragraphs: stats.paragraphs,
    uniqueWords: stats.unique_tokens,
  };
}
