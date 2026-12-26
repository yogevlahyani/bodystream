import { useState } from 'react';
import { Alert } from 'react-native';
import { type Device, pairWatch, removeDevice } from './api';
import { auth, getServer } from './auth';
import { ago, megabytes, messageOf } from './format';
import { finishMotion, forgetMotion } from './motion';
import { forgetSparky } from './sparky';
import { SparkyCard } from './SparkyCard';
import { ThisPhone } from './ThisPhone';
import { endVisit, forgetTracking } from './tracking';
import { Button, Card, Field, Heading, Problem, Quiet } from './ui';

/** The watches, what else feeds the app, and the account. */
export function Settings({
  email,
  devices,
  onPaired,
  onChange,
  onNight,
}: {
  email: string;
  devices: Device[];
  /** Waits until the new watch is in the list. */
  onPaired: () => Promise<void>;
  onChange: () => Promise<void>;
  /** Opens the page for the night. */
  onNight: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const paired = async () => {
    await onPaired();
    setAdding(false);
  };
  return (
    <>
      {devices.map((device) => (
        <WatchSettings key={device.id} device={device} onChange={onChange} />
      ))}
      {adding ? (
        <Pair onPaired={paired} onCancel={() => setAdding(false)} />
      ) : (
        devices.length > 0 && (
          <Button kind="plain" label="Pair another watch" onPress={() => setAdding(true)} />
        )
      )}
      {devices.length > 0 && (
        <Card>
          <Heading>Night</Heading>
          <Quiet>
            Test whether a soft 40 Hz sound or a vibration changes your dreams. It starts when
            you're probably dreaming.
          </Quiet>
          <Button label="Open" onPress={onNight} />
        </Card>
      )}
      {devices.length > 0 && <SparkyCard owner={email} />}
      <ThisPhone owner={email} onChange={() => void onChange()} />
      <Account email={email} />
    </>
  );
}

function WatchSettings({ device, onChange }: { device: Device; onChange: () => Promise<void> }) {
  const [problem, setProblem] = useState('');
  const remove = () =>
    Alert.alert(`Remove ${device.name}?`, 'It can no longer send data. What it sent stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          removeDevice(device.id)
            .then(onChange)
            .catch((error: unknown) => setProblem(messageOf(error)));
        },
      },
    ]);
  return (
    <Card>
      <Heading>{device.name}</Heading>
      <Quiet>{ago(device.lastSeenAt)}</Quiet>
      <Problem>{problem}</Problem>
      <Button kind="danger" label="Remove this watch" onPress={remove} />
    </Card>
  );
}

/** Shows a code the way the watch does, with a dash in the middle. */
function asCode(typed: string) {
  const plain = typed
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return plain.length > 4 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : plain;
}

export function Pair({
  onPaired,
  onCancel,
}: {
  onPaired: () => Promise<void>;
  onCancel?: () => void;
}) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function pair() {
    setBusy(true);
    setProblem('');
    try {
      await pairWatch(code);
      await onPaired();
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <Card>
      <Heading>Pair a watch</Heading>
      <Quiet>Open Bodystream on the watch and press Pair with phone. Type the code it shows.</Quiet>
      <Field
        label="Code"
        big
        value={code}
        onChangeText={(typed) => setCode(asCode(typed))}
        autoCapitalize="characters"
        placeholder="ABCD-EFGH"
      />
      <Quiet>
        Only use a code from a watch in your hand. That watch can then add data to your account.
      </Quiet>
      <Problem>{problem}</Problem>
      <Button label={busy ? 'Pairing' : 'Pair'} onPress={pair} disabled={busy || code.length < 9} />
      {onCancel && <Button kind="plain" label="Cancel" onPress={onCancel} />}
    </Card>
  );
}

async function signOut() {
  await endVisit().catch(() => undefined);
  await forgetTracking().catch(() => undefined);
  await forgetMotion().catch(() => undefined);
  await forgetSparky().catch(() => undefined);
  await auth.signOut();
}

/** Only asks if this phone recorded motion that can't go now. */
async function leave() {
  const left = await finishMotion().catch(() => 0);
  if (left === 0) return signOut();
  Alert.alert(
    `Sign out and lose ${megabytes(left)}?`,
    'Motion is off now, but this phone still has some that it hasn’t sent. If you stay, it goes on the next Wi-Fi.',
    [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ],
  );
}

function Account({ email }: { email: string }) {
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [leaving, setLeaving] = useState(false);

  async function deleteAll() {
    try {
      const { error } = await auth.deleteUser({ password });
      if (error) setProblem(error.message || `The server answered ${error.status}`);
      else await signOut();
    } catch {
      setProblem("Can't reach the server");
    }
  }

  return (
    <Card>
      <Heading>Account</Heading>
      <Quiet>
        {email} on {getServer()}
      </Quiet>
      <Button
        kind="plain"
        label={leaving ? 'Signing out' : 'Sign out'}
        disabled={leaving}
        onPress={() => {
          setLeaving(true);
          void leave().finally(() => setLeaving(false));
        }}
      />
      {deleting ? (
        <>
          <Quiet>
            This deletes your account and everything your watch ever sent. There is no way back.
          </Quiet>
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
          <Problem>{problem}</Problem>
          <Button
            kind="danger"
            label="Delete everything"
            onPress={deleteAll}
            disabled={password === ''}
          />
          <Button kind="plain" label="Keep my account" onPress={() => setDeleting(false)} />
        </>
      ) : (
        <Button kind="danger" label="Delete account and data" onPress={() => setDeleting(true)} />
      )}
    </Card>
  );
}
