import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { SalonMark } from '../components/SalonMark';
import { readSecret } from '../lib/session';
import { clearEntryRole, getEntryRole, setEntryRole, type EntryRole } from '../lib/entryRole';
import { useLocale } from '../lib/i18n';
import { colors, font } from '../lib/theme';

/**
 * First screen: customer vs salon owner.
 * Remembers last choice and can skip straight to Discover or owner login/desk.
 * Use `/?choose=1` to force the chooser (switch role).
 */
export default function Welcome() {
  const router = useRouter();
  const params = useLocalSearchParams<{ choose?: string | string[] }>();
  const forceChoose = String(params.choose || '') === '1';
  const { t } = useLocale();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (forceChoose) {
        await clearEntryRole();
        if (alive) setReady(true);
        return;
      }
      const role = await getEntryRole();
      if (!alive) return;
      if (role === 'customer') {
        router.replace('/discover');
        return;
      }
      if (role === 'owner') {
        const token = await readSecret('owner_token');
        router.replace(token ? '/owner/desk' : '/owner/login');
        return;
      }
      setReady(true);
    })();
    return () => { alive = false; };
  }, [forceChoose, router]);

  const pickRole = async (role: EntryRole) => {
    if (busy) return;
    setBusy(true);
    await setEntryRole(role);
    if (role === 'customer') {
      router.replace('/discover');
      return;
    }
    const token = await readSecret('owner_token');
    router.replace(token ? '/owner/desk' : '/owner/login');
  };

  if (!ready) {
    return (
      <SafeAreaView style={styles.boot}>
        <SalonMark size={40} />
        <ActivityIndicator color={colors.copper} style={{ marginTop: 20 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.top}>
        <LanguageSwitcher />
      </View>
      <View style={styles.hero}>
        <SalonMark size={56} />
        <Text style={styles.brand}>{t('welcome.brand')}</Text>
        <Text style={styles.tagline}>{t('welcome.tagline')}</Text>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.primaryCard}
          onPress={() => { void pickRole('customer'); }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('welcome.customer')}
        >
          <View style={styles.iconBubble}>
            <Ionicons name="cut-outline" size={24} color={colors.primary} />
          </View>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>{t('welcome.customer')}</Text>
            <Text style={styles.cardBody}>{t('welcome.customerHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.primary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondaryCard}
          onPress={() => { void pickRole('owner'); }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('welcome.owner')}
        >
          <View style={[styles.iconBubble, styles.iconBubbleOwner]}>
            <Ionicons name="storefront-outline" size={24} color={colors.ink} />
          </View>
          <View style={styles.cardCopy}>
            <Text style={[styles.cardTitle, styles.cardTitleOwner]}>{t('welcome.owner')}</Text>
            <Text style={[styles.cardBody, styles.cardBodyOwner]}>{t('welcome.ownerHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.ink} />
        </TouchableOpacity>
      </View>

      <Text style={styles.footnote}>{t('welcome.footnote')}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  top: {
    alignItems: 'flex-end',
    paddingTop: 8,
  },
  hero: {
    marginTop: 28,
    alignItems: 'center',
  },
  brand: {
    marginTop: 18,
    color: colors.primary,
    fontFamily: font.extrabold,
    fontSize: 36,
    letterSpacing: -1,
  },
  tagline: {
    marginTop: 6,
    color: colors.muted,
    fontFamily: font.medium,
    fontSize: 16,
    textAlign: 'center',
  },
  actions: {
    marginTop: 40,
    gap: 14,
  },
  primaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 22,
    padding: 18,
    minHeight: 92,
  },
  secondaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.primary,
    borderRadius: 22,
    padding: 18,
    minHeight: 92,
  },
  iconBubble: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.mint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBubbleOwner: {
    backgroundColor: '#2C3B34',
  },
  cardCopy: { flex: 1 },
  cardTitle: {
    color: colors.primary,
    fontFamily: font.extrabold,
    fontSize: 18,
    letterSpacing: -0.3,
  },
  cardTitleOwner: { color: colors.ink },
  cardBody: {
    marginTop: 4,
    color: colors.muted,
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 19,
  },
  cardBodyOwner: { color: '#C9C2B7' },
  footnote: {
    marginTop: 'auto',
    textAlign: 'center',
    color: colors.muted,
    fontFamily: font.regular,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 12,
  },
});
