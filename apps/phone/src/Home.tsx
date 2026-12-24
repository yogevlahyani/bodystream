import { useCallback, useEffect, useState } from 'react';
import { Alert, RefreshControl } from 'react-native';
import { type Day, type Device, getDays, getDevices, pairWatch, removeDevice } from './api';
import { auth, getServer } from './auth';
import { ago, dayLines, dayName, megabytes } from './format';
import { Button, Card, Field, Heading, Problem, Quiet, Row, Screen, Title } from './ui';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function Home({ email }: { email: string }) {
  const [days, setDays] = useState<Day[]>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [newDays, newDevices] = await Promise.all([getDays(), getDevices()]);
      setDays(newDays);
      setDevices(newDevices.filter((d) => !d.revokedAt));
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

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Title>Bodystream</Title>
      <Problem>{problem}</Problem>

      {devices.map((device) => (
        <Card key={device.id}>
          <Heading>{device.name}</Heading>
          <Quiet>{ago(device.lastSeenAt)}</Quiet>
          <Button kind="danger" label="Remove" onPress={() => confirmRemove(device)} />
        </Card>
      ))}
      <Pair onPaired={load} />

      {days?.length === 0 && <Quiet>No data yet. Pair the watch, then press Record on it.</Quiet>}
      {days?.map((day) => (
        <Card key={day.day}>
          <Heading>{dayName(day.day)}</Heading>
          {dayLines(day).map(({ label, value }) => (
            <Row key={label} label={label} value={value} />
          ))}
          <Quiet>{megabytes(day.bytes)} stored</Quiet>
        </Card>
      ))}

      <Account email={email} />
    </Screen>
  );
}

function Pair({ onPaired }: { onPaired: () => Promise<void> }) {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function pair() {
    setBusy(true);
    setProblem('');
    setMessage('');
    try {
      await pairWatch(code.trim());
      setCode('');
      setMessage('Done. The watch shows Paired in a few seconds.');
      await onPaired();
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  }

  return (
    <Card>
      <Heading>Pair a watch</Heading>
      <Quiet>
        Open Bodystream on the watch, press Pair with phone, and type the code it shows. Only type a
        code from a watch that you are holding: whoever has that watch can add data to your account.
      </Quiet>
      <Field label="Code" value={code} onChangeText={setCode} autoCapitalize="characters" />
      <Problem>{problem}</Problem>
      {message !== '' && <Quiet>{message}</Quiet>}
      <Button label="Pair" onPress={pair} disabled={busy || code.trim().length < 8} />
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
