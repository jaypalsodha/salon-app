import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { api, bearer } from '../../lib/api';
import { font } from '../../lib/theme';
import { useLocale } from '../../lib/i18n';
import { directionsUrl } from '../../lib/maps';
import { shortWaitLabel, type WaitInfo } from '../../lib/waitBadge';
import { Banner } from '../../components/Banner';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useScreenHeader } from '../../lib/screenHeader';

type QueueTrackEntry = {
  id: string;
  status: string;
  salon_id?: string;
  salon_name?: string;
  salon_address?: string;
  salon_area?: string;
  salon_lat?: number | null;
  salon_lng?: number | null;
  service_name?: string;
  price_inr?: number;
  duration_min?: number;
  position?: number | null;
  people_ahead?: number | null;
  estimated_start_at?: string | null;
  wait?: WaitInfo | null;
  reference?: string;
  head_out_soon?: boolean;
  leave_ahead_min?: number;
};

function clockIst(iso?: string | null) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export default function QueueTracking() {
  const { id } = useLocalSearchParams();
  const entryId = String(id || '');
  const router = useRouter();
  const { t } = useLocale();
  const [entry, setEntry] = useState<QueueTrackEntry | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useScreenHeader({
    headerShown: false,
    title: entry?.salon_name || t('track.yourPlace'),
    headerTitle: entry?.salon_name || t('track.yourPlace'),
  });

  const statusTitle = (status: string) => {
    if (status === 'waiting') return t('track.waiting');
    if (status === 'in_service') return t('track.inChair');
    if (status === 'done') return t('track.finished');
    if (status === 'cancelled') return t('track.cancelled');
    if (status === 'no_show') return t('track.noShow');
    return status;
  };

  const load = useCallback(async () => {
    const { token, headers } = await bearer('user_token');
    if (!token) {
      setError(t('track.signIn'));
      setEntry(null);
      setLoading(false);
      return;
    }
    const res = await api<{ entries: QueueTrackEntry[] }>('/api/queue/mine', { headers });
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    const rows = Array.isArray(res.data?.entries) ? res.data.entries : [];
    const match = rows.find((row) => row.id === entryId) || rows[0] || null;
    setEntry(match);
    setError(match ? '' : t('track.missing'));
    if (match?.id) {
      await AsyncStorage.setItem('active_queue_entry_id', match.id);
    }
    setLoading(false);
  }, [entryId, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(() => {
        void load();
      }, 12_000);
      return () => {
        if (pollRef.current) clearInterval(pollRef.current);
        pollRef.current = null;
      };
    }, [load]),
  );

  const cancel = async () => {
    if (!entry?.id || entry.status !== 'waiting') return;
    setBusy(true);
    setError('');
    const { headers } = await bearer('user_token');
    const res = await api(`/api/queue/${entry.id}/cancel`, { method: 'POST', headers });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await AsyncStorage.removeItem('active_queue_entry_id');
    await load();
  };

  const placeLine = () => {
    if (!entry) return '';
    if (entry.status === 'waiting') {
      const n = entry.position || ((entry.people_ahead ?? 0) + 1);
      const wait = shortWaitLabel(entry.wait);
      return t('track.youAre', { n, wait });
    }
    if (entry.status === 'in_service') return t('track.yourTurn');
    if (entry.status === 'done') return t('track.donePay');
    if (entry.status === 'cancelled') return t('track.left');
    return shortWaitLabel(entry.wait);
  };

  const salonName = entry?.salon_name?.trim() || '';
  const addressLine = [entry?.salon_address, entry?.salon_area].filter(Boolean).join(' · ');
  const mapUrl = entry
    ? directionsUrl({
      name: entry.salon_name,
      address: entry.salon_address,
      lat: entry.salon_lat,
      lng: entry.salon_lng,
    })
    : '';

  const openDirections = async () => {
    if (!mapUrl) return;
    try {
      await Linking.openURL(mapUrl);
    } catch {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(mapUrl, '_blank', 'noopener,noreferrer');
      }
    }
  };

  const signedOut = !loading && !entry && error === t('track.signIn');
  const missing = !loading && !entry && error === t('track.missing');

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        {...(Platform.OS === 'ios' ? { contentInset: { top: 0, left: 0, bottom: 0, right: 0 } } : null)}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        )}
      >
        <ScreenHeader
          padded={false}
          compact
          markSize={28}
          kicker={t('track.kicker')}
          title={salonName || t('track.yourPlace')}
          subtitle={entry?.service_name || undefined}
          fallback="/discover"
          right={<LanguageSwitcher />}
        />
        <Banner message={error && !signedOut && !missing ? error : ''} />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 24 }} /> : null}

        {signedOut ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <Ionicons name="phone-portrait-outline" size={22} color="#8A837A" />
            </View>
            <Text style={styles.emptyTitle}>{t('track.signIn')}</Text>
            <Text style={styles.emptyBody}>Open Bookings to verify your number, then come back to this place in line.</Text>
            <TouchableOpacity
              style={styles.primary}
              onPress={() => router.push('/bookings')}
              accessibilityRole="button"
              accessibilityLabel={t('track.myBookings')}
            >
              <Text style={styles.primaryText}>{t('track.myBookings')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {missing ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <Ionicons name="cut-outline" size={22} color="#8A837A" />
            </View>
            <Text style={styles.emptyTitle}>{t('track.missing')}</Text>
            <Text style={styles.emptyBody}>Join again from Discover, or open Bookings for your visits.</Text>
            <TouchableOpacity
              style={styles.primary}
              onPress={() => router.replace('/discover')}
              accessibilityRole="button"
              accessibilityLabel={t('track.findAnother')}
            >
              <Text style={styles.primaryText}>{t('track.findAnother')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!loading && entry ? (
          <View style={styles.card} accessibilityRole="summary">
            {salonName ? (
              <View style={styles.salonBlock}>
                <Text style={styles.salonLabel}>{t('track.salonPlace')}</Text>
                <Text style={styles.salonName} accessibilityRole="header">{salonName}</Text>
                {addressLine ? (
                  <View style={styles.addressRow}>
                    <Ionicons name="location-outline" size={16} color="#5E5952" />
                    <Text style={styles.addressText}>{addressLine}</Text>
                  </View>
                ) : null}
                {mapUrl ? (
                  <TouchableOpacity
                    style={styles.directionsBtn}
                    onPress={openDirections}
                    accessibilityRole="button"
                    accessibilityLabel={t('track.getDirections', { name: salonName })}
                  >
                    <Ionicons name="navigate-outline" size={18} color="#F7F1E8" />
                    <Text style={styles.directionsText}>{t('track.directions')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            <View style={styles.statusPill}>
              <Text style={styles.statusText} accessibilityRole="text">{statusTitle(entry.status)}</Text>
            </View>
            <Text style={styles.hero}>{placeLine()}</Text>
            {entry.status === 'waiting' && entry.estimated_start_at ? (
              <Text style={styles.meta}>{t('track.estStart', { time: clockIst(entry.estimated_start_at) })}</Text>
            ) : null}
            {entry.reference ? <Text style={styles.ref}>{t('track.ref', { ref: entry.reference })}</Text> : null}
            {typeof entry.price_inr === 'number' ? (
              <Text style={styles.meta}>{t('track.paySalon', { price: entry.price_inr })}</Text>
            ) : null}
            {entry.wait?.stale ? (
              <Text style={styles.warn}>{t('track.stale')}</Text>
            ) : null}
            {entry.head_out_soon && entry.status === 'waiting' && (entry.position == null || entry.position === 1) ? (
              <Text style={styles.headOut}>{t('track.headOut')}</Text>
            ) : null}

            {entry.status === 'waiting' ? (
              <TouchableOpacity
                style={[styles.cancelBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={cancel}
                accessibilityRole="button"
                accessibilityLabel={t('track.leave')}
              >
                <Text style={styles.cancelText}>{busy ? t('track.leaving') : t('track.leave')}</Text>
              </TouchableOpacity>
            ) : null}

            {entry.status === 'done' || entry.status === 'cancelled' || entry.status === 'no_show' ? (
              <TouchableOpacity style={styles.primary} onPress={() => router.replace('/discover')} accessibilityRole="button" accessibilityLabel={t('track.findAnother')}>
                <Text style={styles.primaryText}>{t('track.findAnother')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <TouchableOpacity style={styles.linkRow} onPress={() => router.push('/bookings')} accessibilityRole="button" accessibilityLabel={t('track.myBookings')}>
          <Ionicons name="calendar-outline" size={18} color="#1E2C26" />
          <Text style={styles.link}>{t('track.myBookings')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  emptyWrap: {
    alignItems: 'center',
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: '#F7F4EE',
    borderRadius: 16,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    gap: 6,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16, textAlign: 'center' },
  emptyBody: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 19, textAlign: 'center', marginBottom: 4 },
  card: {
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    padding: 16,
    marginTop: 10,
  },
  salonBlock: {
    marginBottom: 14,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E8E0D3',
  },
  salonLabel: {
    color: '#8A837A',
    fontFamily: font.semibold,
    fontSize: 10,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  salonName: {
    marginTop: 4,
    color: '#1E2C26',
    fontFamily: font.extrabold,
    fontSize: 20,
    letterSpacing: -0.4,
    lineHeight: 26,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 8,
  },
  addressText: {
    flex: 1,
    color: '#5E5952',
    fontFamily: font.medium,
    fontSize: 13,
    lineHeight: 19,
  },
  directionsBtn: {
    marginTop: 12,
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: '#1E2C26',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  directionsText: {
    color: '#F7F1E8',
    fontFamily: font.semibold,
    fontSize: 15,
  },
  statusPill: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(30, 44, 38, 0.08)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 10,
  },
  statusText: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 12 },
  hero: { fontFamily: font.extrabold, color: '#1E2C26', fontSize: 24, lineHeight: 30, letterSpacing: -0.5 },
  meta: { marginTop: 8, color: '#5E5952', fontFamily: font.medium, fontSize: 14, lineHeight: 20 },
  ref: { marginTop: 6, color: '#8A837A', fontFamily: font.semibold, fontSize: 12 },
  warn: { marginTop: 10, color: '#9A5724', fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  headOut: { marginTop: 8, color: '#1E2C26', fontFamily: font.semibold, fontSize: 14, lineHeight: 20 },
  cancelBtn: {
    marginTop: 18,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#9C4034',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: '#9C4034', fontFamily: font.semibold, fontSize: 15 },
  primary: {
    marginTop: 14,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#1E2C26',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    paddingHorizontal: 16,
  },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 15 },
  disabled: { opacity: 0.45 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 20, alignSelf: 'flex-start' },
  link: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
});
