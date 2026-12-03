// Provas antigas do ENADE têm 5 alternativas (A a E); desde 2025 são 4 (A a D).
export const OPTION_LETTERS = ["A", "B", "C", "D", "E"] as const;
export type OptionLetter = (typeof OPTION_LETTERS)[number];
export const OPTION_COUNTS = [4, 5] as const;
export const FIRST_YEAR_WITH_FOUR_OPTIONS = 2025;

export function lettersFor(count: number): OptionLetter[] {
  return OPTION_LETTERS.slice(0, count);
}

/** Letras de uma objetiva: A a D ou A a E, nesta ordem, sem repetir nem pular. */
export function isValidOptionLetters(letters: readonly string[]): boolean {
  return (
    (OPTION_COUNTS as readonly number[]).includes(letters.length) &&
    letters.every((letter, index) => letter === OPTION_LETTERS[index])
  );
}

export function optionRangeLabel(count: number): string {
  return `A a ${OPTION_LETTERS[count - 1]}`;
}
