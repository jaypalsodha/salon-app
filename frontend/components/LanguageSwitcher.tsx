import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors, font } from '../lib/theme';
import { useLocale, type Locale } from '../lib/i18n';

const OPTIONS: { id: Locale; labelKey: string }[] = [
  { id: 'en', labelKey: 'lang.en' },
  { id: 'hi', labelKey: 'lang.hi' },
  { id: 'gu', labelKey: 'lang.gu' },
];

type Props = {
  /** Compact chips for headers; default true. */
  compact?: boolean;
};

/**
 * EN · हि · ગુ language chips for live-queue surfaces.
 * Persists via AsyncStorage (`spalon_locale`).
 */
export function LanguageSwitcher({ compact = true }: Props) {
  const { locale, setLocale, t } = useLocale();

  return (
    <View
      style={[styles.row, compact && styles.rowCompact]}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('lang.chooser')}
    >
      {OPTIONS.map((option) => {
        const selected = locale === option.id;
        return (
          <TouchableOpacity
            key={option.id}
            style={[styles.chip, compact && styles.chipCompact, selected && styles.chipOn]}
            onPress={() => { void setLocale(option.id); }}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={t(option.labelKey)}
            hitSlop={4}
          >
            <Text style={[styles.chipText, selected && styles.chipTextOn]}>{t(option.labelKey)}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
  },
  rowCompact: {
    borderRadius: 14,
    padding: 2,
  },
  chip: {
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipCompact: {
    minWidth: 32,
    minHeight: 32,
    paddingHorizontal: 8,
    borderRadius: 11,
  },
  chipOn: {
    backgroundColor: colors.primary,
  },
  chipText: {
    color: colors.primary,
    fontFamily: font.bold,
    fontSize: 12,
  },
  chipTextOn: {
    color: colors.ink,
  },
});
