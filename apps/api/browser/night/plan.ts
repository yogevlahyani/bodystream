/** What a night gets when it looks like dream sleep. The person hears which one it was at the end. */
export type Kind = 'nothing' | 'sound' | 'vibration';

export interface Report {
  /** Null: nothing that they remember. */
  vivid: number | null;
  lucid: boolean;
  noticed: 'no' | 'unsure' | 'yes';
  text: string;
}

export interface Night {
  startedAt: number;
  /** The first night only shows whether the data gets through. */
  check: boolean;
  kind: Kind;
  plays: number;
  played: number;
  stirred: number;
  /** Minutes with an answer, and all since it started to listen. */
  known: number;
  listened: number;
  battery: [start: number | null, end: number | null];
  report: Report | null;
}

export interface Test {
  /** The loudness that was just barely heard. */
  barely: number | null;
  sound: boolean;
  vibration: boolean;
  /** From 1 to 255. */
  strength: number;
  /** What the next nights get, dealt in advance. */
  dealt: Kind[];
  nights: Night[];
  open: boolean;
}

export const EACH = 20;
export const NEW: Test = {
  barely: null,
  sound: true,
  vibration: true,
  strength: 80,
  dealt: [],
  nights: [],
  open: false,
};

export const kinds = ({ sound, vibration }: Pick<Test, 'sound' | 'vibration'>): Kind[] => [
  'nothing',
  ...(sound ? (['sound'] as const) : []),
  ...(vibration ? (['vibration'] as const) : []),
];

const random = (below: number) =>
  Math.floor((crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32) * below);

/** Each kind twice, shuffled, so that all kinds get about the same share of early and late nights. */
export function deal(of: Kind[], below = random): Kind[] {
  const cards = [...of, ...of];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = below(i + 1);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

/** Takes the next night's card. */
export function nextKind(test: Test): Kind {
  if (test.dealt.length === 0) test.dealt = deal(kinds(test));
  return test.dealt.shift()!;
}

/** Nights that say something: with a report, and with a moment that looked like dream sleep. */
export const counted = (test: Test) =>
  test.nights.filter((night) => !night.check && night.report && night.plays > 0);
export const planned = (test: Test) => EACH * kinds(test).length;

export interface Compared {
  kind: Kind;
  nights: number;
  lucid: number;
  vivid: number | null;
  /** How often luck alone makes a difference to the quiet nights at least this big. */
  luck: { lucid: number; vivid: number } | null;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Shuffles which night was which, many times. */
export function luck(some: number[], others: number[], tries = 4_000, below = random) {
  if (some.length < 2 || others.length < 2) return 1;
  const found = Math.abs(mean(some) - mean(others));
  const all = [...some, ...others];
  let asBig = 0;
  for (let t = 0; t < tries; t++) {
    for (let i = all.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [all[i], all[j]] = [all[j]!, all[i]!];
    }
    if (Math.abs(mean(all.slice(0, some.length)) - mean(all.slice(some.length))) >= found - 1e-9)
      asBig++;
  }
  return (asBig + 1) / (tries + 1);
}

export function compare(test: Test): Compared[] {
  const all = counted(test);
  const of = (kind: Kind) =>
    all.filter((night) => night.kind === kind).map((night) => night.report!);
  const lucid = (reports: Report[]) => reports.map((report) => Number(report.lucid));
  const vivid = (reports: Report[]) =>
    reports.map((report) => report.vivid).filter((value) => value !== null);
  const quiet = of('nothing');
  return kinds(test).map((kind) => {
    const reports = of(kind);
    return {
      kind,
      nights: reports.length,
      lucid: lucid(reports).reduce((sum, value) => sum + value, 0),
      vivid: vivid(reports).length > 0 ? mean(vivid(reports)) : null,
      luck:
        kind === 'nothing'
          ? null
          : {
              lucid: luck(lucid(reports), lucid(quiet)),
              vivid: luck(vivid(reports), vivid(quiet)),
            },
    };
  });
}

const PLACE = 'bodystream.night';

export function load(): Test {
  try {
    const kept = localStorage.getItem(PLACE);
    return kept ? { ...NEW, ...(JSON.parse(kept) as Test) } : structuredClone(NEW);
  } catch {
    return structuredClone(NEW);
  }
}

export const keep = (test: Test) => localStorage.setItem(PLACE, JSON.stringify(test));
