/** The levels that Shoal tells apart in a log: its own, and those of the pods. */
export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** What programs call each level. */
const NAMES: Record<LogLevel, string> = {
  error:
    'error err eror severe critical crit fatal ftl panic dpanic pnc emergency emerg alert fail',
  warn: 'warn warning wrn',
  info: 'info inf information informational notice note log success',
  debug: 'debug dbug dbg trace trce trc verbose vrb fine finer finest',
};

const LEVEL_OF_NAME = new Map(
  LOG_LEVELS.flatMap((level) =>
    NAMES[level].split(' ').map((name) => [name, level] as const)
  )
);

/** Names that also begin a sentence in capitals: a date has to come before. */
const ORDINARY_WORDS = new Set(
  'alert fail fine finer finest log note panic success'.split(' ')
);

/** The numbers of pino and bunyan (10 to 60) and of Monolog (100 to 600). */
const LEVEL_OF_NUMBER = new Map<unknown, LogLevel>([
  [10, 'debug'],
  [20, 'debug'],
  [30, 'info'],
  [40, 'warn'],
  [50, 'error'],
  [60, 'error'],
  [100, 'debug'],
  [200, 'info'],
  [250, 'info'],
  [300, 'warn'],
  [400, 'error'],
  [500, 'error'],
  [550, 'error'],
  [600, 'error'],
]);

const LEVEL_OF_LETTER = new Map<string | undefined, LogLevel>([
  ['C', 'error'],
  ['E', 'error'],
  ['F', 'error'],
  ['W', 'warn'],
  ['I', 'info'],
  ['D', 'debug'],
]);

/** `E1231 10:20:30.123` (klog), `[E 2026-12-31` (Jupyter), `E, [2026` (Ruby). */
const LETTER = /^(?:([IWEF])\d{4,8} \d\d:|\[([CEWID]) \d|([FEWID]), \[)/;

/** The keys of a JSON object that hold its level, in small letters. */
const JSON_KEYS = new Set(
  'level severity lvl loglevel log.level levelname level_name severity_text @l'.split(
    ' '
  )
);

/** Longer lines are not read as JSON, and the level is not looked for further. */
const MAX_JSON_CHARS = 200_000;
const MAX_START_CHARS = 2_000;
/** What may come before the level: a date, a thread, a few pairs. */
const MAX_PARTS = 16;

const nameLevel = (name = ''): LogLevel | undefined =>
  LEVEL_OF_NAME.get(name.toLowerCase());

function jsonLevel(line: string): LogLevel | null {
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  const values = Object.entries(entry)
    .filter(([key]) => JSON_KEYS.has(key.toLowerCase()))
    .map(([, value]) => value);
  // The Elastic Common Schema also writes {"log":{"level":"error"}}.
  const { log } = entry as { log?: { level?: unknown } | null };
  values.push(log?.level);
  // MongoDB: {"t":{...},"s":"E","c":"NETWORK","msg":"..."}
  if (typeof entry.s === 'string' && 'c' in entry && 't' in entry) {
    return LEVEL_OF_LETTER.get(entry.s[0]) ?? null;
  }
  const names = values.filter((value) => typeof value === 'string');
  return (
    names.map(nameLevel).find(Boolean) ??
    values.map((value) => LEVEL_OF_NUMBER.get(value)).find(Boolean) ??
    null
  );
}

// Each one is tried where the part before it ended (the `y` flag).
const BETWEEN = /[\s|:,\]-]*/y;
const LEVEL_PAIR =
  /(?:level|lvl|severity|loglevel|log\.level|levelname)=("?)([a-z]+)\1(?=[\s,]|$)/iy;
const PAIR = /[\w.@/-]+=(?:"(?:[^"\\]|\\.)*"|[^\s"]*)/y;
/** `[error]`, `[ info]`, `[core:error]`, `<info>`. */
const IN_BRACKETS = /[[<]\s*(?:[\w.-]+:)?([a-z]+)\s*[\]>]/iy;
/** `ERROR`, and `app.ERROR:` of Monolog. */
const IN_CAPITALS = /(?:[\w-]+\.(?=[A-Z]+:))?([A-Z]{3,13})(?=[\s:|\]/]|$)/y;
/** `error: ...`. */
const WITH_COLON = /([a-z]+):(?=\s|$)/iy;
/** `error`, in a column of its own. */
const IN_COLUMN = /([a-z]+)(?=\s*[\t|])/iy;
const DATE = /\d+[-/:.](?:\d|[A-Z][a-z]{2}\b)[\w:.,/+-]*|\d{10,}/y;
/** A date inside brackets is read on: `[2026-12-31 10:20:30 ERROR shop]`. */
const OPEN_DATE = /\[(?=\d+[-/:.]\d)/y;
const GROUP = /\[[^\][]*\]|\([^()]*\)|<[^<>]*>|\{[^{}]*\}/y;
/** The process, or the time zone. */
const AFTER_DATE =
  /[+#-]?\d+(?=[\s\]]|$)|(?:AM|PM|UTC|GMT|[A-Z]{2,4}T)(?=[\s\]])/y;
/** The name of a logger between dashes or bars. */
const LOGGER = /[\w.$/:-]+(?=\s+[-|]\s)/y;

/**
 * The level at the start of a line of text. What comes before it can only be
 * what a log puts there: at the first word of a sentence there is no level.
 */
function textLevel(line: string): LogLevel | null {
  const start = line.slice(0, MAX_START_CHARS);
  let at = 0;
  const read = (part: RegExp): RegExpExecArray | null => {
    part.lastIndex = at;
    const found = part.exec(start);
    if (found) at = part.lastIndex;
    return found;
  };
  /** The level that `part` names. It stays where it was when there is none. */
  const levelIn = (part: RegExp, group = 1): LogLevel | undefined => {
    const before = at;
    const found = read(part);
    const level = found ? nameLevel(found[group]) : undefined;
    if (!level) at = before;
    return level;
  };

  for (let parts = 0; parts < MAX_PARTS && at < start.length; parts++) {
    const between = read(BETWEEN)![0];
    const word = at;
    const capitals = levelIn(IN_CAPITALS);
    if (
      capitals &&
      (parts > 0 ||
        start[at] === ':' ||
        !ORDINARY_WORDS.has(start.slice(word, at).toLowerCase()))
    ) {
      return capitals;
    }
    at = word;
    const level =
      levelIn(LEVEL_PAIR, 2) ??
      levelIn(IN_BRACKETS) ??
      levelIn(WITH_COLON) ??
      (/[\t|]/.test(between) ? levelIn(IN_COLUMN) : undefined);
    if (level) return level;
    const goesOn =
      read(PAIR) ??
      read(DATE) ??
      read(OPEN_DATE) ??
      read(GROUP) ??
      (parts > 0 ? read(AFTER_DATE) : null) ??
      (parts > 0 && /[-|]/.test(between) ? read(LOGGER) : null);
    if (!goesOn) return null;
  }
  return null;
}

/**
 * The level that a line of the log of a pod says it has, or `null`: a line that
 * only talks about an error is not one. It knows JSON, `level=error`, klog
 * (`E1231 ...`), `[error]`, `ERROR` after a date, and `error: ...`.
 */
export function lineLevel(line: string): LogLevel | null {
  if (line.startsWith('{')) {
    return line.length > MAX_JSON_CHARS ? null : jsonLevel(line);
  }
  const letter = LETTER.exec(line);
  if (letter) {
    return LEVEL_OF_LETTER.get(letter[1] ?? letter[2] ?? letter[3]) ?? null;
  }
  return textLevel(line);
}
