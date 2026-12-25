import { useCallback, useEffect, useState } from 'react';
import { type Activity, deleteActivity, getActivity, sendActivity } from './api';
import { clock, dayOf, duration } from './format';
import { perApp } from './spans';
import { Button, Field, Group, Inside, Problem, Quiet, Row, Small } from './ui';

const MOST_APPS = 12;

const seconds = ({ startsAt, endsAt }: Activity) =>
  ((endsAt ? Date.parse(endsAt) : Date.now()) - Date.parse(startsAt)) / 1_000;

/** Notes, phone use and places of one day. */
export function PhoneDay({ day, version }: { day: string; version: number }) {
  const [activity, setActivity] = useState<Activity[]>([]);
  const [open, setOpen] = useState<string>();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const isToday = day === dayOf(new Date());

  const load = useCallback(async () => {
    const [year, month, date] = day.split('-').map(Number);
    const from = new Date(year!, month! - 1, date);
    const to = new Date(year!, month! - 1, date! + 1);
    // Without a network the day just shows what it had.
    setActivity(await getActivity(from, to).catch((): Activity[] => []));
  }, [day]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const run = async (work: () => Promise<void>) => {
    setProblem('');
    try {
      await work();
      await load();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  const save = () =>
    run(async () => {
      const now = new Date().toISOString();
      await sendActivity([{ kind: 'note', name: note.trim(), startsAt: now, endsAt: now }]);
      setNote('');
    });

  const of = (kind: Activity['kind']) => activity.filter((item) => item.kind === kind);
  const toggle = (what: string) => setOpen(open === what ? undefined : what);
  const total = (items: Activity[]) =>
    duration(items.reduce((sum, item) => sum + seconds(item), 0));
  const [notes, places, screen, apps] = [of('note'), of('place'), of('screen'), of('app')];

  return (
    <>
      {(isToday || notes.length > 0) && <Group>Notes</Group>}
      {notes.map(({ name, startsAt }) => (
        <Inside key={startsAt}>
          <Row
            label={name}
            value={clock(startsAt)}
            open={open === startsAt}
            onPress={() => toggle(startsAt)}
          />
          {open === startsAt && (
            <Button
              kind="danger"
              label="Delete note"
              onPress={() => void run(() => deleteActivity('note', startsAt))}
            />
          )}
        </Inside>
      ))}
      {isToday && (
        <Field
          label="Write what just happened"
          value={note}
          onChangeText={setNote}
          maxLength={1_000}
          multiline
        />
      )}
      {note.trim() !== '' && <Button label="Save note" onPress={() => void save()} />}
      <Problem>{problem}</Problem>

      {apps.length + screen.length + places.length > 0 && <Group>From this phone</Group>}
      {(apps.length > 0 || screen.length > 0) && (
        <Row
          label="Phone use"
          value={total(screen.length > 0 ? screen : apps)}
          open={open === 'use'}
          onPress={() => toggle('use')}
        />
      )}
      {open === 'use' && (
        <Inside>
          {perApp(apps)
            .slice(0, MOST_APPS)
            .map((app) => (
              <Small key={app.name} start={app.name} end={duration(app.seconds)} />
            ))}
          <Quiet>{`The screen went on ${screen.length} times.`}</Quiet>
        </Inside>
      )}
      {places.map((place) => (
        <Row
          key={place.startsAt}
          label={place.name}
          value={`${clock(place.startsAt)} – ${place.endsAt ? clock(place.endsAt) : 'now'}`}
          open={false}
        />
      ))}
    </>
  );
}
