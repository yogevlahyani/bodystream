import {
  type Activity,
  deleteActivity,
  deleteLabel,
  type Label,
  saveLabel,
  sendActivity,
} from './api';
import { isRunning } from './format';
import type { Range } from './range';

/** A label or a note, and the time it is about. */
export interface Mark extends Range {
  kind: 'label' | 'note';
  /** Null for a label from the watch that nobody has named yet. */
  name: string | null;
  /** What the server has, or undefined for a new one. */
  label?: Label;
  note?: Activity;
}

/** Good enough for a name that only has to differ from the account's other labels. */
const newId = () =>
  'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );

const ends = (item: Label, now: number) =>
  item.endsAt ? Date.parse(item.endsAt) : isRunning(item, now) ? now : Date.parse(item.startsAt);

/** Labels and notes as marks, the first one first. */
export function marksOf(labels: Label[], notes: Activity[], now = Date.now()): Mark[] {
  return [
    ...labels.map((label) => ({
      kind: 'label' as const,
      name: label.name,
      from: Date.parse(label.startsAt),
      to: ends(label, now),
      label,
    })),
    ...notes.map((note) => ({
      kind: 'note' as const,
      name: note.name,
      from: Date.parse(note.startsAt),
      to: Date.parse(note.endsAt ?? note.startsAt),
      note,
    })),
  ].sort((a, b) => a.from - b.from);
}

const text = (at: number) => new Date(at).toISOString();

/** Saves a mark at a time, or with null leaves the time that it has. */
export async function saveMark(mark: Mark, name: string, range: Range | null, others: Mark[]) {
  const { label, note } = mark;
  if (mark.kind === 'label') {
    // A label that still runs, or never got an end, stays so until someone moves it.
    const times = range
      ? { startsAt: text(range.from), endsAt: text(range.to) }
      : { startsAt: label!.startsAt, endsAt: label!.endsAt };
    return saveLabel({ id: label?.id ?? newId(), name, ...times });
  }
  const { to } = range ?? mark;
  let { from } = range ?? mark;
  // The server tells notes apart by their start.
  while (others.some((o) => o.note && o.note !== note && o.from === from)) from++;
  await sendActivity([
    { kind: 'note', name, startsAt: text(from), endsAt: text(Math.max(from, to)) },
  ]);
  if (note && Date.parse(note.startsAt) !== from) await deleteActivity('note', note.startsAt);
}

export const deleteMark = ({ label, note }: Mark) =>
  label ? deleteLabel(label.id) : deleteActivity('note', note!.startsAt);
