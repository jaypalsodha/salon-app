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
  /** Extra bottom padding under the header row. */
  compact?: boolean;
  /** Apply horizontal padding. Set false when the parent already pads. Default true. */
  padded?: boolean;
};

/**
 * Shared in-page header for every non-tab screen:
 * [Back?] [Mark?] [kicker / title / subtitle] [right?]
 */
export function ScreenHeader({
  title,
  kicker,
  subtitle,
  showMark = true,
  markSize = 30,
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
            hitSlop={4}
          >
            <Ionicons name="chevron-back" size={20} color={colors.primary} />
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
  wrap: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 },
  wrapCompact: { paddingBottom: 4 },
  wrapFlush: { paddingHorizontal: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 10 },
  back: {
    width: 42,
    height: 42,
    borderRadius: 16,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, minWidth: 0 },
  kicker: { color: colors.copper, fontFamily: font.bold, fontSize: 11, letterSpacing: 1.4 },
  title: { color: colors.primary, fontFamily: font.extrabold, fontSize: 24, letterSpacing: -0.5, marginTop: 2 },
  titleSolo: { fontSize: 20, marginTop: 0, fontFamily: font.bold, letterSpacing: -0.3 },
  subtitle: { color: colors.muted, fontFamily: font.medium, fontSize: 13, marginTop: 2 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});