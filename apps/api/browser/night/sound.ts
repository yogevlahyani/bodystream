/**
 * A soft tone that swells and fades 40 times a second. A plain 40 Hz tone is too deep for a phone's
 * speaker; the brain follows the swelling. Of the tones tested on people, low ones worked best
 * (Ross et al., 2000), and 500 Hz is about the lowest that a small speaker still plays well.
 */
export const PULSES = 40;
export const TONE = 500;

const FADE_IN_SECONDS = 30;
const FADE_OUT_SECONDS = 2;
const ALLOWED_MILLIS = 2_000;
/** However loud somebody sets it. */
const LOUDEST = 0.5;
/**
 * How much louder than "just barely heard". Under about 15 dB the brain hardly follows the pulses
 * (Ross et al., 2000), and every dB more makes waking up likelier.
 */
const ABOVE_BARELY_DB = 15;

export const louder = (level: number, db: number) => level * 10 ** (db / 20);
/** The level for the night, from the one that was just barely heard in the same bed. */
export const nightLevel = (barely: number) => Math.min(LOUDEST, louder(barely, ABOVE_BARELY_DB));

export function buildSound(context: BaseAudioContext, to: AudioNode) {
  const tone = context.createOscillator();
  tone.frequency.value = TONE;
  // Goes from 0 to 1 and back, 40 times a second.
  const swell = context.createGain();
  swell.gain.value = 0.5;
  const pulses = context.createOscillator();
  pulses.frequency.value = PULSES;
  const depth = context.createGain();
  depth.gain.value = 0.5;
  pulses.connect(depth).connect(swell.gain);
  tone.connect(swell).connect(to);
  return { start: () => [tone, pulses].forEach((one) => one.start()) };
}

export class Sound {
  private readonly context = new AudioContext();
  private readonly volume = this.context.createGain();
  private started = false;

  constructor() {
    this.volume.gain.value = 0;
    this.volume.connect(this.context.destination);
  }

  /** A browser allows sound only after a touch, so call this from one. False if it still doesn't. */
  async allow() {
    if (!this.started) buildSound(this.context, this.volume).start();
    this.started = true;
    // Where it isn't allowed, this never ends.
    await Promise.race([
      this.context.resume(),
      new Promise((resolve) => setTimeout(resolve, ALLOWED_MILLIS)),
    ]);
    return this.context.state === 'running';
  }

  play(level: number, seconds = FADE_IN_SECONDS) {
    this.glide(Math.min(LOUDEST, level), seconds);
  }

  stop(seconds = FADE_OUT_SECONDS) {
    this.glide(0, seconds);
  }

  get level() {
    return this.volume.gain.value;
  }

  private glide(level: number, seconds: number) {
    const { gain } = this.volume;
    const { currentTime } = this.context;
    gain.cancelScheduledValues(currentTime);
    gain.setValueAtTime(gain.value, currentTime);
    gain.linearRampToValueAtTime(level, currentTime + seconds);
  }
}
