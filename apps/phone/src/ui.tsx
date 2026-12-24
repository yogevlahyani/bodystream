import type { ComponentProps, PropsWithChildren, ReactElement } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const color = {
  background: '#F3F6F6',
  card: '#FFFFFF',
  text: '#12292E',
  quiet: '#56696D',
  accent: '#0F6B6B',
  danger: '#B3261E',
  line: '#D5DEDF',
};

export function Screen({
  children,
  refreshControl,
}: PropsWithChildren<{ refreshControl?: ReactElement }>) {
  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={styles.screen} behavior="padding">
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl as ComponentProps<typeof ScrollView>['refreshControl']}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const Card = ({ children }: PropsWithChildren) => (
  <View style={styles.card}>{children}</View>
);

export const Title = ({ children }: PropsWithChildren) => (
  <Text style={styles.title} accessibilityRole="header">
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

export const Row = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.row}>
    <Text style={styles.body}>{label}</Text>
    <Text style={styles.value}>{value}</Text>
  </View>
);

export function Field({ label, ...props }: { label: string } & ComponentProps<typeof TextInput>) {
  return (
    <View style={styles.field}>
      <Text style={styles.quiet}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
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
  screen: { flex: 1, backgroundColor: color.background },
  content: { padding: 20, gap: 16 },
  card: {
    backgroundColor: color.card,
    borderRadius: 18,
    padding: 18,
    gap: 10,
    boxShadow: '0 2px 10px rgba(18, 41, 46, 0.08)',
  },
  title: { fontSize: 28, fontWeight: '700', color: color.text },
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
  button: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  buttonMain: { backgroundColor: color.accent },
  buttonText: { fontSize: 16, fontWeight: '600', color: color.accent },
  buttonTextMain: { color: '#FFFFFF' },
  buttonTextDanger: { color: color.danger },
  faded: { opacity: 0.5 },
});
