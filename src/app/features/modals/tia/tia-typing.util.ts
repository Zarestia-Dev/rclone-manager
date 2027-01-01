import { fold } from 'src/app/services/remote/utils/remote-config.utils';
import { isNear, IS_UNSPACED, phrasesOf, SHORTEST_TYPO } from './tia-wish.util';

/** Fewer letters begin too many words. */
const SHORTEST_START = 3;
/** From here on, the beginning of a name can stand for all of it. */
const SHORTEST_NAME_START = 5;

/** Whether it is one of the words in `a, b, c`, or the beginning of one: "moun" for "mount". */
export const isBeginning = (text: string, phrases: string): boolean => {
  const typed = fold(text.trim());
  return (
    typed.length >= SHORTEST_TYPO &&
    phrasesOf(phrases).some(one => !/\s/.test(one) && one.startsWith(typed))
  );
};

/** The words Tia knows, to complete what is typed with. */
export interface Vocabulary {
  /** What people say for one thing in the app: "dark mode". */
  readonly names: readonly string[];
  readonly words: readonly string[];
  /** What is understood with any ending: "yedek" in "yedekliyorum". */
  readonly stems: readonly string[];
}

const byLength = (a: string, b: string): number => a.length - b.length;

/** From lists `a, b, c` of what people ask for and of what they call things, and from titles. */
export function vocabularyOf(
  asked: readonly string[],
  called: readonly string[],
  titles: readonly string[]
): Vocabulary {
  const names = called.flatMap(phrasesOf);
  const said = [...asked.flatMap(phrasesOf), ...names];
  const words = [...said, ...titles.map(title => fold(title))]
    .flatMap(text => text.match(/\p{L}+/gu) ?? [])
    .filter(word => word.length >= SHORTEST_START);
  return {
    names: names.filter(name => /^[\p{L} ]+$/u.test(name)).sort(byLength),
    words: [...new Set(words)].sort(byLength),
    stems: said.filter(one => one.length >= SHORTEST_TYPO && /^\p{L}+$/u.test(one)),
  };
}

/** Two words of this length are easily told apart by one letter alone: "lost", "last". */
const isShort = (word: string): boolean => word.length <= SHORTEST_TYPO;

/** Whether a letter is missing, too many or in the wrong place: no letter stands for another. */
const isSlip = (a: string, b: string): boolean =>
  isNear(a, b) && (a.length !== b.length || [...a].sort().join('') === [...b].sort().join(''));

/**
 * The text with its half-typed and mistyped words as the ones they are meant to be: "unmou" and
 * "unmuont" are "unmount". One word that begins what something is called stands for all of it.
 * Words that are known, or close to none, stay. Only the last word may be a mistyped beginning: the
 * ones before it are finished, and more likely words Tia does not know.
 */
export function completed(text: string, { names, words, stems }: Vocabulary): string {
  const isStem = (word: string): boolean => stems.some(stem => word.startsWith(stem));
  const typed = fold(text.trim());
  const right = typed.replace(/\p{L}+/gu, (word, at: number) => {
    if (word.length < SHORTEST_START || IS_UNSPACED.test(word)) return word;
    if (words.includes(word) || isStem(word)) return word;
    const isLast = at + word.length === typed.length;
    const isTypo = (other: string): boolean =>
      word.length >= SHORTEST_TYPO && other[0] === word[0] && isNear(word, other);
    const beginning = words.find(other => other.startsWith(word));
    if (isLast && beginning) return beginning;
    return (
      words.find(other => isTypo(other) && isSlip(word, other)) ??
      words.find(other => isTypo(other) && !isShort(word)) ??
      beginning ??
      // Mistyped and not finished yet.
      words.find(other => {
        const start = other.slice(0, word.length);
        return isLast && !isShort(word) && isTypo(start) && isSlip(word, start);
      }) ??
      word
    );
  });
  if (right.length < SHORTEST_NAME_START || isStem(right)) return right;
  return names.find(name => name.startsWith(right)) ?? right;
}
