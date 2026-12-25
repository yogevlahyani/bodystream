import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { clock, dayName, dayOf, duration, megabytes, messageOf } from './format';
import { eraseMotion, motionState, setMotion } from './motion';
import { Button, Notice, Problem, Quiet, Toggle } from './ui';

const LOOK_EVERY = 3_000;

/** The switch for this phone's own motion, and how the recording is doing. */
export function MotionSwitch({ owner }: { owner: string }) {
  const [state, setState] = useState(motionState);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setState(motionState()), LOOK_EVERY);
    return () => clearInterval(timer);
  }, []);

  if (!state) return null;
  const mine = state.owner === null || state.owner === owner;
  const on = mine && state.on;

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    }
    setState(motionState());
    setBusy(false);
  }

  const erase = () =>
    Alert.alert('Delete all motion of your phones from the server?', 'There is no way back.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run(eraseMotion) },
    ]);

  const waits =
    state.waitingBytes > 0 ? ` ${megabytes(state.waitingBytes)} to send on the next Wi-Fi.` : '';
  const since = () => {
    const day = dayName(dayOf(new Date(state.since!)));
    const missing =
      state.missingSeconds > 0 ? `${duration(state.missingSeconds)} missing` : 'nothing missing';
    return `Recording since ${day === 'Today' ? '' : `${day}, `}${clock(state.since!)}, ${missing}.`;
  };
  return (
    <>
      <Toggle
        label="Motion"
        detail="How this phone moves and turns, all day. In your pocket it shows what your legs do. Uses some battery."
        value={on}
        disabled={busy}
        onChange={(next) => void run(() => setMotion(owner, next))}
      />
      {on && state.since !== null && <Quiet>{since() + waits}</Quiet>}
      {on && state.since === null && !busy && (
        <Notice>
          Android stopped the recording. Turn this off and on again. If it happens often, set the
          battery use of Bodystream to Unrestricted in Android's settings.
        </Notice>
      )}
      {on && state.keepsAwake && (
        <Quiet>
          {`This phone can’t sleep while it ${state.keepsAwake === 'always' ? 'records' : 'moves'}, because its sensors wouldn’t wake it.`}
        </Quiet>
      )}
      {!on && waits !== '' && <Quiet>{waits.trim()}</Quiet>}
      <Problem>{problem || state.problem || ''}</Problem>
      {state.device && mine && (
        <Button kind="plain" label="Delete motion" disabled={busy} onPress={erase} />
      )}
    </>
  );
}
