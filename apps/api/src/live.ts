import { EventEmitter } from 'node:events';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { z } from 'zod';

/** What a watch sends several times a second while somebody looks. The README explains it. */
export const liveSamples = z.object({
  sentAt: z.number(),
  clock: z.number().nullable(),
  streams: z
    .record(z.string().max(32), z.array(z.array(z.number().nullable()).min(2).max(16)).max(5_000))
    .refine((streams) => Object.keys(streams).length <= 32, 'Too many streams'),
  /** Sent by watch apps that can vibrate when asked. */
  vibrates: z.boolean().optional(),
});

export type LiveMessage = Omit<z.infer<typeof liveSamples>, 'vibrates'> & { watch: string };

/** How often the watch sends while the phone app is open. */
export const FAST_MILLIS = 250;
/** Later than that nobody wants the vibration any more. */
const VIBRATE_WAIT_MILLIS = 12_000;

const END = Symbol('end');

/**
 * Connects each person's watches to their open phone apps. It only passes things on, in the memory
 * of this one server: what nobody listens to is gone, and the recording arrives on its own as blocks.
 */
@Injectable()
export class LiveHub implements OnModuleDestroy {
  private readonly samples = new EventEmitter().setMaxListeners(0);
  private readonly looks = new EventEmitter().setMaxListeners(0);
  private readonly paces = new Map<string, number[]>();
  private readonly vibrations = new Map<
    string,
    { strength: number; done: (arrived: boolean) => void }
  >();

  send(userId: string, message: LiveMessage) {
    this.samples.emit(userId, message);
  }

  /**
   * Somebody wants new samples [every] so many milliseconds. Calls [end] when the server stops.
   * Returns what stops the listening.
   */
  listen(userId: string, every: number, take: (message: LiveMessage) => void, end: () => void) {
    this.samples.on(userId, take);
    this.samples.on(END, end);
    this.paces.set(userId, [...(this.paces.get(userId) ?? []), every]);
    let listening = true;
    return () => {
      if (!listening) return;
      listening = false;
      this.samples.off(userId, take);
      this.samples.off(END, end);
      const others = [...this.paces.get(userId)!];
      others.splice(others.indexOf(every), 1);
      if (others.length > 0) this.paces.set(userId, others);
      else this.paces.delete(userId);
    };
  }

  /** What the most impatient listener wants. */
  pace(userId: string) {
    return Math.min(...(this.paces.get(userId) ?? [FAST_MILLIS]));
  }

  /** Goes out with the answer to the watch's next samples. False if the watch didn't ask in time. */
  vibrate(userId: string, strength: number): Promise<boolean> {
    this.vibrations.get(userId)?.done(false);
    return new Promise((resolve) => {
      const done = (arrived: boolean) => {
        clearTimeout(timer);
        this.vibrations.delete(userId);
        resolve(arrived);
      };
      const timer = setTimeout(() => done(false), VIBRATE_WAIT_MILLIS);
      this.vibrations.set(userId, { strength, done });
    });
  }

  /** For the watch: how strong to vibrate now, or null. */
  takeVibration(userId: string) {
    const waiting = this.vibrations.get(userId);
    waiting?.done(true);
    return waiting?.strength ?? null;
  }

  /** Somebody has the phone app open. */
  look(userId: string) {
    this.looks.emit(userId);
  }

  /** True as soon as somebody opens the phone app, false after [seconds] or when [gone] aborts. */
  waitForLook(userId: string, seconds: number, gone: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (looked: boolean) => {
        clearTimeout(timer);
        this.looks.off(userId, yes);
        this.looks.off(END, no);
        gone.removeEventListener('abort', no);
        resolve(looked);
      };
      const yes = () => done(true);
      const no = () => done(false);
      const timer = setTimeout(no, seconds * 1_000);
      this.looks.on(userId, yes);
      this.looks.on(END, no);
      gone.addEventListener('abort', no);
    });
  }

  onModuleDestroy() {
    for (const { done } of [...this.vibrations.values()]) done(false);
    this.samples.emit(END);
    this.looks.emit(END);
  }
}
