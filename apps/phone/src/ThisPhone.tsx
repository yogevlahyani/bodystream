import { useEffect, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { phoneUse } from '../modules/phone-use';
import { deleteActivity, type Kind } from './api';
import { MotionSwitch } from './MotionSwitch';
import { addPlace, getTracking, removePlace, setPhoneUse, type Tracking } from './tracking';
import { Button, Card, Field, Heading, Inside, Notice, Problem, Quiet, Side, Toggle } from './ui';

/** What this phone adds. All of it is off until its owner turns it on. */
export function ThisPhone({ owner, onChange }: { owner: string; onChange: () => void }) {
  const [tracking, setTracking] = useState<Tracking>();
  const [allowed, setAllowed] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getTracking(owner).then((found) => {
      setTracking(found);
      setPlacesOpen(found.places.length > 0);
    });
    const look = () => setAllowed(phoneUse?.isAllowed() ?? false);
    look();
    // They come back from Android's settings.
    const subscription = AppState.addEventListener('change', look);
    return () => subscription.remove();
  }, [owner]);

  if (Platform.OS !== 'android' || !tracking) return null;

  async function run(work: () => Promise<Tracking | void>) {
    setBusy(true);
    setProblem('');
    try {
      const changed = await work();
      if (changed) setTracking(changed);
      onChange();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  }

  const erase = (kinds: Kind[], what: string) =>
    Alert.alert(`Delete ${what} from the server?`, 'There is no way back.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            for (const kind of kinds) await deleteActivity(kind);
          }),
      },
    ]);

  const { places } = tracking;
  return (
    <Card>
      <Heading>This phone</Heading>
      <Quiet>Adds what you did to what the watch measured, by the same clock.</Quiet>

      <Toggle
        label="Phone use"
        detail="Which app was in front and when the screen was on. Never what is in the app."
        value={tracking.phoneUse}
        disabled={busy}
        onChange={(on) => void run(() => setPhoneUse(owner, on))}
      />
      {tracking.phoneUse && !allowed && (
        <>
          <Notice>
            Android needs your permission for this. Turn on Bodystream on the next page. If it is
            grey, open the app's info, press the three dots and choose Allow restricted settings.
          </Notice>
          <Button label="Open Android's settings" onPress={() => phoneUse?.openSettings()} />
        </>
      )}

      <Toggle
        label="Places"
        detail="When you were at the places you add here. The server gets their names, never a location."
        value={placesOpen}
        disabled={busy}
        onChange={(on) => {
          setPlacesOpen(on);
          if (on) return;
          void run(async () => {
            let left: Tracking | undefined;
            for (const place of places) left = await removePlace(place.id);
            return left;
          });
        }}
      />
      {placesOpen && (
        <Inside>
          {places.map((place) => (
            <Side
              key={place.id}
              end={
                <Button
                  kind="danger"
                  label="Remove"
                  disabled={busy}
                  onPress={() => void run(() => removePlace(place.id))}
                />
              }
            >
              <Quiet>{place.name}</Quiet>
            </Side>
          ))}
          <Field
            label="Name of the place you are at now"
            value={name}
            onChangeText={setName}
            maxLength={60}
          />
          <Button
            label={busy ? 'Finding it' : 'Add this place'}
            disabled={busy || name.trim() === ''}
            onPress={() =>
              void run(async () => {
                const changed = await addPlace(owner, name.trim());
                setName('');
                return changed;
              })
            }
          />
        </Inside>
      )}
      <Problem>{problem}</Problem>
      <MotionSwitch owner={owner} />
      <Button
        kind="plain"
        label="Delete phone use and places"
        disabled={busy}
        onPress={() => erase(['app', 'screen', 'place'], 'phone use and places')}
      />
    </Card>
  );
}
