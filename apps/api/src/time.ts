export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Writes times the way a clock in that zone shows them, e.g. 2026-03-01T07:30:00+01:00. */
export function clock(timeZone: string) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'medium',
  });
  const zone = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' });
  return (time: Date | number) => {
    const offset = zone
      .formatToParts(time)
      .find((p) => p.type === 'timeZoneName')!
      .value.slice(3);
    return `${parts.format(time).replace(' ', 'T')}${offset || '+00:00'}`;
  };
}
