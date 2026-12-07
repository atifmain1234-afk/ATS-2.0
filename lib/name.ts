/** First short line that looks like a person's name. Low confidence by nature: always correctable. */
export function guessName(text: string, fallback: string): string {
  const first = text.split("\n").map((l) => l.trim()).find((l) => l.length > 2 && l.length < 45 && !/@|http|resume|curriculum|\d{4}/i.test(l));
  return first ?? fallback;
}
