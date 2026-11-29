import { ReactNode } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Href, useRouter } from 'expo-router';
import { colors, font } from '../lib/theme';
import { SalonMark } from './SalonMark';

export type ScreenHeaderProps = {
  title: string;
  kicker?: string;
  subtitle?: string;
  /** Show salon mark beside the title. Default true. */
  showMark?: boolean;
  markSize?: number;
  /** Show circular back control. Default true. */
  showBack?: boolean;
  backLabel?: string;
  onBack?: () => void;
  fallback?: Href;
  right?: ReactNode;
  /** Extra-tight bottom padding under the header row. */
  compact?: boolean;
  /** Apply horizontal padding. Set false when the parent already pads. Default true. */
  padded?: boolean;
};

/**
 * Shared in-page header for every non-tab screen:
 * [Back?] [Mark?] [kicker / title / subtitle] [right?]
 * Density matches Discover’s quieter brand chrome.
 */
export function ScreenHeader({
  title,
  kicker,
  subtitle,
  showMark = true,
  markSize = 28,
  showBack = true,
  backLabel = 'Back',
  onBack,
  fallback = '/',
  right,
  compact = false,
  padded = true,
}: ScreenHeaderProps) {
  const router = useRouter();
  const go = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact, !padded && styles.wrapFlush]}>
      <View style={styles.row}>
        {showBack ? (
          <TouchableOpacity
            style={styles.back}
            onPress={go}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            hitSlop={6}
          >
            <Ionicons name="chevron-back" size={18} color={colors.primary} />
          </TouchableOpacity>
        ) : null}
        {showMark ? <SalonMark size={markSize} /> : null}
        <View style={styles.copy}>
          {kicker ? <Text style={styles.kicker} numberOfLines={1}>{kicker}</Text> : null}
          <Text style={[styles.title, !kicker && styles.titleSolo]} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {right ? <View style={styles.right}>{right}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 },
  wrapCompact: { paddingBottom: 2 },
  wrapFlush: { paddingHorizontal: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 },
  back: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, minWidth: 0 },
  kicker: {
    color: colors.muted,
    fontFamily: font.semibold,
    fontSize: 10,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  title: {
    color: colors.primary,
    fontFamily: font.bold,
    fontSize: 20,
    letterSpacing: -0.4,
    marginTop: 1,
  },
  titleSolo: {
    fontSize: 18,
    marginTop: 0,
    fontFamily: font.bold,
    letterSpacing: -0.3,
  },
  subtitle: { color: colors.muted, fontFamily: font.regular, fontSize: 12, marginTop: 1 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
