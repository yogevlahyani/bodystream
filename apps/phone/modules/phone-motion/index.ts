import { requireOptionalNativeModule } from 'expo';

export interface MotionState {
  /** False on a phone without a motion sensor, or with an Android from before 2017. */
  available: boolean;
  /** Whose account the motion goes to. */
  owner: string | null;
  /** This phone's id on the server. */
  device: string | null;
  on: boolean;
  /** When the recording that runs now started, in Unix milliseconds. Null if none runs. */
  since: number | null;
  /** This phone's sensors can't wake it, so the recording keeps it awake then. Null if they can. */
  keepsAwake: 'moving' | 'always' | null;
  /** How much of the time since then has no samples. */
  missingSeconds: number;
  waitingBytes: number;
  problem: string | null;
}

interface PhoneMotion {
  state(): MotionState;
  /** The token can only upload this phone's motion. */
  start(owner: string, server: string, device: string, token: string): void;
  /** Starts again with the device it already has. */
  resume(): void;
  /** Returns when the last samples are in a file. They go on the next Wi-Fi. */
  stop(): Promise<void>;
  /** Also sends what is left, for at most 20 seconds. Returns how many bytes couldn't go. */
  stopAndSend(): Promise<number>;
  /** Deletes what this phone hasn't sent yet. */
  drop(): Promise<void>;
  /** Stops, and forgets the account and everything that waits. */
  forget(): Promise<void>;
}

/** Null where there is no such thing, which is everywhere but Android. */
export const phoneMotion = requireOptionalNativeModule<PhoneMotion>('PhoneMotion');
