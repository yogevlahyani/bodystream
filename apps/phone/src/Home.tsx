import { useCallback, useEffect, useState } from 'react';
import { Alert, RefreshControl } from 'react-native';
import { type Day, type Device, getDays, getDevices, pairWatch, removeDevice } from './api';
import { auth, getServer } from './auth';
import { ago, dayLines, dayName, lacksBodySensors, megabytes } from './format';
import {
  Button,
  Card,
  Field,
  Group,
  Heading,
  Notice,
  Problem,
  Quiet,
  Row,
  Screen,
  Side,
  TitleBar,
} from './ui';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const active = (devices: Device[]) => devices.filter((device) => !device.revokedAt);

export function Home({ email }: { email: string }) {
  const [days, setDays] = useState<Day[]>();
  const [devices, setDevices] = useState<Device[]>();
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [newDays, newDevices] = await Promise.all([getDays(), getDevices()]);
      setDays(newDays);
      setDevices(active(newDevices));
      setProblem('');
    } catch (error) {
      setProblem(messageOf(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const confirmRemove = (device: Device) =>
    Alert.alert(`Remove ${device.name}?`, 'It can no longer send data. What it sent stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          removeDevice(device.id)
            .then(load)
            .catch((error: unknown) => setProblem(messageOf(error)));
        },
      },
    ]);

  const paired = devices !== undefined && devices.length > 0;
  const latest = days?.[0];
  // The watch asks every few seconds whether it was let in, and only then is it in the list.
  const waitForWatch = async () => {
    const known = devices?.map((device) => device.id) ?? [];
    for (let tries = 0; tries < 10; tries++) {
      if (active(await getDevices()).some((device) => !known.includes(device.id))) {
        await load();
        setAdding(false);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    throw new Error("The watch hasn't answered. Is Bodystream still open on it?");
  };

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <TitleBar
        {...(paired &&
          !adding && {
            action: { label: 'Pair another watch', sign: '+', onPress: () => setAdding(true) },
          })}
      >
        Bodystream
      </TitleBar>
      <Problem>{problem}</Problem>

      {(adding || devices?.length === 0) && (
        <Pair onPaired={waitForWatch} {...(adding && { onCancel: () => setAdding(false) })} />
      )}
      {devices?.map((device) => (
        <Card key={device.id}>
          <Side end={<Button kind="danger" label="Remove" onPress={() => confirmRemove(device)} />}>
            <Heading>{device.name}</Heading>
            <Quiet>{ago(device.lastSeenAt)}</Quiet>
          </Side>
        </Card>
      ))}

      {paired && days?.length === 0 && (
        <Quiet>No data yet. Press Record on the watch. It sends every half hour.</Quiet>
      )}
      {latest && lacksBodySensors(latest) && (
        <Notice>
          Only movement sensors came through. Heart, light, skin temperature, ECG and oxygen need
          Samsung's developer mode on the watch. Press Record there and see what it says.
        </Notice>
      )}
      {days?.map((day) => (
        <DayCard key={day.day} day={day} />
      ))}

      <Account email={email} />
    </Screen>
  );
}

function DayCard({ day }: { day: Day }) {
  const { allDay, measured, also } = dayLines(day);
  return (
    <Card>
      <Side end={<Quiet>{megabytes(day.bytes)}</Quiet>}>
        <Heading>{dayName(day.day)}</Heading>
      </Side>
      <Group>All day, how much was recorded</Group>
      {allDay.map((line) => (
        <Row key={line.label} {...line} />
      ))}
      <Group>Only when you measure it on the watch</Group>
      {measured.map((line) => (
        <Row key={line.label} {...line} />
      ))}
      {also.length > 0 && <Quiet>Also stored: {also.join(', ')}.</Quiet>}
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

function Pair({ onPaired, onCancel }: { onPaired: () => Promise<void>; onCancel?: () => void }) {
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

function Account({ email }: { email: string }) {
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');

  async function deleteAll() {
    try {
      const { error } = await auth.deleteUser({ password });
      if (error) setProblem(error.message || `The server answered ${error.status}`);
      else await auth.signOut();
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
      <Button kind="plain" label="Sign out" onPress={() => void auth.signOut()} />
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
