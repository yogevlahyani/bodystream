import { useState } from 'react';
import { auth, getServer, setServer } from './auth';
import { Button, Card, Field, Problem, Quiet, Screen, Title } from './ui';

export function SignIn() {
  const [isNew, setIsNew] = useState(false);
  const [address, setAddress] = useState(getServer);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setProblem('');
    const person = { email: email.trim(), password };
    try {
      setServer(address);
      setAddress(getServer());
      // On success the session changes, and App shows the home screen.
      const { error } = isNew
        ? await auth.signUp.email(
            { ...person, name: person.email },
            { headers: { 'x-signup-code': code.trim() } },
          )
        : await auth.signIn.email(person);
      if (error) setProblem(error.message || `The server answered ${error.status}`);
    } catch {
      setProblem("Can't reach that server");
    }
    setBusy(false);
  }

  return (
    <Screen>
      <Title>Bodystream</Title>
      <Quiet>The raw signals from your watch, on your own server.</Quiet>
      <Card>
        <Field
          label="Server address"
          value={address}
          onChangeText={setAddress}
          keyboardType="url"
          placeholder="https://"
        />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoComplete="email"
        />
        <Field
          label={isNew ? 'Password, at least 12 characters' : 'Password'}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete={isNew ? 'new-password' : 'current-password'}
        />
        {isNew && <Field label="Sign-up code" value={code} onChangeText={setCode} />}
        <Problem>{problem}</Problem>
        <Button
          label={isNew ? 'Create account' : 'Sign in'}
          onPress={submit}
          disabled={busy || !address.trim() || !email || !password}
        />
      </Card>
      <Button
        kind="plain"
        label={isNew ? 'I have an account' : 'Create an account'}
        onPress={() => {
          setIsNew(!isNew);
          setProblem('');
        }}
      />
    </Screen>
  );
}
