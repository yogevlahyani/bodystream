import { useState } from 'react';
import { duration, messageOf } from './format';
import { lengthOf, type Range } from './range';
import { deleteMark, type Mark, saveMark } from './saved';
import { Button, Buttons, Choices, Field, Heading, Panel, Problem, Quiet, Side } from './ui';

/** What to do with a marked time: look closer, or say what it was. */
export function MarkPanel({
  range,
  mark,
  marks,
  names,
  timeOf,
  onCloser,
  onAdd,
  onDone,
  onClose,
}: {
  range: Range;
  /** The label or note that is being written, or undefined if there is none yet. */
  mark: Mark | undefined;
  marks: Mark[];
  /** Names of labels to choose from. */
  names: string[];
  timeOf: (range: Range) => string;
  /** Null when it can't get closer. */
  onCloser: (() => void) | null;
  onAdd: (kind: Mark['kind']) => void;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(mark?.name ?? '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = !mark?.label && !mark?.note;
  const isMoved = isNew || range.from !== mark.from || range.to !== mark.to;

  async function send(work: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    try {
      await work();
      await onDone();
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  }
  const save = () => void send(() => saveMark(mark!, name.trim(), isMoved ? range : null, marks));

  return (
    <Panel>
      <Side end={<Button kind="plain" label="Close" onPress={onClose} />}>
        <Heading>{timeOf(range)}</Heading>
        <Quiet>
          {lengthOf(range) > 0
            ? `${duration(lengthOf(range) / 1_000)}. Drag an end on a chart to move it.`
            : 'Drag on a chart to give it a length.'}
        </Quiet>
      </Side>
      {!mark && (
        <Buttons>
          <Button label="Add a label" onPress={() => onAdd('label')} />
          <Button label="Add a note" onPress={() => onAdd('note')} />
        </Buttons>
      )}
      {mark && (
        <>
          <Field
            label={mark.kind === 'label' ? 'What was it?' : 'Your note'}
            value={name}
            onChangeText={setName}
            maxLength={mark.kind === 'label' ? 60 : 1_000}
            multiline={mark.kind === 'note'}
          />
          {mark.kind === 'label' && name === '' && names.length > 0 && (
            <Choices options={names} onChoose={setName} />
          )}
          {mark.label && !mark.label.endsAt && !isMoved && (
            <Quiet>Without an end, a label is left out of training.</Quiet>
          )}
          <Problem>{problem}</Problem>
          <Buttons>
            <Button label="Save" onPress={save} disabled={busy || name.trim() === ''} />
            {!isNew && (
              <Button
                kind="danger"
                label="Delete"
                disabled={busy}
                onPress={() => void send(() => deleteMark(mark))}
              />
            )}
          </Buttons>
        </>
      )}
      {onCloser && <Button kind="plain" label="Look closer" onPress={onCloser} />}
    </Panel>
  );
}
