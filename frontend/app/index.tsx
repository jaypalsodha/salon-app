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
      <SafeAreaView style={styles.boot} edges={['top', 'left', 'right']}>
        <SalonMark size={36} />
        <ActivityIndicator color={colors.copper} style={{ marginTop: 16 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.top}>
        <LanguageSwitcher />
      </View>
      <View style={styles.hero}>
        <SalonMark size={44} />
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
            <Ionicons name="cut-outline" size={22} color={colors.primary} />
          </View>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>{t('welcome.customer')}</Text>
            <Text style={styles.cardBody}>{t('welcome.customerHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#8A837A" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondaryCard}
          onPress={() => { void pickRole('owner'); }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('welcome.owner')}
        >
          <View style={[styles.iconBubble, styles.iconBubbleOwner]}>
            <Ionicons name="storefront-outline" size={22} color={colors.primary} />
          </View>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>{t('welcome.owner')}</Text>
            <Text style={styles.cardBody}>{t('welcome.ownerHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#8A837A" />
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
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  top: {
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  hero: {
    marginTop: 20,
    alignItems: 'center',
  },
  brand: {
    marginTop: 14,
    color: colors.primary,
    fontFamily: font.extrabold,
    fontSize: 32,
    letterSpacing: -0.8,
  },
  tagline: {
    marginTop: 4,
    color: colors.muted,
    fontFamily: font.medium,
    fontSize: 15,
    textAlign: 'center',
  },
  actions: {
    marginTop: 28,
    gap: 10,
  },
  primaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 14,
    minHeight: 76,
  },
  secondaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 14,
    minHeight: 76,
  },
  iconBubble: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(30, 44, 38, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBubbleOwner: {
    backgroundColor: '#F4E0C8',
  },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: {
    color: colors.primary,
    fontFamily: font.bold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  cardBody: {
    marginTop: 3,
    color: colors.muted,
    fontFamily: font.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  footnote: {
    marginTop: 'auto',
    textAlign: 'center',
    color: '#8A837A',
    fontFamily: font.regular,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 8,
    paddingTop: 16,
  },
});
