import { Children } from 'react';
import type { ComponentProps, PropsWithChildren, ReactElement, ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const color = {
  background: '#F3F6F6',
  card: '#FFFFFF',
  text: '#12292E',
  quiet: '#56696D',
  accent: '#0F6B6B',
  danger: '#B3261E',
  line: '#D5DEDF',
  /** Behind a chart, where a label or a note is. */
  label: '#FBE3B4',
  note: '#E2DAF6',
};

export const Screen = (props: PageProps) => (
  <SafeAreaView style={styles.screen}>
    <Page {...props} />
  </SafeAreaView>
);

type PageProps = PropsWithChildren<
  Pick<ComponentProps<typeof ScrollView>, 'refreshControl' | 'onScroll'> & {
    /** Stays at the bottom, above the keyboard. */
    footer?: ReactNode;
  }
>;

/** What scrolls, above the keyboard. */
export const Page = ({ children, footer, ...props }: PageProps) => (
  <KeyboardAvoidingView style={styles.fill} behavior="padding">
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={100}
      {...props}
    >
      {children}
    </ScrollView>
    {footer}
  </KeyboardAvoidingView>
);

/** What can be done with something on the page above it. */
export const Panel = ({ children }: PropsWithChildren) => (
  <View style={styles.panel}>{children}</View>
);

/** Buttons side by side. */
export const Buttons = ({ children }: PropsWithChildren) => (
  <View style={styles.buttons}>
    {Children.map(children, (child) => (
      <View style={styles.fill}>{child}</View>
    ))}
  </View>
);

/** The pages of the app, with their names at the bottom. A hidden page keeps what it shows. */
export function Tabs<Name extends string>({
  names,
  shown,
  onShow,
  bar,
  dark,
  children,
}: PropsWithChildren<{
  names: readonly Name[];
  shown: Name;
  onShow: (name: Name) => void;
  /** False while a page has the whole screen. */
  bar: boolean;
  /** Black around the page. */
  dark: boolean;
}>) {
  return (
    <SafeAreaView style={[styles.screen, dark && styles.dark]}>
      <View style={styles.fill}>{children}</View>
      {bar && (
        <View style={styles.tabs} accessibilityRole="tablist">
          {names.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: name === shown }}
              onPress={() => onShow(name)}
              style={({ pressed }) => [styles.tab, pressed && styles.faded]}
            >
              {/* Android forgets the round corners of a view that it only makes once it has a color. */}
              <View
                collapsable={false}
                style={[styles.tabPill, name === shown && styles.tabPillShown]}
              >
                <Text
                  style={[styles.tabText, name === shown && styles.tabTextShown]}
                  numberOfLines={1}
                >
                  {name}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </SafeAreaView>
  );
}

export const Hideable = ({ hidden, children }: PropsWithChildren<{ hidden: boolean }>) => (
  <View style={hidden ? styles.hidden : styles.fill}>{children}</View>
);

/** Cards side by side, two in a row. */
export const Tiles = ({ children }: PropsWithChildren) => (
  <View style={styles.tiles}>{children}</View>
);

/** One value. The dot says that it's from this moment. */
export const Tile = ({
  label,
  value,
  detail,
  live,
  wide,
  children,
}: PropsWithChildren<{
  label: string;
  value: string | null;
  detail: string;
  live: boolean;
  wide?: boolean;
}>) => (
  <View
    style={[styles.card, styles.tile, wide && styles.tileWide]}
    accessible
    accessibilityLabel={`${label}: ${value ?? 'nothing'}`}
    accessibilityHint={detail}
  >
    <View style={styles.live}>
      <Text style={[styles.quiet, styles.rowLabel]}>{label}</Text>
      {live && <View style={styles.liveDot} />}
    </View>
    <Text
      style={[styles.tileValue, value === null && styles.missing]}
      numberOfLines={1}
      adjustsFontSizeToFit
    >
      {value ?? '–'}
    </Text>
    {children}
    <Text style={styles.tileDetail}>{detail}</Text>
  </View>
);

/** A few answers of which one is chosen. */
export const Switcher = <Name extends string>({
  names,
  shown,
  onShow,
}: {
  names: readonly Name[];
  shown: Name;
  onShow: (name: Name) => void;
}) => (
  <View style={styles.switcher} accessibilityRole="radiogroup">
    {names.map((name) => (
      <Pressable
        key={name}
        accessibilityRole="radio"
        accessibilityState={{ checked: name === shown }}
        onPress={() => onShow(name)}
        style={[styles.switch, name === shown && styles.switchShown]}
      >
        <Text style={[styles.switchText, name === shown && styles.tabTextShown]}>{name}</Text>
      </Pressable>
    ))}
  </View>
);

interface Step {
  label: string;
  /** Undefined at the end. */
  onPress: (() => void) | undefined;
}

/** Steps through time, with where it is in the middle. */
export const Stepper = ({
  children,
  back,
  forward,
}: {
  children: string;
  back: Step;
  forward: Step;
}) => {
  const arrow = (sign: string, { label, onPress }: Step) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.step, (pressed || !onPress) && styles.faded]}
    >
      <Text style={styles.stepText}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={styles.titleBar}>
      {arrow('‹', back)}
      <Heading>{children}</Heading>
      {arrow('›', forward)}
    </View>
  );
};

