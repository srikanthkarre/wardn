import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Props = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** Text after the number, e.g. n => `${n} beds`. */
  format?: (n: number) => string;
};

/** − value + control for small whole numbers. */
export function Stepper({ label, value, onChange, min = 1, max = 12, format = String }: Props) {
  const theme = useTheme();
  const button = (text: string, next: number, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text === '−' ? `Decrease ${label}` : `Increase ${label}`}
      onPress={() => onChange(next)}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme.backgroundSelected, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}>
      <ThemedText type="subtitle" style={styles.buttonText}>
        {text}
      </ThemedText>
    </Pressable>
  );

  return (
    <View style={styles.wrap}>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
      <View style={styles.row}>
        {button('−', value - 1, value <= min)}
        <ThemedText type="smallBold" style={styles.value}>
          {format(value)}
        </ThemedText>
        {button('+', value + 1, value >= max)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  button: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 24, lineHeight: 28 },
  value: { minWidth: 90, textAlign: 'center' },
});
