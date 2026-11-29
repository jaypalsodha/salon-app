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
    gap: 2,
    backgroundColor: 'transparent',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 2,
  },
  rowCompact: {
    borderRadius: 10,
    padding: 1,
  },
  chip: {
    minWidth: 30,
    minHeight: 28,
    paddingHorizontal: 8,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipCompact: {
    minWidth: 28,
    minHeight: 26,
    paddingHorizontal: 7,
    borderRadius: 8,
  },
  chipOn: {
    backgroundColor: 'rgba(30, 44, 38, 0.1)',
  },
  chipText: {
    color: colors.muted,
    fontFamily: font.medium,
    fontSize: 11,
  },
  chipTextOn: {
    color: colors.primary,
    fontFamily: font.semibold,
  },
});