/** A screen that fills itself, for something that scrolls or turns on its own. */
export const FullScreen = ({ children }: PropsWithChildren) => (
  <SafeAreaView style={styles.screen}>{children}</SafeAreaView>
);

export const Card = ({ children }: PropsWithChildren) => (
  <View style={styles.card}>{children}</View>
);

export const Title = ({ children }: PropsWithChildren) => (
  <Text style={styles.title} accessibilityRole="header">
    {children}
  </Text>
);

/** The title of a screen, with a round button at its end if there is something to add. */
export const TitleBar = ({
  children,
  action,
}: PropsWithChildren<{ action?: { label: string; sign: string; onPress: () => void } }>) => (
  <View style={styles.titleBar}>
    <Title>{children}</Title>
    {action && (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        onPress={action.onPress}
        hitSlop={6}
        style={({ pressed }) => [styles.round, pressed && styles.faded]}
      >
        <Text style={styles.roundText}>{action.sign}</Text>
      </Pressable>
    )}
  </View>
);

export const Notice = ({ children }: PropsWithChildren) => (
  <View style={styles.notice}>
    <Text style={styles.noticeText}>{children}</Text>
  </View>
);

/** Names a group of rows. */
export const Group = ({ children }: PropsWithChildren) => (
  <Text style={styles.group} accessibilityRole="header">
    {children}
  </Text>
);

export const Heading = ({ children }: PropsWithChildren) => (
  <Text style={styles.heading} accessibilityRole="header">
    {children}
  </Text>
);

export const Quiet = ({ children }: PropsWithChildren) => (
  <Text style={styles.quiet}>{children}</Text>
);

export const Problem = ({ children }: PropsWithChildren) =>
  children ? (
    <Text style={styles.problem} accessibilityRole="alert">
      {children}
    </Text>
  ) : null;

/** `open` keeps room for the arrow, also in rows that can't open. Without a value the row stays, so that a missing sensor doesn't go unnoticed. */
export function Row({
  label,
  value,
  onPress,
  open,
  dot,
}: {
  label: string;
  value: string | null;
  onPress?: () => void;
  open?: boolean;
  /** The color of a dot before the label. */
  dot?: string;
}) {
  const words = [styles.body, value === null && styles.missing];
  return (
    <Pressable
      accessible
      accessibilityLabel={`${label}: ${value ?? 'nothing'}`}
      {...(onPress && { accessibilityRole: 'button', accessibilityState: { expanded: !!open } })}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.faded]}
    >
      {dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
      <Text style={[words, styles.rowLabel]}>{label}</Text>
      <Text style={[words, value !== null && styles.value]}>{value ?? 'Nothing'}</Text>
      {open !== undefined && (
        <Text style={[styles.arrow, open && styles.arrowOpen]}>{onPress && '›'}</Text>
      )}
    </Pressable>
  );
}

/** Rows that belong to the row above them. */
export const Inside = ({ children }: PropsWithChildren) => (
  <View style={styles.inside}>{children}</View>
);

export const Small = ({ start, end }: { start: string; end: string }) => (
  <View style={styles.row}>
    <Text style={[styles.quiet, styles.rowLabel]}>{start}</Text>
    <Text style={styles.quiet}>{end}</Text>
  </View>
);

