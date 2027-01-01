import {
  canFilterFiles,
  DAILY_CRON,
  FileTypes,
  flowOfGoal,
  getGoal,
  JOB_GOALS,
  HOURLY_CRON,
  MANUAL_SCHEDULE,
  WishCloud,
  WishJob,
  WIZARD_GOALS,
  WizardAnswers,
  WizardGoalId,
  WizardSchedule,
  wishedSchedule,
} from 'src/app/shared/utils/wizard.util';
import { joinLocalPath } from 'src/app/shared/utils/path.utils';
import { fold } from 'src/app/services/remote/utils/remote-config.utils';

// Tia reads a sentence by its rules alone: phrases of the user's language that stand for a goal, a
// time, a folder, a cloud or an answer. Nothing is guessed and nothing leaves the device. The
// phrases are translations (`modals.tia.wishes` and `modals.tia.words`), so a language brings its
// own way of saying things.

/**
 * Types of remotes whose name is an everyday word, in any language of the app: "local folder" or
 * "drive letter" does not name a provider, nor does "dosya" (Turkish) or "fichier" (French), which
 * mean "file". Their description ("Google Drive") still does.
 */
const EVERYDAY_TYPES: ReadonlySet<string> = new Set([
  'alias',
  'archive',
  'cache',
  'chunker',
  'combine',
  'compress',
  'crypt',
  'dosya',
  'drive',
  'fichier',
  'hasher',
  'http',
  'local',
  'memory',
  'union',
]);

/** What people call a provider whose type and full name say something else. */
const NICKNAMES: Readonly<Record<string, string>> = {
  drive: 'gdrive',
  iclouddrive: 'icloud',
};

/**
 * The names a folder of the system has whatever the language of the app, the likeliest first. The
 * camera of a phone keeps its photos in DCIM.
 */
const FOLDER_NAMES = {
  pictures: ['dcim', 'pictures', 'photos'],
  documents: ['documents'],
  music: ['music'],
  videos: ['videos', 'movies'],
  downloads: ['download'],
  desktop: ['desktop'],
} as const;

type FolderKind = keyof typeof FOLDER_NAMES;

/** Sunday first, as cron counts them. */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

type TimeWord =
  | (typeof DAYS)[number]
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'workdays'
  | 'weekend'
  | 'hourly'
  | 'morning'
  | 'noon'
  | 'evening'
  | 'night'
  | 'change'
  | 'startup'
  /** "Now", "just once": only when the user starts it. */
  | 'once'
  /** "Tomorrow": a day that comes once, which no schedule can hold. */
  | 'date'
  /** "Every other day", "twice a day": times the wizard has no schedule for. */
  | 'other'
  /** Patterns with a number, `{}`: "at {}", "{} pm", "every {} hours". */
  | 'clock'
  | 'am'
  | 'pm'
  | 'hours'
  | 'minutes'
  /** "On the {}th", of every month. */
  | 'monthDay';

type AnswerWord = 'keep' | 'mirror' | 'tv' | 'browser' | 'network';

/** `modals.tia.words`: lists of phrases, `a, b, c`. */
export interface WishWords {
  /** How a cloud is named: as the place the files come from, go to or are in ("from {}"). */
  readonly place: Readonly<Record<Role, string>>;
  /** A cloud without its name: "my remote". */
  readonly cloud: string;
  /** The folder that is open: "this folder". */
  readonly here: string;
  /** This device itself, which is no folder. */
  readonly device: string;
  readonly homeFolder: string;
  /** One to twelve, for the hour in "at nine"; `/` between two forms of one. */
  readonly numbers: string;
  /** Half past the hour, as it is said after it: "thirty". */
  readonly half: string;
  readonly folders: Readonly<Record<FolderKind, string>>;
  readonly times: Readonly<Record<TimeWord, string>>;
  readonly answers: Readonly<Record<AnswerWord, string>>;
  /** Between two jobs: "and then". */
  readonly next: string;
  readonly notify: string;
  readonly goOn: string;
  /** Narrows what follows or precedes: "only". */
  readonly only: string;
  /** Leaves something out, with the word it is about: "except {}". */
  readonly except: string;
  /** What may stand beside the kinds of files in a limit: "files", "ones", "and". */
  readonly files: string;
  /** What must not be done: before the verb ("don't {}"), or a verb that says it by itself. */
  readonly not: string;
  /** Conditions and options a sentence cannot set: "only on Wi-Fi", "encrypt". */
  readonly cannot: string;
  /** Speaks of a job that is there, not of a new one: "change the time". */
  readonly change: string;
}

/** What a cloud is for the files: where they come from, go to, or are. */
type Role = 'from' | 'to' | 'at';

/** What Tia knows about the place the sentence is written in. */
export interface WishContext<P extends WishProvider = WishProvider> {
  /** The language the text is in. */
  readonly lang?: string;
  readonly goals: Readonly<Partial<Record<WizardGoalId, string>>>;
  readonly words: WishWords;
  readonly remotes: readonly WishRemote[];
  readonly providers: readonly P[];
  /** The home folder and the names of the folders in it, once they are known. */
  readonly home?: { readonly path: string; readonly folders: readonly string[] };
  /** The folder that is open in the file browser: one here, or one in a cloud. */
  readonly here?:
    { readonly localPath: string } | { readonly remote: string; readonly path: string };
  /** The remote the user is looking at, for a sentence that names none. */
  readonly remoteHere?: string;
}

export interface WishRemote {
  readonly name: string;
  readonly type: string;
}

export interface WishProvider {
  readonly name: string;
  readonly description: string;
}

/** A part Tia could not use, and why. */
export interface WishGap {
  readonly said: string;
  /** `modals.tia.plan.gaps.<reason>` */
  readonly reason:
    'unknown' | 'stays' | 'noTime' | 'noFolder' | 'alone' | 'oneTime' | 'cannot' | 'oneWay';
}

export interface ReadJob extends WishJob {
  /** The words that were taken for each part; a part nobody wrote has none. */
  readonly said: Readonly<Partial<Record<'folder' | 'cloud' | 'target', string>>>;
}

export interface ReadWish {
  readonly jobs: readonly ReadJob[];
  /**
   * When it should run, and the words that say so; null when nobody wrote it. With a problem the
   * words are a time that cannot be kept (`modals.tia.plan.gaps.<problem>`).
   */
  readonly time: {
    readonly said: string;
    readonly schedule: WizardSchedule;
    readonly problem?: 'noTime' | 'date';
    /** Whether the words name an hour and a day; what they leave out is only a suggestion. */
    readonly names: { readonly hour: boolean; readonly day: boolean };
  } | null;
  readonly gaps: readonly WishGap[];
  readonly goOn: boolean;
  readonly notify: boolean;
  /** It says no more than what to do with a cloud, so it can also be a part of a question. */
  readonly vague: boolean;
}

// ── Finding phrases ─────────────────────────────────────────────────────────

