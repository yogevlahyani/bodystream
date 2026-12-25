import { useState } from 'react';
import { deleteLabel, type Label, saveLabel } from './api';
import { clock, dayOf, labelTime, parseClock } from './format';
import { Button, Choices, Field, Group, Inside, Problem, Quiet, Row, Side } from './ui';

/** Good enough for a name that only has to differ from the account's other labels. */
const newId = () =>
  'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );

/** The labels of one day, with a form to add or fix one. */
export function Labels({
  day,
  labels,
  onChange,
}: {
  day: string;
  labels: Label[];
  onChange: () => Promise<void>;
}) {
  const [open, setOpen] = useState<string>();
  const names = [...new Set(labels.flatMap(({ name }) => name ?? []))].slice(0, 8);
  const close = async () => {
    await onChange();
    setOpen(undefined);
  };
  const form = (label?: Label) => (
    <Inside>
      <LabelForm
        day={day}
        names={names}
        onDone={close}
        onCancel={() => setOpen(undefined)}
        {...(label && { label })}
      />
    </Inside>
  );

  return (
    <>
      <Side
        end={
          open === 'new' ? null : (
            <Button kind="plain" label="Add a label" onPress={() => setOpen('new')} />
          )
        }
      >
        <Group>Labels</Group>
      </Side>
      {open === 'new' && form()}
      {labels
        .filter(({ startsAt }) => dayOf(new Date(startsAt)) === day)
        .map((label) => (
          <LabelRow
            key={label.id}
            label={label}
            open={open === label.id}
            onPress={() => setOpen(open === label.id ? undefined : label.id)}
          >
            {form(label)}
          </LabelRow>
        ))}
    </>
  );
}

const LabelRow = ({
  label,
  open,
  onPress,
  children,
}: {
  label: Label;
  open: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) => (
  <>
    <Row
      label={label.name ?? 'No name yet'}
      value={labelTime(label)}
      open={open}
      onPress={onPress}
    />
    {open && children}
  </>
);

function LabelForm({
  day,
  label,
  names,
  onDone,
  onCancel,
}: {
  day: string;
  label?: Label;
  names: string[];
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(label?.name ?? '');
  const [start, setStart] = useState(label ? clock(label.startsAt, true) : '');
  const [end, setEnd] = useState(label?.endsAt ? clock(label.endsAt, true) : '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  /** Keeps the exact moment as long as nobody changes the time. */
  const moment = (typed: string, old?: string | null) =>
    old && typed === clock(old, true) ? new Date(old) : parseClock(day, typed);

  async function send(work: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    try {
      await work();
      await onDone();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  function save() {
    const startsAt = moment(start, label?.startsAt);
    const endsAt = end.trim() === '' ? null : moment(end, label?.endsAt);
    if (!startsAt || (end.trim() !== '' && !endsAt)) {
      return setProblem('Write times like 07:30 or 07:30:15');
    }
    // Past midnight.
    if (endsAt && endsAt <= startsAt) endsAt.setDate(endsAt.getDate() + 1);
    void send(() =>
      saveLabel({
        id: label?.id ?? newId(),
        name: name.trim(),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt?.toISOString() ?? null,
      }),
    );
  }

  return (
    <>
      <Field label="What was it?" value={name} onChangeText={setName} maxLength={60} />
      {name === '' && names.length > 0 && <Choices options={names} onChoose={setName} />}
      <Field label="Start" value={start} onChangeText={setStart} placeholder="07:30" />
      <Field label="End" value={end} onChangeText={setEnd} placeholder="07:45" />
      {label && !label.endsAt && <Quiet>Without an end, a label is left out of training.</Quiet>}
      <Problem>{problem}</Problem>
      <Button label="Save" onPress={save} disabled={busy || name.trim() === '' || start === ''} />
      {label && (
        <Button
          kind="danger"
          label="Delete label"
          disabled={busy}
          onPress={() => void send(() => deleteLabel(label.id))}
        />
      )}
      <Button kind="plain" label="Cancel" onPress={onCancel} />
    </>
  );
}
