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
});

export type LiveMessage = z.infer<typeof liveSamples> & { watch: string };

const END = Symbol('end');

/**
 * Connects each person's watches to their open phone apps. It only passes things on, in the memory
 * of this one server: what nobody listens to is gone, and the recording arrives on its own as blocks.
 */
@Injectable()
export class LiveHub implements OnModuleDestroy {
  private readonly samples = new EventEmitter().setMaxListeners(0);
  private readonly looks = new EventEmitter().setMaxListeners(0);

  send(userId: string, message: LiveMessage) {
    this.samples.emit(userId, message);
  }

  /** Calls [end] when the server stops. Returns what stops the listening. */
  listen(userId: string, take: (message: LiveMessage) => void, end: () => void) {
    this.samples.on(userId, take);
    this.samples.on(END, end);
    return () => {
      this.samples.off(userId, take);
      this.samples.off(END, end);
    };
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
    this.samples.emit(END);
    this.looks.emit(END);
  }
}
