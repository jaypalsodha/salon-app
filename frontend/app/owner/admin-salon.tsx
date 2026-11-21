import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';
import { deskClock, inr, monthLabel } from '../../lib/ownerDesk';

type SalonDetailResponse = {
  salon: {
    id: string;
    name: string;
    area: string;
    address: string;
    status: string;
    review_status?: string | null;
    review_note?: string | null;
    is_active: boolean;
    created_at?: string | null;
    approved_at?: string | null;
  };
  owner: {
    id: string | null;
    name: string | null;
    email: string | null;
  };
  month_key: string;
  month_summary: {
    taken: number;
    at_salon: number;
    online: number;
    still_due: number;
    done_count: number;
    no_show_count: number;
    cancelled_count: number;
    visit_count: number;
  };
  recent_bookings: any[];
};

function statusLabel(status: string, isActive: boolean) {
  if (isActive || status === 'live') return 'Live';
  if (status === 'pending') return 'Awaiting review';
  if (status === 'rejected') return 'Changes requested';
  return status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function AdminSalonDetail() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const salonId = typeof params.id === 'string' ? params.id : '';
  const [data, setData] = useState<SalonDetailResponse | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewReason, setReviewReason] = useState('');
  useScreenHeader({ headerShown: false, title: 'Salon detail', headerTitle: 'Salon detail' });

  const load = useCallback(async () => {
    if (!salonId) {
      setError('Salon id missing');
      setLoading(false);
      return;
    }
    setLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api<SalonDetailResponse>(`/api/admin/salons/${salonId}`, { headers });
    if (res.status === 401) {
      await clearSecret('owner_token');
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !res.data?.salon) {
      setError(res.error || 'Could not load salon');
      setData(null);
      setLoading(false);
      return;
    }
    setError('');
    setData(res.data);
    setLoading(false);
  }, [router, salonId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const reviewSalon = async (action: 'approve' | 'reject') => {
    if (!salonId) return;
    if (action === 'reject' && reviewReason.trim().length < 5) {
      setError('Explain what the salon needs to update');
      return;
    }
    setBusy(action);
    setError('');
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/admin/salons/${salonId}/${action}`, {
      method: 'POST',
      headers,
      ...(action === 'reject' ? { body: JSON.stringify({ reason: reviewReason.trim() }) } : {}),
    });
    setBusy('');
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(action === 'approve' ? 'Salon approved and live' : 'Change request sent');
    setReviewOpen(false);
    setReviewReason('');
    await load();
  };

  const pending = data?.salon && !data.salon.is_active && data.salon.review_status === 'pending';

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON ADMIN"
        title={data?.salon.name || 'Salon detail'}
        backLabel="Back to admin directory"
        fallback="/owner/admin-directory"
        markSize={34}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        <Banner message={error} />
        <Banner message={notice} tone="success" />
        {loading && !data ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 20 }} /> : null}

        {data ? (
          <>
            <View style={styles.card}>
              <View style={styles.cardHeading}>
                <Text style={styles.cardTitle}>{data.salon.name}</Text>
                <View style={[styles.badge, data.salon.is_active ? styles.badgeLive : styles.badgeMuted]}>
                  <Text style={styles.badgeText}>{statusLabel(data.salon.status, data.salon.is_active)}</Text>
                </View>
              </View>
              <Text style={styles.detail}>{[data.salon.area, data.salon.address].filter(Boolean).join(' · ') || 'Location unavailable'}</Text>
              <Text selectable style={styles.detail}>Owner: {data.owner.name || data.owner.email || 'Not linked'}</Text>
              {data.owner.name && data.owner.email ? <Text selectable style={styles.detail}>{data.owner.email}</Text> : null}
              {data.salon.review_note ? <Text style={styles.detail}>Note: {data.salon.review_note}</Text> : null}
            </View>

            <View style={styles.summary}>
              <Text style={styles.summaryLabel}>{monthLabel(data.month_key)} snapshot</Text>
              <Text style={styles.summaryAmount}>{inr(data.month_summary.taken)} taken</Text>
              <Text style={styles.summaryDetail}>
                {data.month_summary.visit_count} visits · Due {inr(data.month_summary.still_due)} · Done {data.month_summary.done_count} · Cancelled {data.month_summary.cancelled_count}
              </Text>
            </View>

            {pending ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Listing review</Text>
                {reviewOpen ? (
                  <>
                    <Text style={styles.detail}>Tell the owner what to update before listing.</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="For example: Confirm Sunday hours and entrance photo."
                      placeholderTextColor="#8A837A"
                      value={reviewReason}
                      onChangeText={setReviewReason}
                      multiline
                      maxLength={500}
                      textAlignVertical="top"
                    />
                    <View style={styles.actions}>
                      <TouchableOpacity
                        style={[styles.primary, styles.actionButton, (busy !== '' || reviewReason.trim().length < 5) && styles.disabled]}
                        disabled={busy !== '' || reviewReason.trim().length < 5}
                        onPress={() => reviewSalon('reject')}
                        accessibilityRole="button"
                      >
                        <Text style={styles.primaryText}>{busy === 'reject' ? 'Sending…' : 'Send request'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.secondary, styles.actionButton]}
                        disabled={busy !== ''}
                        onPress={() => { setReviewOpen(false); setReviewReason(''); }}
                        accessibilityRole="button"
                      >
                        <Text style={styles.secondaryText}>Keep reviewing</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : (
                  <View style={styles.actions}>
                    <TouchableOpacity
                      style={[styles.primary, styles.actionButton, busy !== '' && styles.disabled]}
                      disabled={busy !== ''}
                      onPress={() => reviewSalon('approve')}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryText}>{busy === 'approve' ? 'Saving…' : 'Approve'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondary, styles.actionButton, busy !== '' && styles.disabled]}
                      disabled={busy !== ''}
                      onPress={() => setReviewOpen(true)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.secondaryText}>Request changes</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Recent visits</Text>
              {!data.recent_bookings.length ? <Text style={styles.detail}>No bookings yet.</Text> : null}
              {data.recent_bookings.map((booking) => (
                <View key={booking.id} style={styles.visitRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{booking.customer_name || 'Guest'} · {inr(Number(booking.price_snapshot || 0))}</Text>
                    <Text style={styles.detail}>
                      {booking.start_at ? deskClock(booking.start_at) : 'Time unavailable'} · {booking.service_name_snapshot || 'Service'} · {booking.status}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { padding: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },
  card: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 20, padding: 16, gap: 8 },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  cardTitle: { flex: 1, color: '#1E2C26', fontFamily: font.bold, fontSize: 18 },
  badge: { borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5 },
  badgeLive: { backgroundColor: '#D5E6D8' },
  badgeMuted: { backgroundColor: '#F4E0C8' },
  badgeText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 11 },
  detail: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  summary: { backgroundColor: '#1E2C26', borderRadius: 20, padding: 16, gap: 6 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17 },
  summaryLabel: { color: '#D5E6D8', fontFamily: font.semibold, fontSize: 13 },
  summaryAmount: { color: '#F7F1E8', fontFamily: font.extrabold, fontSize: 28 },
  summaryDetail: { color: '#B7C4BC', fontFamily: font.regular, lineHeight: 19 },
  input: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 15, paddingHorizontal: 14, minHeight: 90, color: '#1E2C26', fontFamily: font.regular, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  actionButton: { flexGrow: 1 },
  primary: { backgroundColor: '#1E2C26', borderRadius: 17, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: '#D5E6D8', borderRadius: 17, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  visitRow: { borderTopWidth: 1, borderTopColor: '#F0EAE0', paddingTop: 10, marginTop: 4 },
  rowTitle: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  disabled: { opacity: 0.5 },
});
