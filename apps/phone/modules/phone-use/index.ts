import { requireOptionalNativeModule } from 'expo';

export interface UseEvent {
  /** Unix milliseconds. */
  t: number;
  /** An app came to the front or left it, or the screen went on or off. */
  type: 'front' | 'back' | 'on' | 'off';
  app: string | null;
}

interface PhoneUse {
  isAllowed(): boolean;
  /** Android's own page, where only the person can turn this on. */
  openSettings(): void;
  events(from: number, to: number): Promise<UseEvent[]>;
}

/** Null where there is no such thing, which is everywhere but Android. */
export const phoneUse = requireOptionalNativeModule<PhoneUse>('PhoneUse');