/** Chinese and Japanese write no spaces, so a word may begin and end anywhere beside them. */
const UNSPACED = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー';
export const IS_UNSPACED = new RegExp(`[${UNSPACED}]`, 'u');
const UNSPACED_START = new RegExp(`^[${UNSPACED}]`, 'u');
const UNSPACED_END = new RegExp(`[${UNSPACED}]$`, 'u');
const LETTER = `(?![${UNSPACED}])[\\p{L}\\p{N}]`;
/** 21:30 is a time without any word beside it; the groups are those of the hours in the phrases. */
const DIGITAL_CLOCK = /(?<![\d:.])((\d{1,2})[:h時点點](?:(\d{2})分?|()(半)))(?![\d:])/gu;
/** The word a limit is about; without spaces, the letters around it that carry a meaning. */
const A_WORD = '([^\\s,;]+)';
const UNSPACED_WORD = '([\\p{Script=Han}\\p{Script=Katakana}ー\\w.]{1,10}?)';
/** The rest of a path that begins with the name of a folder: "Projects/website". */
const SUBPATH = '((?:[\\\\/][^\\s,;"“”\\\\/]+)+)';
/** A full path, up to the space, the comma or the ending of the next word. */
const PATH = /(?<![^\s"“'])((?:~|[a-z]:)?[\\/][^\s,;"“”']*)/giu;

/** The same between quotation marks, where a name may have spaces. */
const QUOTED_PATH = /(?:(?<=["“„«])|(?<=(?<!\S)'))((?:~|[a-z]:)?[\\/][^"“”„«»']*)(?=["“”»']|$)/giu;
/** A letter of a folder's name in a sentence; a name with brackets has both of them. */
const NAME_LETTER = `(?:(?![${UNSPACED}])[^\\s,;、。"“”„«»'()\\\\/:]|\\([^\\s()]*\\)|'s(?!${LETTER}))`;
/** One in a script without spaces ends before the particle that follows it. */
const UNSPACED_NAME =
  '[\\p{Script=Han}\\p{Script=Katakana}ー][\\p{Script=Han}\\p{Script=Katakana}ー\\w.-]*';
const NAME = `(?:${UNSPACED_NAME}|${NAME_LETTER}+)`;
/** A sentence with no such sign names no folder in a cloud. */
const PATH_SIGN = /[:\\/]/;
/** The folder in a cloud right after its name: `/Photos/2024`, `:"My photos"`. */
const CLOUD_PATH = new RegExp(
  `[:\\\\/]+(?:["“„][^"“”„]+["“”]|${NAME}(?:[\\\\/]+${NAME})*(?<![.!?])[\\\\/]?)`,
  'uy'
);
/** With the name in quotation marks, up to the closing one: `"gdrive/My photos"`. */
const CLOUD_PATHS_QUOTED: Readonly<Record<string, RegExp>> = {
  '"': /[:\\/]+[^"]+"/y,
  '“': /[:\\/]+[^”]+”/y,
  '„': /[:\\/]+[^“”]+[“”]/y,
  '«': /[:\\/]+[^»]+»/y,
  "'": /[:\\/]+[^']+'/y,
};
/** What stands before a name when it is a part of a longer word or path. */
const INSIDE = new RegExp(`(?:${LETTER}|[\\\\/])$`, 'u');

/** The folder in a cloud as the wizard keeps it, without the signs around it. */
const folderIn = (path: string): string =>
  path
    .replace(/^([:\\/]+)["“„]|["“”»']$/g, '$1')
    .split(/[\\/]+/)
    .map(name => name.trim())
    .filter(Boolean)
    .join('/')
    .replace(/^:\/?/, '');

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A sentence is read again for each key pressed, always with the same hundreds of phrases.
const phraseLists = new Map<string, readonly string[]>();
const patterns = new Map<string, RegExp>();
/** Letters every match of a pattern has: looking for them is far quicker than the pattern. */
const literals = new WeakMap<RegExp, string>();

/** The phrases of a list `a, b, c`, in the shape the text is searched in. */
export function phrasesOf(list: string): readonly string[] {
  let phrases = phraseLists.get(list);
  if (!phrases) {
    phrases = fold(list)
      .split(/\s*[,、，]\s*/)
      .filter(Boolean);
    phraseLists.set(list, phrases);
  }
  return phrases;
}

/**
 * The phrase, in the first group, at the start of a word and with whatever ending the word has, or
 * as a whole word. `{}` in it stands for `slot`, and a `|` at its end says that the word ends there:
 * Turkish "bağla|" (connect) is not "bağlantı" (connection).
 */
function pattern(text: string, isWhole = false, slot = ''): RegExp {
  const key = JSON.stringify([text, isWhole, slot]);
  const known = patterns.get(key);
  if (known) return known;
  const phrase = text.replace(/\|$/, '');
  const whole = isWhole || phrase !== text;
  const source = phrase
    .split('{}')
    .map((part, index) => {
      const written = escape(part).replace(/ /g, '\\s+');
      // People leave the apostrophe out after a number: "3'te" is also "3te".
      return index ? written.replace(/^'/, "(?:'|(?<=\\d))") : written;
    })
    .join(slot);
  // Words that are written without spaces have no ending and no edge: the next word follows.
  const isUnspaced = UNSPACED_END.test(phrase);
  const isOpen = phrase.endsWith('{}') || isUnspaced;
  const end = whole && !isUnspaced ? `(?!${LETTER})` : isOpen ? '' : `(?:${LETTER})*`;
  const start = UNSPACED_START.test(phrase) ? '' : `(?<!${LETTER})`;
  const made = new RegExp(`${start}(${source})${end}`, 'gu');
  patterns.set(key, made);
  const parts = phrase.split(/\{\}|[\s']+/).sort((a, b) => b.length - a.length);
  literals.set(made, parts[0]);
  return made;
}

const canMatch = (text: string, regex: RegExp): boolean => text.includes(literals.get(regex) ?? '');

/** Whether the phrase stands in the text at the start of a word. */
export const mentions = (text: string, phrase: string, whole = false): boolean =>
  isIn(fold(text), pattern(fold(phrase), whole, A_WORD));

const isIn = (folded: string, regex: RegExp): boolean =>
  // Not `test`: a pattern that is used again would go on from its last match.
  canMatch(folded, regex) && folded.search(regex) >= 0;

/** How many of the phrases, given as `a, b, c`, the text mentions. */
export const countMentions = (text: string, phrases: string): number => {
  const folded = fold(text);
  return phrasesOf(phrases).filter(phrase => isIn(folded, pattern(phrase, false, A_WORD))).length;
};

interface Option<T> {
  readonly value: T;
  readonly pattern: RegExp;
}

interface Hit<T> {
  readonly value: T;
  readonly start: number;
  readonly end: number;
  /** What the slots of the phrase hold. */
  readonly slots: readonly (string | undefined)[];
}

/**
 * Every phrase in the text. Where two meet, the longer one is what the user wrote; of two readings
 * of the same words the one of the earlier group counts, and in a group the more exact one
 * ("saturday" before "sat").
 */
function findAll<T>(text: string, groups: readonly (readonly Option<T>[])[]): Hit<T>[] {
  const hits = groups
    .flatMap((options, group) =>
      options.flatMap(({ value, pattern: regex }) =>
        Array.from(canMatch(text, regex) ? text.matchAll(regex) : [], match => ({
          value,
          group,
          start: match.index,
          end: match.index + match[0].length,
          exact: match[1].length,
          slots: match.slice(2),
        }))
      )
    )
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.group - b.group || b.exact - a.exact);
  const kept: Hit<T>[] = [];
  for (const hit of hits) {
    if (kept.every(({ start, end }) => hit.end <= start || hit.start >= end)) kept.push(hit);
  }
  return kept.sort((a, b) => a.start - b.start);
}

// ── Clouds ──────────────────────────────────────────────────────────────────

interface Place<P> {
  readonly remote?: WishRemote;
  readonly provider?: P;
}

const namesOf = ({ name, description }: WishProvider): string[] => [
  description,
  ...(EVERYDAY_TYPES.has(name) ? [] : [name]),
  ...(NICKNAMES[name] ? [NICKNAMES[name]] : []),
];

/**
 * Every way the clouds in the folded text can be named: each remote by its name, each provider by
 * what it is called.
 */
function placeOptions<P extends WishProvider>(
  text: string,
  remotes: readonly WishRemote[],
  providers: readonly P[],
  words?: WishWords['place']
): Option<{ place: Place<P>; role?: Role }>[] {
  const ways = (place: Place<P>, name: string): Option<{ place: Place<P>; role?: Role }>[] => {
    const small = fold(name);
    if (!text.includes(small)) return [];
    const slot = escape(small);
    return [
      { value: { place }, pattern: pattern('{}', true, slot) },
      ...(['from', 'to', 'at'] as const).flatMap(role =>
        phrasesOf(words?.[role] ?? '').map(phrase => ({
          value: { place, role },
          pattern: pattern(phrase, true, slot),
        }))
      ),
    ];
  };
  return [
    ...remotes.flatMap(remote => ways({ remote }, remote.name)),
    ...providers.flatMap(provider => {
      const remote = remotes.find(({ type }) => type === provider.name);
      const place = remote ? { remote } : { provider };
      return namesOf(provider).flatMap(name => ways(place, name));
    }),
  ];
}

/** The remote the text names, or the provider it means when no remote of that provider is there. */
export function findPlace<P extends WishProvider>(
  text: string,
  remotes: readonly WishRemote[],
  providers: readonly P[],
  words?: WishWords['place']
): Place<P> {
  const folded = fold(text);
  const places = findAll(folded, [placeOptions(folded, remotes, providers, words)]).map(
    ({ value }) => value.place
  );
  return places.find(({ remote }) => remote) ?? places[0] ?? {};
}

/** The text without the names of remotes and providers in it. */
export const withoutPlaces = (
  text: string,
  remotes: readonly WishRemote[],
  providers: readonly WishProvider[],
  words: WishWords['place']
): string =>
  cutOut(text, findAll(fold(text), [placeOptions(fold(text), remotes, providers, words)]));

/** The text without the phrases, as whole words; what is left keeps its spelling. */
export function without(text: string, phrases: string): string {
  const hits = findAll(fold(text), [
    phrasesOf(phrases).map(phrase => ({ value: phrase, pattern: pattern(phrase, true) })),
  ]);
  return cutOut(text, hits);
}

const cutOut = (text: string, spans: readonly Span[]): string =>
  spans
    .reduceRight((rest, { start, end }) => `${rest.slice(0, start)} ${rest.slice(end)}`, text)
    .replace(/\s+/g, ' ')
    .trim();

/** What a question for a file looks for ("find report.pdf in gdrive"); null when it is none. */
export function readFind(
  text: string,
  verbs: string,
  remotes: readonly WishRemote[],
  words: WishWords['place']
): { readonly name: string; readonly remote?: string } | null {
  const asked = without(text, verbs);
  if (!asked || asked === text.trim()) return null;
  const places = findAll(fold(asked), [placeOptions(fold(asked), remotes, [], words)]);
  const remote = places[0]?.value.place.remote?.name;
  return { name: cutOut(asked, places), remote };
}

// ── Times ───────────────────────────────────────────────────────────────────

const EVENING_HOUR = 18;
const PART_HOURS = { morning: 9, noon: 12, evening: EVENING_HOUR, night: 22 } as const;
const isPart = (word: TimeWord): word is keyof typeof PART_HOURS => word in PART_HOURS;
const isClock = (word: TimeWord): boolean => word === 'clock' || word === 'am' || word === 'pm';
const isDate = (word: TimeWord): boolean =>
  (DAYS as readonly TimeWord[]).includes(word) ||
  ['daily', 'weekly', 'monthly', 'workdays', 'weekend', 'monthDay'].includes(word);

/** One time word, with the hour (or the count) that stands in it. */
interface TimeSaid {
  readonly word: TimeWord;
  readonly hour?: number;
  readonly minute: number;
}

/** The schedule the words stand for; null when they give none. */
function readSchedule(times: readonly TimeSaid[]): WizardSchedule | null {
  const said = new Set(times.map(({ word }) => word));
  const watch = said.has('change');
  const startup = said.has('startup');
  const cron = readCron(said, times);
  if (cron === null && !watch && !startup) return said.has('once') ? MANUAL_SCHEDULE : null;
  return { ...MANUAL_SCHEDULE, watch, startup, cron };
}

function readCron(said: ReadonlySet<TimeWord>, times: readonly TimeSaid[]): string | null {
  // A step that does not divide the day (or the hour) would run at uneven times.
  const every = (step: TimeWord, whole: number): number | undefined =>
    times.find(({ word, hour }) => word === step && !!hour && whole % hour === 0)?.hour;
  const minutes = every('minutes', 60);
  if (minutes) return minutes === 60 ? HOURLY_CRON : `*/${minutes} * * * *`;
  const hours = every('hours', 24);
  if (hours) return hours === 24 ? DAILY_CRON : hours === 1 ? HOURLY_CRON : `0 */${hours} * * *`;

  const clocks = times.flatMap(({ word, hour, minute }) => {
    if (hour === undefined || !isClock(word)) return [];
    const at = hourOfDay(word, hour, said);
    return at < 24 && minute < 60 ? [{ hour: at, minute }] : [];
  });
  const days = DAYS.flatMap((day, index) => (said.has(day) ? [index] : []));
  const parts = [...said].filter(isPart).map(part => PART_HOURS[part]);
  if (said.has('hourly') && !clocks.length) return HOURLY_CRON;
  if (!clocks.length && !parts.length && ![...said].some(isDate)) return null;

  // Not every month has more days than these.
  const monthDay = times.find(({ word }) => word === 'monthDay')?.hour;
  if (monthDay !== undefined && (monthDay < 1 || monthDay > 28)) return null;

  const minute = clocks[0]?.minute ?? 0;
  const at = clocks.length
    ? // One expression has one minute, so a second time joins only when it shares it.
      clocks.filter(clock => clock.minute === minute).map(({ hour }) => hour)
    : parts.length
      ? parts
      : [EVENING_HOUR];
  const week = days.length
    ? days.join(',')
    : said.has('workdays')
      ? '1-5'
      : said.has('weekend')
        ? '0,6'
        : said.has('weekly')
          ? '0'
          : '*';
  const date = monthDay ?? (said.has('monthly') ? 1 : '*');
  return `${minute} ${[...new Set(at)].sort((a, b) => a - b).join(',')} ${date} * ${week}`;
}

/** "9 pm", "9 in the evening" and "2 at night" on a clock of 24 hours. */
function hourOfDay(word: TimeWord, hour: number, said: ReadonlySet<TimeWord>): number {
  if (word === 'am') return hour === 12 ? 0 : hour;
  if (word === 'pm') return hour < 12 ? hour + 12 : hour;
  if (said.has('night') && hour === 12) return 0;
  const late =
    said.has('evening') || (said.has('night') && hour > 5) || (said.has('noon') && hour < 6);
  return late && hour < 12 ? hour + 12 : hour;
}

/**
 * The time words, together as far as they speak of one time. "In the evening the photos and in the
 * morning the documents" has two, and so has "at 8 every evening and on Sunday at 10".
 */
function timeGroups(all: readonly TokenHit[]): Hit<TimeToken>[][] {
  const groups: { hits: Hit<TimeToken>[]; apart: boolean }[] = [];
  let apart = false;
  for (const hit of all) {
    if (!is('time')(hit)) {
      apart ||= ['goal', 'folder', 'place', 'here'].includes(hit.value.kind);
      continue;
    }
    const kinds = [isClock, isPart, isDate];
    const kind = kinds.find(test => test(hit.value.word));
    const group = groups.at(-1);
    const has = (test: (word: TimeWord) => boolean): boolean =>
      !!group?.hits.some(({ value }) => test(value.word));
    const again = apart && !!kind && has(kind);
    const isWhole = !!kind && has(isClock) && (has(isDate) || has(isPart));
    if (!group || again || isWhole) groups.push({ hits: [hit], apart: again });
    else group.hits.push(hit);
    apart = false;
  }
  // "Every day at 9 and at 17": what has no day of its own belongs to the time before it.
  return groups.reduce<Hit<TimeToken>[][]>((result, group) => {
    const has = (test: (word: TimeWord) => boolean): boolean =>
      group.hits.some(({ value }) => test(value.word));
    const isOwn = group.apart || (has(isDate) && (has(isClock) || has(isPart)));
    const before = result.at(-1);
    if (before && !isOwn) before.push(...group.hits);
    else result.push(group.hits);
    return result;
  }, []);
}

/** When the sentence says to run it. A second time does not fit in one schedule and is a gap. */
function readTime(
  all: readonly TokenHit[],
  numbers: string,
  said: (span: Span) => string,
  gaps: WishGap[]
): ReadWish['time'] {
  const hours = phrasesOf(numbers).map(number => number.split('/'));
  const scheduleOf = (hits: readonly Hit<TimeToken>[]): WizardSchedule | null =>
    readSchedule(
      hits.map(({ value, slots: [digits, minute, word, half] }) => ({
        word: value.word,
        hour: digits
          ? Number(digits)
          : word
            ? hours.findIndex(names => names.includes(word)) + 1
            : undefined,
        minute: half ? 30 : Number(minute ?? 0),
      }))
    );
  /** Their words, with those between them unless they mean something else. */
  const textOf = (hits: readonly Hit<TimeToken>[]): string =>
    hits
      .reduce<{ start: number; end: number }[]>((spans, hit) => {
        const last = spans.at(-1);
        const follows = all[all.indexOf(hit) - 1]?.end === last?.end;
        if (last && follows) last.end = hit.end;
        else spans.push({ start: hit.start, end: hit.end });
        return spans;
      }, [])
      .map(said)
      .join(' ');
  const clockOf = (schedule: WizardSchedule | null): string | undefined =>
    schedule?.cron?.split(' ', 2).join(' ');

  const [first, ...more] = timeGroups(all);
  if (!first) return null;
  const hits = [...first];
  for (const group of more) {
    // The same hour on other days is still one schedule.
    if (clockOf(scheduleOf(group)) === clockOf(scheduleOf(first))) hits.push(...group);
    else gaps.push({ said: textOf(group), reason: 'oneTime' });
  }
  const has = (word: TimeWord): boolean => hits.some(({ value }) => value.word === word);
  const schedule = has('other') || has('date') ? null : scheduleOf(hits);
  const isStep = has('hourly') || has('hours') || has('minutes');
  const names = (test: (word: TimeWord) => boolean): boolean =>
    isStep || hits.some(({ value }) => test(value.word));
  return {
    said: textOf(hits),
    schedule: schedule ?? MANUAL_SCHEDULE,
    ...(!schedule && { problem: has('date') ? 'date' : 'noTime' }),
    names: { hour: names(word => isClock(word) || isPart(word)), day: names(isDate) },
  };
}

// ── Folders ─────────────────────────────────────────────────────────────────

/** A folder's name in the shape its owner would write in a sentence: "Projects" also as "projects'". */
const LONG_NAME = 5;

const folderToken = (home: WishContext['home'], name: string | undefined): Token => ({
  kind: 'folder',
  path:
    home && name !== undefined ? (name ? joinLocalPath(home.path, name) : home.path) : undefined,
});

/** The folders in the home folder by their own names, also with a path that goes on from there. */
function namedFolders({ home, lang }: WishContext): Option<Token>[] {
  return (home?.folders ?? []).flatMap(name => {
    const small = fold(name, lang);
    const value = folderToken(home, name);
    return [
      { value, pattern: pattern(small, small.length < LONG_NAME) },
      { value, pattern: pattern(`${small}{}`, false, SUBPATH) },
    ];
  });
}

/** What people keep, each with the folder that holds it: "my photos" is Pictures, if it is there. */
function kindFolders({ words, home, lang }: WishContext): Option<Token>[] {
  return (Object.keys(FOLDER_NAMES) as FolderKind[]).flatMap(kind => {
    const phrases = phrasesOf(words.folders[kind]);
    const found = [...FOLDER_NAMES[kind], ...phrases].flatMap(
      start => home?.folders.find(name => fold(name, lang).startsWith(start)) ?? []
    );
    return phrases.map(phrase => ({
      value: folderToken(home, found[0]),
      pattern: pattern(phrase),
    }));
  });
}

// ── Reading a sentence ──────────────────────────────────────────────────────

type Token =
  | PlaceToken
  /** `full` is written out from the root on, so it is a folder of this device. */
  | { readonly kind: 'folder'; readonly path: string | undefined; readonly full?: boolean }
  | TimeToken
  | { readonly kind: 'goal'; readonly goal: WizardGoalId }
  | { readonly kind: 'answer'; readonly word: AnswerWord }
  /** `ahead` stands before the verb it is about; without it the verb is in it. */
  | { readonly kind: 'not'; readonly ahead: boolean }
  | {
      readonly kind:
        | 'path'
        | 'here'
        | 'cloud'
        | 'device'
        | 'next'
        | 'notify'
        | 'goOn'
        | 'only'
        | 'except'
        | 'cannot';
    };

interface PlaceToken {
  readonly kind: 'place';
  readonly cloud: WishCloud;
  readonly role?: Role;
}

interface TimeToken {
  readonly kind: 'time';
  readonly word: TimeWord;
}

type TokenHit = Hit<Token>;

/** A stretch of the text. */
interface Span {
  readonly start: number;
  readonly end: number;
}

const is =
  <K extends Token['kind']>(kind: K) =>
  (hit: TokenHit): hit is Hit<Extract<Token, { kind: K }>> =>
    hit.value.kind === kind;

const list = (value: Token, phrases: string, whole = false, slot?: string): Option<Token>[] =>
  phrasesOf(phrases).map(phrase => ({ value, pattern: pattern(phrase, whole, slot) }));

/**
 * The folders written after the names of clouds, and what to cut so that only the names are left:
 * the folder, and the quotation marks around both.
 */
function cloudFolders(
  text: string,
  { remotes, providers, home, lang }: WishContext
): { readonly cuts: readonly Span[]; readonly folders: readonly Span[] } {
  const cuts: Span[] = [];
  const folders: Span[] = [];
  if (!PATH_SIGN.test(text)) return { cuts, folders };
  const own = new Set((home?.folders ?? []).map(name => fold(name, lang)));
  const taken: Span[] = [PATH, QUOTED_PATH].flatMap(regex =>
    Array.from(text.matchAll(regex), ({ index, 0: path }) => ({
      start: index,
      end: index + path.length,
    }))
  );
  const names = [...remotes.map(({ name }) => name), ...providers.flatMap(namesOf)].map(name =>
    fold(name)
  );
  // "my drive/Photos" is in "my drive", not in "drive".
  for (const name of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    for (let at = text.indexOf(name); name && at >= 0; at = text.indexOf(name, at + 1)) {
      const end = at + name.length;
      if (!PATH_SIGN.test(text[end] ?? '')) continue;
      // "photos/2020" is the folder of this device when a cloud has the same name.
      if (text[end] !== ':' && own.has(name)) continue;
      if (!UNSPACED_START.test(name) && INSIDE.test(text.slice(0, at))) continue;
      if (taken.some(span => at < span.end && end > span.start)) continue;
      const quote = text[at - 1] ?? '';
      const quoted =
        quote === "'" && /\S/.test(text[at - 2] ?? ' ') ? undefined : CLOUD_PATHS_QUOTED[quote];
      const [inside, plain] = [quoted, CLOUD_PATH].map(regex => {
        if (!regex) return undefined;
        regex.lastIndex = end;
        return regex.exec(text)?.[0].length;
      });
      const length = inside ?? plain;
      if (!length) continue;
      if (inside) cuts.push({ start: at - 1, end: at });
      cuts.push({ start: end, end: end + length });
      folders.push({ start: end, end: end + length });
      taken.push({ start: at - 1, end: end + length });
    }
  }
  return { cuts: cuts.sort((a, b) => a.start - b.start), folders };
}

/** Everything in the sentence that means something, in the order it was written. */
function tokens(original: string, context: WishContext): TokenHit[] {
  const { words, goals, home, lang } = context;
  const time = (word: TimeWord): Token => ({ kind: 'time', word });
  // "at nine": the word may have a short ending, but it is not the start of "onedrive".
  const numbers = phrasesOf(words.numbers)
    .flatMap(number => number.split('/'))
    .map(escape)
    .sort((a, b) => b.length - a.length);
  // "8 thirty", "9時半": what stands after the hour for half past it.
  const half = `(?:[h時点點]?\\s*(${phrasesOf(words.half).map(escape).join('|')})(?:${LETTER})*)?`;
  const hour =
    `(?:(\\d{1,2})(?:[:.h時点點](\\d{2}))?(?!\\d)|` +
    `(${numbers.join('|')})(?:${LETTER}){0,3}(?!${LETTER}))${half}`;
  // The folders in clouds are cut out, so that the phrases find the names as if they stood alone.
  const folded = fold(original, lang);
  const { cuts, folders } = cloudFolders(folded, context);
  const short = cuts.reduceRight(
    (rest, { start, end }) => rest.slice(0, start) + rest.slice(end),
    folded
  );
  /** A place in the short text, in the sentence; one at a cut is before it, or after it. */
  const whole = (at: number, isAfter: boolean): number =>
    cuts.reduce(
      (to, { start, end }) => (to > start || (isAfter && to === start) ? to + end - start : to),
      at
    );
  const hits = findAll<Token>(short, [
    placeOptions(short, context.remotes, context.providers, words.place).map(option => ({
      pattern: option.pattern,
      value: {
        kind: 'place',
        role: option.value.role,
        cloud: {
          remote: option.value.place.remote?.name,
          provider: option.value.place.provider?.name,
        },
      },
    })),
    [
      { value: { kind: 'path' }, pattern: PATH },
      { value: { kind: 'path' }, pattern: QUOTED_PATH },
    ],
    kindFolders(context),
    [
      { value: time('clock'), pattern: DIGITAL_CLOCK },
      ...(Object.keys(words.times) as TimeWord[]).flatMap(word =>
        list(time(word), words.times[word], false, hour)
      ),
    ],
    (Object.keys(words.answers) as AnswerWord[]).flatMap(word =>
      list({ kind: 'answer', word }, words.answers[word])
    ),
    (['notify', 'goOn', 'cannot'] as const).flatMap(kind => list({ kind }, words[kind])),
    phrasesOf(words.not).map(phrase => ({
      value: { kind: 'not', ahead: phrase.endsWith('{}') },
      pattern: pattern(phrase),
    })),
    list(folderToken(home, ''), words.homeFolder),
    WIZARD_GOALS.filter(({ id }) => id !== 'chain').flatMap(({ id }) =>
      list({ kind: 'goal', goal: id }, goals[id] ?? '')
    ),
    list({ kind: 'device' }, words.device),
    list({ kind: 'cloud' }, words.cloud),
    // Short words, which also begin others: "this" and "thistle".
    (['here', 'next', 'only'] as const).flatMap(kind => list({ kind }, words[kind], true)),
    phrasesOf(words.except).map(phrase => ({
      value: { kind: 'except' },
      pattern: pattern(phrase, false, IS_UNSPACED.test(phrase) ? UNSPACED_WORD : A_WORD),
    })),
    // Last, so that a folder called "Download" does not take the word from what to do.
    namedFolders(context),
  ]).map(hit => ({
    ...hit,
    start: whole(hit.start, true),
    end: whole(hit.end, hit.value.kind === 'place'),
  }));
  // The sign in "gdrive / Photos" is not the root folder of this device.
  const isSign = ({ value, start, end }: TokenHit, index: number): boolean =>
    value.kind === 'path' &&
    end - start === 1 &&
    hits[index - 1]?.value.kind === 'place' &&
    !original.slice(hits[index - 1].end, start).trim();
  return hits
    .filter((hit, index) => !isSign(hit, index))
    .map((hit): TokenHit => {
      if (hit.value.kind === 'path') {
        const path = original.slice(hit.start, hit.end).replace(/^~/, home?.path ?? '~');
        return { ...hit, value: { kind: 'folder', path, full: true } };
      }
      if (hit.value.kind === 'place') {
        const at = folders.find(({ start, end }) => start >= hit.start && end <= hit.end);
        const path = at && folderIn(original.slice(at.start, at.end));
        return path
          ? { ...hit, value: { ...hit.value, cloud: { ...hit.value.cloud, path } } }
          : hit;
      }
      if (hit.value.kind !== 'folder' || !hit.value.path) return hit;
      const subpath = hit.slots[0];
      if (!subpath) return hit;
      return {
        ...hit,
        value: {
          kind: 'folder',
          path: `${hit.value.path}${original.slice(hit.end - subpath.length, hit.end)}`,
        },
      };
    });
}

/**
 * What must not be done, taken out of the sentence: "but don't back up my videos". When it names no
 * folder of its own ("don't copy the raw ones") it is a limit, which the plan cannot keep.
 */
function withoutRefused(
  text: string,
  all: readonly TokenHit[],
  said: (span: Span) => string,
  gaps: WishGap[]
): readonly TokenHit[] {
  const isGoal = is('goal');
  /** From a hit on, while nothing ends the clause. */
  const clause = (hits: readonly TokenHit[]): TokenHit[] => {
    const end = hits.findIndex(
      (hit, index) =>
        index > 0 &&
        (hit.value.kind === 'next' ||
          /[,、，;]/.test(
            text.slice(
              Math.min(hits[index - 1].end, hit.end),
              Math.max(hits[index - 1].start, hit.start)
            )
          ))
    );
    return end < 0 ? [...hits] : hits.slice(0, end);
  };
  const upToGoal = (hits: readonly TokenHit[]): readonly TokenHit[] => {
    const end = hits.findIndex(isGoal);
    return end < 0 ? hits : hits.slice(0, end);
  };

  return all.filter(is('not')).reduce<readonly TokenHit[]>((kept, not) => {
    const index = kept.indexOf(not);
    if (index < 0) return kept;
    const after = clause(kept.slice(index)).slice(1);
    const before = clause(kept.slice(0, index + 1).reverse()).slice(1);
    const rest = kept.filter(hit => hit !== not);
    let refused: readonly TokenHit[];
    if (not.value.ahead) {
      const [verb, ...objects] = after;
      // "Don't worry" is about nothing Tia does.
      if (!verb || !isGoal(verb) || verb.start - not.end > MAX_BEFORE_VERB) return rest;
      refused = [verb, ...upToGoal(objects)];
    } else {
      const objects = upToGoal(before);
      refused = objects.some(is('folder')) ? objects : upToGoal(after);
    }
    if (!refused.some(is('folder'))) {
      const start = Math.min(not.start, ...refused.map(hit => hit.start));
      const end = Math.max(not.end, ...refused.map(hit => hit.end));
      const next = kept.find(hit => hit.start >= end)?.start ?? text.length;
      const rest = text.slice(end, next).search(/[,、，;]|$/);
      gaps.push({ said: said({ start, end: end + rest }), reason: 'unknown' });
    }
    return rest.filter(hit => !refused.includes(hit));
  }, all);
}

/** Letters that may stand between "don't" and its verb: "please don't ever copy". */
const MAX_BEFORE_VERB = 8;

/**
 * A part for each cloud: "documents to nas and photos to gdrive" are two jobs, although no word
 * parts them. With a cloud the files come from, both clouds belong to one job.
 */
function byCloud(part: readonly TokenHit[]): readonly TokenHit[][] {
  const isFolder = is('folder');
  const isPlace = is('place');
  const named = part.filter(hit => isFolder(hit) || isPlace(hit));
  const turns = named.filter((hit, i) => i === 0 || hit.value.kind !== named[i - 1].value.kind);
  const isPaired = turns.length >= 4 && turns.length % 2 === 0;
  if (!isPaired || part.some(hit => isPlace(hit) && hit.value.role === 'from')) return [[...part]];
  const starts = turns.filter((_, i) => i > 0 && i % 2 === 0);
  // Where the verb comes first, the next verb is the one of the next job.
  const isVerbFirst = part.findIndex(is('goal')) < part.indexOf(turns[0]) && part.some(is('goal'));
  const cuts = starts.map(start => {
    let cut = part.indexOf(start);
    while (isVerbFirst && !isFolder(part[cut - 1]) && !isPlace(part[cut - 1])) cut--;
    return cut;
  });
  return [0, ...cuts].map((cut, i) => part.slice(cut, cuts[i] ?? part.length));
}

/** Words shorter than this are too easily another word with one letter changed. */
export const SHORTEST_TYPO = 4;

/** Whether one letter too many, too few or wrong, or two that changed places, tell them apart. */
export function isNear(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const [restA, restB] = [a.slice(start), b.slice(start)];
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

/**
 * The text with its typing errors put right: a word that means nothing, one letter away from the
 * start of one that does. The plan shows the words as they were read.
 */
function corrected(text: string, context: WishContext): string {
  const { words, goals, home, lang, remotes } = context;
  const all = tokens(text, context);
  const known = [
    ...new Set([
      ...[...Object.values(goals), ...Object.values(words.folders)]
        .flatMap(phrasesOf)
        .filter(phrase => !phrase.includes(' ')),
      ...Object.values(words.times).flatMap(phrasesOf).join(' ').split(' '),
      ...[...remotes.map(({ name }) => name), ...(home?.folders ?? [])].map(name =>
        fold(name, lang)
      ),
    ]),
    // A word that ends where it does is close to one that means something else.
  ].filter(word => word.length > SHORTEST_TYPO && !/\{\}|\|$/.test(word));

  return text.replace(/(?<![\p{L}\p{N}._/\\~-])\p{L}+/gu, (word: string, start: number) => {
    const typed = fold(word, lang);
    const isRead = all.some(hit => hit.start < start + word.length && hit.end > start);
    if (isRead || word.length < SHORTEST_TYPO || IS_UNSPACED.test(word)) return word;
    if (known.some(right => typed.startsWith(right))) return word;
    const near = known.flatMap(right =>
      [right.length, right.length - 1, right.length + 1].flatMap(length =>
        typed[0] === right[0] && length <= typed.length && isNear(typed.slice(0, length), right)
          ? [{ right, word: right + word.slice(length) }]
          : []
      )
    );
    // The one that explains most of the word.
    const best = near.sort((x, y) => y.right.length - x.right.length)[0]?.word;
    return best ?? word;
  });
}

/**
 * What a sentence asks for, as jobs the wizard can set up; null when it is no wish that says more
 * than a word: then the search results answer it.
 */
export function readWish(written: string, context: WishContext): ReadWish | null {
  const original = corrected(written.normalize('NFKC').replace(/[’‘]/g, "'"), context);
  const text = fold(original, context.lang);
  const said = ({ start, end }: Span): string => original.slice(start, end).trim();
  const gaps: WishGap[] = [];
  const read = tokens(original, context);
  const all = withoutRefused(text, read, said, gaps);
  gaps.push(
    ...unreadPaths(original, read).map((path): WishGap => ({ said: path, reason: 'unknown' }))
  );
  const limited = limits(original, all);
  const files = limited
    .map(limit => readFileTypes(limit, context.words))
    .concat(limited.length ? [] : looseTypes(original, read))
    .filter(found => !!found);
  // One filter has one direction, so a second limit is left out.
  gaps.push(
    ...limited
      .filter(limit => !readFileTypes(limit, context.words))
      .concat(files.length > 1 ? limited.slice(1) : [])
      .map((limit): WishGap => ({ said: limit, reason: 'unknown' }))
  );
  gaps.push(
    ...all.filter(is('cannot')).map((hit): WishGap => ({ said: said(hit), reason: 'cannot' }))
  );

  // The jobs: what stands between "and then"s. A part that only tells what to do at the end is none.
  const between: TokenHit[][] = [[]];
  for (const hit of all) {
    if (hit.value.kind === 'next') between.push([]);
    else between.at(-1)?.push(hit);
  }
  const goalOf = (part: readonly TokenHit[]): WizardGoalId | null =>
    readGoal(text, part, context.goals);
  const busy = between
    .flatMap(byCloud)
    .filter(
      part =>
        goalOf(part) || part.some(({ value }) => ['folder', 'place', 'here'].includes(value.kind))
    );
  const found = busy.flatMap((part, index) => {
    // "First my documents, then back up my photos": a part without a verb has the one beside it.
    const goal =
      goalOf(part) ??
      busy.slice(index).map(goalOf).find(Boolean) ??
      busy.slice(0, index).reverse().map(goalOf).find(Boolean) ??
      (isGoingToCloud(part) ? 'backup' : null);
    if (!goal) return [];
    const places = part.some(is('place'))
      ? []
      : (busy.map(other => other.filter(is('place'))).find(({ length }) => length) ?? []);
    const words = said({ start: part[0].start, end: part[part.length - 1].end });
    return readJobs(goal, [...part, ...borrowed(part, places)], context, said, gaps).map(job => ({
      job,
      words,
    }));
  });
  if (!found.length) return null;

  // Only something that ends can be a step; what goes on (a mount, a share) is set up by itself.
  const steps = found.filter(({ job }) => JOB_GOALS.includes(job.goal));
  const kept = found.length === 1 ? found : steps.length ? steps : found.slice(0, 1);
  for (const words of new Set(found.filter(one => !kept.includes(one)).map(one => one.words))) {
    gaps.push({ said: words, reason: 'alone' });
  }
  const jobs = apart(kept.map(({ job }) => job)).map(job => {
    if (!files.length) return job;
    if (canFilterFiles(flowOfGoal(job.goal, job.answers) ?? flowIfKept(job))) {
      return { ...job, files: files[0] };
    }
    gaps.push({ said: files[0].types.join(', '), reason: 'cannot' });
    return job;
  });
  const time = readTime(all, context.words.numbers, said, gaps);

  const [job] = jobs;
  const known = [
    job.said.folder,
    all.some(({ value: { kind } }) => kind === 'place' || kind === 'here') && job.said.cloud,
    job.said.target,
    job.files,
    time,
    Object.keys(job.answers).length,
  ];
  const vague = jobs.length === 1 && !known.some(Boolean);
  if (vague && !countMentions(text, context.words.cloud)) return null;

  const fitting = time && fitTime(jobs, time, gaps);
  return {
    jobs,
    time: fitting,
    gaps: gaps.filter(
      (gap, i) =>
        i === gaps.findIndex(({ said, reason }) => said === gap.said && reason === gap.reason)
    ),
    goOn: all.some(is('goOn')),
    notify: all.some(is('notify')),
    vague,
  };
}

/** What looks like a folder in a cloud and was not read as one: a folder may not go unsaid. */
function unreadPaths(original: string, all: readonly TokenHit[]): string[] {
  const isRead = (start: number, end: number, hits = all): boolean =>
    hits.some(hit => hit.start < end && hit.end > start);
  const afterClouds = all.filter(is('place')).flatMap(({ value, end }) => {
    const rest = original.slice(end);
    const more = value.cloud.path
      ? // The name went on: "gdrive/Backup照片".
        (/^[^\s,;、。.!?"“”„«»'()]+/.exec(rest)?.[0] ?? '')
      : (/^\s*[\\/>›]\s*[^\s,;、。]+/.exec(rest)?.[0] ?? /^:[^\s,;、。]+/.exec(rest)?.[0] ?? '');
    // After a sign it is a name, also when it begins like a word for something to do: "MirrorDst".
    const readers = value.cloud.path ? all : all.filter(is('place'));
    const isOpen = !!more && !isEmptyGap(more) && !isRead(end, end + more.length, readers);
    return isOpen ? [more.trim()] : [];
  });
  // "nope/Backup": no cloud of that name is there.
  const ofOthers = Array.from(
    original.matchAll(
      /(?<![^\s"“„'(])(\p{L}[^\s,;:"“”„'\\/]+)[:\\/]+[^\s,;"“”„'\\/:]{3,}[^\s,;"“”„']*/gu
    )
  ).flatMap(({ 0: path, 1: name, index }) => (isRead(index, index + name.length) ? [] : [path]));
  return [...afterClouds, ...ofOthers];
}

/**
 * Jobs that go to one folder of a cloud, each in a folder of its own there: "my documents and my
 * photos to gdrive/Backup". Two copies in one place would overwrite or delete each other's files.
 */
function apart(jobs: readonly ReadJob[]): ReadJob[] {
  const placeOf = ({ goal, answers, cloud, localPath }: ReadJob): string | null => {
    const flow = flowOfGoal(goal, answers);
    return (flow === 'upload' || flow === 'twoWay') && cloud?.path && localPath
      ? JSON.stringify([cloud.remote, cloud.provider, cloud.path])
      : null;
  };
  const places = jobs.map(placeOf);
  return jobs.map((job, index) => {
    const isShared = !!places[index] && places.filter(one => one === places[index]).length > 1;
    const name = job.localPath?.split(/[\\/]/).filter(Boolean).at(-1);
    return isShared && name
      ? { ...job, cloud: { ...job.cloud, path: `${job.cloud?.path}/${name}` } }
      : job;
  });
}

/**
 * The cloud another job names, for one that names none. The way the files go there says nothing
 * about this one, and what is copied from a folder of this device needs only the cloud it goes to.
 */
function borrowed(
  part: readonly TokenHit[],
  places: readonly Hit<PlaceToken>[]
): readonly TokenHit[] {
  const goal = places.filter(({ value }) => value.role !== 'from');
  if (places.length > 1 && !(part.some(is('folder')) && goal.length)) return places;
  const [place] = goal.length ? goal : places;
  return place ? [{ ...place, value: { ...place.value, role: undefined } }] : [];
}

/** The time as jobs of these kinds can keep it; one that never runs at a time has none. */
function fitTime(
  jobs: readonly ReadJob[],
  time: NonNullable<ReadWish['time']>,
  gaps: WishGap[]
): ReadWish['time'] {
  const isManual = !time.schedule.cron && !time.schedule.watch && !time.schedule.startup;
  const allowed = wishedSchedule(jobs, isManual ? DAILY_SCHEDULE : time.schedule);
  if (allowed) return isManual ? time : { ...time, schedule: allowed };
  if (!isManual || time.problem) gaps.push({ said: time.said, reason: 'noTime' });
  return null;
}

const DAILY_SCHEDULE: WizardSchedule = { ...MANUAL_SCHEDULE, cron: DAILY_CRON };

/** "My photos to the cloud every evening" leaves the verb out, and so does "gdrive to nas". */
function isGoingToCloud(part: readonly TokenHit[]): boolean {
  const isScheduled = part.some(is('time'));
  const places = part.filter(is('place'));
  if (places.length > 1 && places.some(({ value }) => value.role === 'to')) return true;
  return (
    part.some(({ value }) => value.kind === 'folder' || value.kind === 'here') &&
    part.some(({ value }) => value.kind === 'place' && (value.role === 'to' || isScheduled))
  );
}

/** The goal an answer speaks for by itself: "on my TV" is a wish to watch something there. */
const GOAL_OF_ANSWER: Readonly<Partial<Record<AnswerWord, WizardGoalId>>> = {
  mirror: 'backup',
  tv: 'share',
  browser: 'share',
  network: 'share',
};

/**
 * What the words speak for. A folder's name counts only when nothing else decides: "back up my
 * movies" is no wish to watch them. To get files back is told apart from the backup it names.
 */
function readGoal(
  text: string,
  part: readonly TokenHit[],
  goals: WishContext['goals']
): WizardGoalId | null {
  const spoken = part.flatMap(({ value }) =>
    value.kind === 'goal'
      ? [value.goal]
      : value.kind === 'answer'
        ? (GOAL_OF_ANSWER[value.word] ?? [])
        : []
  );
  if (!spoken.length) return null;
  const folders = part
    .filter(is('folder'))
    .map(({ start, end }) => text.slice(start, end))
    .join(', ');
  // "Copy it to my computer" is a download; "mount it on my computer" is none.
  const isCopy = spoken.every(goal => ['download', 'backup', 'migrate'].includes(goal));
  const score = (id: WizardGoalId): number =>
    spoken.filter(goal => goal === id).length * 10 +
    countMentions(folders, goals[id] ?? '') +
    (id === 'download' ? (isCopy ? 5 : -5) : 0) +
    // "Copy everything to another cloud" says as much for a backup, but names no folder of here.
    (id === 'migrate' && !folders ? 1 : 0);
  return [...new Set(spoken)].sort((a, b) => score(b) - score(a))[0];
}

/** What is left of a gap between phrases without its punctuation and particles. */
const isEmptyGap = (gap: string): boolean =>
  !/[\p{L}\p{N}]/u.test(gap.replace(/[\p{Script=Hiragana}的把将將里裡]/gu, ''));

/**
 * The words "only" and "except" are about that nothing else has taken: a limit Tia cannot set.
 * "Only my photos" has none left, because the folder says it all.
 */
function limits(original: string, all: readonly TokenHit[]): string[] {
  const gapBefore = (index: number): string =>
    original
      .slice(all[index - 1]?.end ?? 0, all[index]?.start)
      .split(/[,、，;]/)
      .at(-1) ?? '';
  const gapAfter = (index: number): string =>
    original.slice(all[index].end, all[index + 1]?.start).split(/[,、，;]/)[0];
  const isFolder = (index: number): boolean => all[index]?.value.kind === 'folder';

  return all.flatMap((hit, index) => {
    const { kind } = hit.value;
    if (kind !== 'only' && kind !== 'except') return [];
    // "Only on Wi-Fi" is no limit of the files.
    if (kind === 'only' && all[index + 1]?.value.kind === 'cannot') return [];
    let [first, last] = [index, index];
    if (kind === 'only') {
      // The folder it limits: beside it, or after the verb ("only back up my photos").
      while (['goal', 'device'].includes(all[last + 1]?.value.kind)) last++;
      if (isFolder(last + 1)) last++;
      else {
        last = index;
        if (isFolder(index - 1)) first--;
      }
    }
    const gaps = [gapBefore(first), gapAfter(last)];
    for (let i = first; i < last; i++) gaps.push(gapAfter(i));
    if (kind === 'only' && gaps.every(isEmptyGap)) return [];
    const from = all[first].start - gaps[0].length;
    return [original.slice(from, all[last].end + gaps[1].length).trim()];
  });
}

/** Kinds of files by the endings of their names; no word that also means something else. */
const FILE_TYPES =
  'pdf|docx?|xlsx?|pptx?|odt|ods|txt|csv|md|epub|jpe?g|png|gif|heic|webp|svg|psd|mp3|flac|wav|m4a|ogg|mp4|mkv|avi|mov|webm|rar|7z|iso';
/** One of them as a word: "pdf", ".pdf", "*.pdf", "PDFs", "pdf'leri"; not the end of a file's name. */
const FILE_TYPE = new RegExp(
  `(?<!${LETTER}|[./\\\\_-])[*]?[.]?(${FILE_TYPES})(?:'\\p{L}{1,5}|s|l[ea]r\\p{L}*)?(?!${LETTER})`,
  'gu'
);
const typesIn = (text: string): string[] => [
  ...new Set(
    Array.from(text.matchAll(FILE_TYPE), ([, type]) => type).flatMap(type =>
      /^jpe?g$/.test(type) ? ['jpg', 'jpeg'] : [type]
    )
  ),
];

/** A limit that speaks of kinds of files and of nothing else: "only pdf files", "except mp4". */
function readFileTypes(
  limit: string,
  { only, except, files, folders }: WishWords
): FileTypes | null {
  const text = fold(limit);
  const types = typesIn(text);
  if (!types.length) return null;
  const isOnly = countMentions(text, only) > 0;
  const beside = [only, except.replaceAll('{}', ','), files, ...Object.values(folders)].flatMap(
    phrasesOf
  );
  const rest = cutOut(
    text.replace(FILE_TYPE, ' '),
    findAll(text.replace(FILE_TYPE, ' '), [
      beside.map(phrase => ({ value: phrase, pattern: pattern(phrase) })),
    ])
  );
  return isEmptyGap(rest) ? { mode: isOnly ? 'only' : 'except', types } : null;
}

/** "Back up the pdf files in my documents" says "only" by naming them. */
function looseTypes(original: string, all: readonly TokenHit[]): FileTypes[] {
  const types = typesIn(fold(cutOut(original, all)));
  return types.length ? [{ mode: 'only', types }] : [];
}

/** The way the files go when the open question is only whether the old ones stay. */
const flowIfKept = ({ goal, answers }: WishJob): ReturnType<typeof flowOfGoal> =>
  flowOfGoal(goal, { keepOld: 'keep', ...answers });

/** A cloud of a job, and the words that name it; none when it was concluded. */
interface Side {
  readonly cloud: WishCloud;
  readonly said?: string;
}

/** One job, or one for each folder when several are named. */
function readJobs(
  spoken: WizardGoalId,
  part: readonly TokenHit[],
  { here, home, remotes, remoteHere }: WishContext,
  said: (span: Span) => string,
  gaps: WishGap[]
): ReadJob[] {
  const answers = readAnswers(part);
  const hereHit = here && part.find(is('here'));
  const written = part.filter(is('folder'));
  const folders: { path?: string; said: string }[] = written.map(hit => ({
    path: hit.value.path,
    said: said(hit),
  }));
  if (hereHit && 'localPath' in here && !folders.length) {
    folders.push({ path: here.localPath, said: said(hereHit) });
  }

  // The cloud the files come from leads; the order decides when the words do not.
  const isSame = (a: WishCloud, b: WishCloud): boolean =>
    a.remote === b.remote && a.provider === b.provider;
  const named = part.filter(is('place'));
  const places = named
    .filter(({ value: { cloud } }, index) => {
      const first = named.findIndex(({ value }) => isSame(value.cloud, cloud));
      return index === first;
    })
    // "In gdrive, to gdrive/Backup": the one that says more.
    .map(
      hit =>
        named.find(({ value: { cloud } }) => isSame(cloud, hit.value.cloud) && cloud.path) ?? hit
    )
    .sort((a, b) => rank(a.value.role) - rank(b.value.role));
  const sides: Side[] = places.map(hit => ({ cloud: hit.value.cloud, said: said(hit) }));
  const opened = hereHit && 'remote' in here ? here : undefined;
  if (opened && hereHit && sides[0]?.cloud.remote !== opened.remote) {
    sides.unshift({ cloud: { remote: opened.remote, path: opened.path }, said: said(hereHit) });
  }
  const isFrom = places[0]?.value.role === 'from';

  let goal = spoken;
  if (goal === 'devices' && !folders.length && sides.length > 1) {
    // Two clouds are copied one way; nothing keeps both the same.
    goal = 'migrate';
    answers.keepOld = 'keep';
    gaps.push({ said: sides.map(side => side.said).join(' + '), reason: 'oneWay' });
  } else if (goal === 'backup' && (isFrom || !folders.length) && (sides.length > 1 || opened)) {
    goal = 'migrate';
    answers.keepOld = 'keep';
  } else if (goal === 'backup' && isFrom) {
    goal = 'download';
  } else if (goal === 'migrate' && folders.length && sides.length < 2) {
    goal = 'backup';
    const verb = part.find(({ value }) => value.kind === 'goal' && value.goal === 'migrate');
    if (verb) gaps.push({ said: said(verb), reason: 'stays' });
  } else if (goal === 'migrate' && copies(part)) {
    answers.keepOld = 'keep';
  } else if (goal === 'explore' && sides.length > 1) {
    answers.explore = 'compareClouds';
  } else if (goal === 'explore' && folders.length) {
    answers.explore = 'compare';
  }

  const { questions } = getGoal(goal);
  for (const question of Object.keys(answers) as (keyof WizardAnswers)[]) {
    if (!questions.includes(question)) delete answers[question];
  }
  const flow = flowOfGoal(goal, answers);
  // A cloud nobody named is the one the user looks at, or the only one there is.
  const unnamed = (names: readonly string[]): Side | undefined => {
    const remote = names.find(name => name === remoteHere) ?? (names.length === 1 ? names[0] : '');
    const hit = part.find(is('cloud'));
    return remote ? { cloud: { remote }, said: hit && said(hit) } : undefined;
  };
  const names = remotes.map(({ name }) => name);
  const between = flow === 'cloudToCloud' || flow === 'cloudCompare';
  let [cloud, target]: (Side | undefined)[] = [sides[0] ?? unnamed(names), sides[1]];
  if (between && sides.length === 1 && !isFrom && places[0]?.value.role !== 'at' && !opened) {
    // "Move everything to OneDrive" names where it goes, not where it comes from.
    target = sides[0];
    cloud = unnamed(names.filter(name => name !== target?.cloud.remote));
  }

  // "My photos from gdrive" are in the cloud, where nobody can tell which folder is meant.
  const inCloud = flow === 'download' || flow === 'cloudToCloud';
  // "gdrive/Photos to /home/me/Photos" says both: the full path is where the files go.
  const goesTo =
    flow === 'download'
      ? written.find(
          ({ value }) =>
            value.full && (!!cloud?.cloud.path || value.path?.startsWith(home?.path ?? '\0'))
        )
      : undefined;
  const inside = written.filter(hit => hit !== goesTo);
  if (inCloud && cloud && inside.length) {
    const folder = inside.map(said).join(', ');
    if (cloud.cloud.path === undefined) cloud = { ...cloud, cloud: { ...cloud.cloud, folder } };
    else gaps.push(...inside.map((hit): WishGap => ({ said: said(hit), reason: 'unknown' })));
  }
  // A folder in a cloud this job has no place for.
  const used = [cloud, between ? target : undefined];
  for (const hit of named) {
    const { path } = hit.value.cloud;
    const isUsed = used.some(
      side => side && isSame(side.cloud, hit.value.cloud) && side.cloud.path === path
    );
    const isLeftOut = !used.some(side => side && isSame(side.cloud, hit.value.cloud));
    if (isLeftOut || (path && !isUsed)) gaps.push({ said: said(hit), reason: 'unknown' });
  }

  const usesFolder = flow === 'upload' || flow === 'twoWay' || flow === 'compare';
  // The folder a download goes to is one that is open here; a word names one in the cloud.
  const isOpenFolder = flow === 'download' && !!hereHit && 'localPath' in here;
  const into = goesTo && { path: goesTo.value.path, said: said(goesTo) };
  const sources =
    usesFolder && folders.length ? folders : [into ?? (isOpenFolder ? folders[0] : undefined)];
  return sources.map(folder => {
    if (folder && folder.path === undefined) gaps.push({ said: folder.said, reason: 'noFolder' });
    return {
      goal,
      answers,
      ...(folder?.path !== undefined && { localPath: folder.path }),
      ...(cloud && { cloud: cloud.cloud }),
      ...(between && target && { target: target.cloud }),
      said: {
        folder: folder?.said,
        cloud: cloud?.said,
        target: between ? target?.said : undefined,
      },
    };
  });
}

/** The verb is to copy, so the files stay where they are. */
const copies = (part: readonly TokenHit[]): boolean =>
  part.some(({ value }) => value.kind === 'goal' && value.goal === 'backup');

const rank = (role: Role | undefined): number => (role === 'from' ? 0 : role === 'to' ? 2 : 1);

/** Only answers that were written out. What happens to deleted files is never concluded. */
function readAnswers(part: readonly TokenHit[]): WizardAnswers {
  const said = new Set(part.filter(is('answer')).map(({ value }) => value.word));
  return {
    ...(said.has('mirror') ? { deleted: 'mirror' } : said.has('keep') && { deleted: 'keep' }),
    ...(said.has('keep') && { keepOld: 'keep' }),
    ...(said.has('tv')
      ? { device: 'tv' }
      : said.has('browser')
        ? { device: 'browser' }
        : said.has('network') && { device: 'folder' }),
  };
}

// ── A change to what is there ───────────────────────────────────────────────

/** "5 MB", "500k", "2,5 МБ" and "20 Mbit", with whatever ending the sentence puts on it. */
const RATE = new RegExp(
  `(?<!${LETTER}|[.,])(\\d+(?:[.,]\\d+)?)\\s*([kmgкмг])(?:(?:i?b|б)(it|ps|ит)?\\p{L}*|(?!${LETTER}))`,
  'u'
);
const RATE_UNIT: Readonly<Record<string, string>> = {
  k: 'K',
  к: 'K',
  m: 'M',
  м: 'M',
  g: 'G',
  г: 'G',
};

/** The speed limit a sentence gives, as rclone writes it (bytes per second); null for none. */
export function readSpeed(
  text: string,
  phrases: string
): { readonly said: string; readonly rate: string } | null {
  const match = countMentions(text, phrases) ? RATE.exec(fold(text)) : null;
  if (!match) return null;
  const [said, amount, unit, bits] = match;
  const written = text.slice(match.index, match.index + said.length);
  // "Mbps" are bits and "MBps" are bytes.
  const isBits = !!bits && !(bits === 'ps' && written.includes('B'));
  const value = Number(amount.replace(',', '.')) / (isBits ? 8 : 1);
  if (!value) return null;
  return {
    said: written,
    rate: `${Number(value.toFixed(3))}${RATE_UNIT[unit]}`,
  };
}

/**
 * The cron expression a job gets when a sentence names a new time for it. "At 22" keeps the days
 * the job has, and "on sundays" keeps its hour.
 */
export function changedCron(
  before: string | null,
  { schedule: { cron }, names }: NonNullable<ReadWish['time']>
): string | null {
  const [old, wanted] = [before, cron].map(one => /^(\d+ [\d,]+) (.+)$/.exec(one ?? ''));
  if (!old || !wanted) return cron;
  return `${(names.hour ? wanted : old)[1]} ${(names.day ? wanted : old)[2]}`;
}
