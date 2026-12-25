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
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Asks the server that is typed above, and says whether that worked. */
  async function ask(
    question: () => Promise<{ error: { message?: string; status: number } | null }>,
  ) {
    setBusy(true);
    setProblem('');
    setSent(false);
    let worked = false;
    try {
      setServer(address);
      setAddress(getServer());
      const { error } = await question();
      if (error) setProblem(error.message || `The server answered ${error.status}`);
      worked = !error;
    } catch {
      setProblem("Can't reach that server");
    }
    setBusy(false);
    return worked;
  }

  // On success the session changes, and App shows the home screen.
  const submit = () =>
    ask(() => {
      const person = { email: email.trim(), password };
      return isNew
        ? auth.signUp.email(
            { ...person, name: person.email },
            { headers: { 'x-signup-code': code.trim() } },
          )
        : auth.signIn.email(person);
    });

  async function forgot() {
    if (!address.trim() || !email.trim()) {
      setProblem('Type the server address and your email first');
      return;
    }
    setSent(await ask(() => auth.requestPasswordReset({ email: email.trim() })));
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
        {!isNew && (
          <Button kind="plain" label="Forgot password?" onPress={forgot} disabled={busy} />
        )}
        {sent && (
          <Quiet>
            If this email has an account, a link to set a new password is on its way. It works once,
            for an hour.
          </Quiet>
        )}
      </Card>
      <Button
        kind="plain"
        label={isNew ? 'I have an account' : 'Create an account'}
        onPress={() => {
          setIsNew(!isNew);
          setProblem('');
          setSent(false);
        }}
      />
    </Screen>
  );
}
