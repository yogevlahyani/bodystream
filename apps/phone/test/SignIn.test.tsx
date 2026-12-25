import { render, screen, userEvent } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { auth, getServer, setServer, toAddress } from '../src/auth';
import { SignIn } from '../src/SignIn';

jest.mock('expo-linking', () => ({ createURL: () => 'bodystream://' }));

const fetched = jest.spyOn(globalThis, 'fetch');

async function signIn(address: string) {
  const user = userEvent.setup();
  await render(<SignIn />);
  await user.clear(screen.getByLabelText('Server address'));
  await user.type(screen.getByLabelText('Server address'), address);
  await user.type(screen.getByLabelText('Email'), 'me@example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery');
  await user.press(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => fetched.mockReset());

test('reads an address the way people type it', () => {
  expect(toAddress(' my.example.com/ ')).toBe('https://my.example.com');
  expect(toAddress('http://10.0.2.2:3000')).toBe('http://10.0.2.2:3000');
  expect(toAddress(' ')).toBe('');
});

test('asks the server that was typed, and remembers it', async () => {
  fetched.mockImplementation(async () =>
    Response.json({ message: 'Wrong password' }, { status: 401 }),
  );
  await signIn('one.example.com');
  expect(await screen.findByText('Wrong password')).toBeTruthy();
  expect(String(fetched.mock.calls[0]![0])).toBe('https://one.example.com/api/auth/sign-in/email');
  expect(SecureStore.getItem('bodystream_server')).toBe('https://one.example.com');
});

test('says when the server is out of reach, and lets you try again', async () => {
  fetched.mockRejectedValue(new TypeError('Network request failed'));
  await signIn('two.example.com');
  expect(await screen.findByText("Can't reach that server")).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});

test('asks the server for a link when the password is forgotten', async () => {
  fetched.mockImplementation(async () => Response.json({ status: true }));
  const user = userEvent.setup();
  await render(<SignIn />);
  await user.clear(screen.getByLabelText('Server address'));
  const forgot = screen.getByRole('button', { name: 'Forgot password?' });
  await user.press(forgot);
  expect(await screen.findByText('Type the server address and your email first')).toBeTruthy();
  expect(fetched).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText('Server address'), 'three.example.com');
  await user.type(screen.getByLabelText('Email'), ' me@example.com ');
  await user.press(forgot);
  expect(await screen.findByText(/a link to set a new password is on its way/)).toBeTruthy();
  const [url, init] = fetched.mock.calls[0]!;
  expect(String(url)).toBe('https://three.example.com/api/auth/request-password-reset');
  expect(JSON.parse(String(init?.body))).toEqual({ email: 'me@example.com' });
});

test('says when a server sends no mail', async () => {
  const message = "This server isn't set up to send email.";
  fetched.mockImplementation(async () => Response.json({ message }, { status: 400 }));
  const user = userEvent.setup();
  await render(<SignIn />);
  await user.type(screen.getByLabelText('Email'), 'me@example.com');
  await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByText(/on its way/)).toBeNull();
});

test('a new server never gets the login of the old one', async () => {
  setServer('one.example.com');
  SecureStore.setItem('bodystream_cookie', '{"better-auth.session_token":{"value":"secret"}}');
  setServer('https://one.example.com/');
  expect(await auth.getCookie()).toContain('secret');
  setServer('two.example.com');
  expect(getServer()).toBe('https://two.example.com');
  expect(await auth.getCookie()).not.toContain('secret');
});
