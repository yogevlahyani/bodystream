import { PermissionsAndroid, Platform } from 'react-native';
import { phoneMotion } from '../modules/phone-motion';
import { addThisPhone, deleteMotion, removeDevice } from './api';
import { getServer } from './auth';

/** Null where the phone can't record its motion. */
export function motionState() {
  const state = phoneMotion?.state();
  return state?.available ? state : null;
}

/** Drops what another account left on this phone. */
export async function checkMotion(owner: string) {
  const known = phoneMotion?.state().owner;
  if (known && known !== owner) await phoneMotion!.forget();
}

export async function setMotion(owner: string, on: boolean) {
  if (!on) return phoneMotion!.stop();
  await checkMotion(owner);
  // It records without this too, but then Android doesn't show that it does.
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
  }
  if (phoneMotion!.state().device) phoneMotion!.resume();
  else await register(owner);
  // Android starts it a moment later.
  for (let tries = 0; tries < 20 && phoneMotion!.state().since === null; tries++)
    await new Promise((resolve) => setTimeout(resolve, 100));
}

async function register(owner: string) {
  const { Brand, Model } = Platform.constants as { Brand?: string; Model?: string };
  const { id, token } = await addThisPhone([Brand, Model].filter(Boolean).join(' ') || 'Phone');
  phoneMotion!.start(owner, getServer(), id, token);
}

/** Deletes what the server has and what still waits here. A running recording goes on. */
export async function eraseMotion() {
  await phoneMotion!.drop();
  await deleteMotion();
}

/** Stops the recording and sends the rest. Returns how many bytes couldn't go. */
export const finishMotion = async () => (motionState()?.owner ? phoneMotion!.stopAndSend() : 0);

/** For signing out, while the login still works. */
export async function forgetMotion() {
  const device = phoneMotion?.state().device;
  if (device) await removeDevice(device).catch(() => undefined);
  await phoneMotion?.forget();
}
