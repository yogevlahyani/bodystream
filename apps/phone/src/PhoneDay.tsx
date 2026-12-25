import { useState } from 'react';
import type { Activity } from './api';
import { clock, duration } from './format';
import { perApp } from './spans';
import { Card, Heading, Inside, Quiet, Row, Small } from './ui';

const MOST_APPS = 12;

const seconds = ({ startsAt, endsAt }: Activity) =>
  ((endsAt ? Date.parse(endsAt) : Date.now()) - Date.parse(startsAt)) / 1_000;

/** Phone use and places of one day. */
export function PhoneDay({ activity }: { activity: Activity[] }) {
  const [open, setOpen] = useState(false);
  const of = (kind: Activity['kind']) => activity.filter((item) => item.kind === kind);
  const total = (items: Activity[]) =>
    duration(items.reduce((sum, item) => sum + seconds(item), 0));
  const [places, screen, apps] = [of('place'), of('screen'), of('app')];
  if (apps.length + screen.length + places.length === 0) return null;

  return (
    <Card>
      <Heading>From this phone</Heading>
      {(apps.length > 0 || screen.length > 0) && (
        <Row
          label="Phone use"
          value={total(screen.length > 0 ? screen : apps)}
          open={open}
          onPress={() => setOpen(!open)}
        />
      )}
      {open && (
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
    </Card>
  );
}
