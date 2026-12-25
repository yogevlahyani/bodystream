import { useState } from 'react';
import { connectSparky, forgetSparky, type Measured, sparkyAddress } from './sparky';
import { Button, Card, Field, Heading, Problem, Quiet } from './ui';

/** Lets the 3D body follow the weight that someone keeps in SparkyFitness. */
export function SparkyCard({ owner }: { owner: string }) {
  const [connected, setConnected] = useState(() => sparkyAddress(owner));
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [key, setKey] = useState('');
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function connect() {
    setBusy(true);
    setProblem('');
    try {
      setSaid(words(await connectSparky(owner, address, key)));
      setConnected(sparkyAddress(owner));
      setOpen(false);
      setKey('');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  }

  async function disconnect() {
    await forgetSparky();
    setConnected(null);
    setSaid('');
  }

  return (
    <Card>
      <Heading>SparkyFitness</Heading>
      <Quiet>
        {connected
          ? `Each time you open the app, your body takes weight, height, body fat and the sets of the last 7 days from ${connected}.`
          : 'Your body can take weight, height and body fat from your own SparkyFitness, and light up the muscles you trained.'}
      </Quiet>
      {said !== '' && <Quiet>{said}</Quiet>}
      {connected ? (
        <Button kind="danger" label="Disconnect SparkyFitness" onPress={() => void disconnect()} />
      ) : open ? (
        <>
          <Field
            label="Its address"
            value={address}
            onChangeText={setAddress}
            keyboardType="url"
            placeholder="sparky.example.com"
          />
          <Field label="API key" value={key} onChangeText={setKey} secureTextEntry />
          <Quiet>
            In SparkyFitness, open Settings, Developer & Integrations, API Key Management, and make
            a key with Read-only access. It stays on this phone.
          </Quiet>
          <Problem>{problem}</Problem>
          <Button
            label={busy ? 'Connecting' : 'Connect'}
            disabled={busy || address.trim() === '' || key.trim() === ''}
            onPress={() => void connect()}
          />
          <Button kind="plain" label="Cancel" onPress={() => setOpen(false)} />
        </>
      ) : (
        <Button kind="plain" label="Connect SparkyFitness" onPress={() => setOpen(true)} />
      )}
    </Card>
  );
}

function words({ weight, height, bodyFat }: Measured) {
  const found = [
    weight && `weight ${weight} kg`,
    height && `height ${height} cm`,
    bodyFat && `body fat ${bodyFat}%`,
  ].filter(Boolean);
  return found.length > 0
    ? `Found ${found.join(', ')}.`
    : 'It has no weight, height or body fat yet.';
}