/** A setting that is on or off. The whole row is the button. */
export const Toggle = ({
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  label: string;
  detail: string;
  value: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) => (
  <Pressable
    accessibilityRole="switch"
    accessibilityLabel={label}
    accessibilityHint={detail}
    accessibilityState={{ checked: value, disabled: !!disabled }}
    disabled={!!disabled}
    onPress={() => onChange(!value)}
    style={styles.side}
  >
    <View style={styles.sideStart}>
      <Text style={styles.body}>{label}</Text>
      <Text style={styles.quiet}>{detail}</Text>
    </View>
    <View pointerEvents="none">
      <Switch
        value={value}
        trackColor={{ true: '#8CC3C0', false: color.line }}
        thumbColor={value ? color.accent : '#FFFFFF'}
      />
    </View>
  </Pressable>
);

/** Ready answers for a field. */
export const Choices = ({
  options,
  onChoose,
}: {
  options: string[];
  onChoose: (option: string) => void;
}) => (
  <View style={styles.choices}>
    {options.map((option) => (
      <Pressable
        key={option}
        accessibilityRole="button"
        onPress={() => onChoose(option)}
        style={({ pressed }) => [styles.choice, pressed && styles.faded]}
      >
        <Text style={styles.choiceText}>{option}</Text>
      </Pressable>
    ))}
  </View>
);

export const LiveMark = () => (
  <View style={styles.live}>
    <View style={styles.liveDot} />
    <Text style={styles.liveText}>Live</Text>
  </View>
);

/** Two things on one line, the first one as wide as it can be. */
export const Side = ({ children, end }: PropsWithChildren<{ end: ReactElement | null }>) => (
  <View style={styles.side}>
    <View style={styles.sideStart}>{children}</View>
    {end}
  </View>
);

export function Field({
  label,
  big = false,
  ...props
}: { label: string; big?: boolean } & ComponentProps<typeof TextInput>) {
  return (
    <View style={styles.field}>
      <Text style={styles.quiet}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, big && styles.inputBig]}
        {...props}
      />
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'main',
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  kind?: 'main' | 'plain' | 'danger';
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        kind === 'main' && styles.buttonMain,
        (pressed || disabled) && styles.faded,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          kind === 'main' && styles.buttonTextMain,
          kind === 'danger' && styles.buttonTextDanger,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dark: { backgroundColor: '#000000' },
  screen: { flex: 1, backgroundColor: color.background },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  panel: {
    backgroundColor: color.card,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 10,
    boxShadow: '0 -2px 12px rgba(18, 41, 46, 0.12)',
  },
  buttons: { flexDirection: 'row', gap: 8 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: color.card,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  tabPill: { borderRadius: 18, paddingHorizontal: 18, paddingVertical: 7 },
  tabPillShown: { backgroundColor: '#E1EEEE' },
  tabText: { fontSize: 15, color: color.quiet },
  tabTextShown: { color: color.accent, fontWeight: '600' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexBasis: '40%', flexGrow: 1, padding: 14, gap: 2 },
  tileWide: { flexBasis: '100%' },
  tileValue: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '600',
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  tileDetail: { fontSize: 13, lineHeight: 18, color: color.quiet },
  switcher: { flexDirection: 'row', padding: 3, borderRadius: 22, backgroundColor: '#E3EAEB' },
  switch: { flex: 1, minHeight: 40, borderRadius: 20, justifyContent: 'center' },
  switchShown: { backgroundColor: color.card },
  switchText: { textAlign: 'center', fontSize: 15, color: color.quiet },
  step: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 30, lineHeight: 34, color: color.accent },
  content: { padding: 20, gap: 16 },
  card: {
    backgroundColor: color.card,
    borderRadius: 18,
    padding: 18,
    gap: 10,
    boxShadow: '0 2px 10px rgba(18, 41, 46, 0.08)',
  },
  title: { fontSize: 28, fontWeight: '700', color: color.text },
  rowLabel: { flex: 1 },
  arrow: { width: 20, marginLeft: 4, textAlign: 'center', fontSize: 20, color: color.quiet },
  arrowOpen: { transform: [{ rotate: '90deg' }] },
  inside: { borderLeftWidth: 2, borderLeftColor: color.line, paddingLeft: 12, gap: 6 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 20,
    paddingHorizontal: 14,
    backgroundColor: '#E1EEEE',
  },
  choiceText: { fontSize: 15, color: color.accent, fontWeight: '500' },
  live: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#1E9E6A' },
  liveText: { fontSize: 14, fontWeight: '600', color: '#157A51' },
  titleBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accent,
  },
  roundText: { fontSize: 26, lineHeight: 30, color: '#FFFFFF' },
  notice: { backgroundColor: '#FFF1DC', borderRadius: 18, padding: 16 },
  noticeText: { fontSize: 15, lineHeight: 21, color: '#5C3A07' },
  group: { fontSize: 13, fontWeight: '600', color: color.quiet, marginTop: 8 },
  side: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sideStart: { flex: 1, gap: 2 },
  dot: { width: 14, height: 14, borderRadius: 4, marginTop: 4 },
  missing: { color: '#7A898C', fontWeight: '400' },
  heading: { fontSize: 18, fontWeight: '600', color: color.text },
  body: { fontSize: 16, color: color.text, flexShrink: 1 },
  value: { fontSize: 16, fontWeight: '600', color: color.text, fontVariant: ['tabular-nums'] },
  quiet: { fontSize: 14, lineHeight: 20, color: color.quiet },
  problem: { fontSize: 15, color: color.danger },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  field: { gap: 6 },
  input: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: color.text,
  },
  inputBig: { fontSize: 28, fontWeight: '600', letterSpacing: 4, textAlign: 'center' },
  button: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  buttonMain: { backgroundColor: color.accent },
  buttonText: { fontSize: 16, fontWeight: '600', color: color.accent },
  buttonTextMain: { color: '#FFFFFF' },
  buttonTextDanger: { color: color.danger },
  faded: { opacity: 0.5 },
});
