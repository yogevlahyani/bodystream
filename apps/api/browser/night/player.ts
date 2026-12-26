/** When the sound may play. Everything is counted in minutes of the watch's clock. */
export const RULES = {
  /** Dream sleep comes late in the night, and until then the watch can save its battery. */
  listenAfter: 120,
  soundAfter: 150,
  /** Minutes in a row that look like dream sleep. */
  inARow: 2,
  /** At one time, and then a rest. */
  longest: 15,
  rest: 5,
  /** After the wrist moved, as that can be someone who wakes up. */
  still: 5,
  wholeNight: 90,
  /** How sure the guess has to be to start, and to go on. */
  start: 0.5,
  goOn: 0.35,
};

export type Turn = 'start' | 'stop' | null;

/**
 * Decides from each minute whether the sound should be on. It does so in the same way on silent
 * nights, so that both kinds of night can be compared.
 */
export class Player {
  playing = false;
  /** Minutes with sound, or that would have had it. */
  played = 0;
  plays = 0;
  /** How often the wrist moved while it played. */
  stirred = 0;
  private row = 0;
  private since = 0;
  private notBefore: number;

  constructor(
    startedAt: number,
    private readonly rules = RULES,
  ) {
    this.notBefore = startedAt + rules.soundAfter;
  }

  /** [chance] is that of dream sleep, or null where the watch can't tell. */
  minute(at: number, chance: number | null): Turn {
    const { inARow, longest, wholeNight, start, goOn } = this.rules;
    this.row = chance !== null && chance >= start ? this.row + 1 : 0;
    if (this.playing) {
      this.played++;
      const over = at - this.since >= longest || this.played >= wholeNight;
      return over || chance === null || chance < goOn ? this.stop(at, this.rules.rest) : null;
    }
    if (this.row < inARow || at < this.notBefore || this.played >= wholeNight) return null;
    this.playing = true;
    this.plays++;
    this.since = at;
    return 'start';
  }

  /** At once, and not only at the end of the minute. */
  moved(at: number): Turn {
    this.row = 0;
    const next = at + this.rules.still;
    if (!this.playing) {
      this.notBefore = Math.max(this.notBefore, next);
      return null;
    }
    this.stirred++;
    return this.stop(at, this.rules.still);
  }

  /** Without data nobody knows what goes on. */
  lost(at: number): Turn {
    this.row = 0;
    return this.playing ? this.stop(at, this.rules.still) : null;
  }

  private stop(at: number, pause: number): Turn {
    this.playing = false;
    this.notBefore = Math.max(this.notBefore, at + pause);
    return 'stop';
  }
}
