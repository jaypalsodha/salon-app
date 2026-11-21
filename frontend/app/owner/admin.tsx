import { useCallback, useRef, useState, type ElementRef } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { API, api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

type HealthState = 'ok' | 'down' | 'loading';

type PendingSalon = {
  id: string;
  name: string;
  area: string;
  address: string;
  owner_email: string | null;
};

type RefundDue = {
  id: string;
  reference: string;
  customer_name: string;
  customer_phone: string;
  salon_name: string | null;
  amount_inr: number;
  razorpay_payment_link_id: string | null;
};

type AdminMetrics = {
  salons_onboarded: number;
  salons_live: number;
  salons_pending_review: number;
  owner_emails: number;
  customer_emails: number;
  support_open: number;
};

type SupportRequest = {
  id: string;
  category: string;
  category_label: string;
  name: string;
  email: string;
  booking_reference: string | null;
  message: string;
  created_at: string | null;
};

type AdminDashboardResponse = {
  metrics?: AdminMetrics;
  pending_salons?: PendingSalon[];
  refunds_due?: RefundDue[];
  support_requests?: SupportRequest[];
};

type AdminDashboardData = {
  metrics: AdminMetrics | null;
  pending_salons: PendingSalon[];
  refunds_due: RefundDue[];
  support_requests: SupportRequest[];
};

type NewInvite = { code: string; email: string; expires_at: string };

export default function AdminDashboard() {
  const router = useRouter();
  const scrollRef = useRef<ElementRef<typeof ScrollView>>(null);
  const sectionOffsets = useRef<Record<string, number>>({});
  const [data, setData] = useState<AdminDashboardData>({ metrics: null, pending_salons: [], refunds_due: [], support_requests: [] });
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState<NewInvite | null>(null);
  const [refundReferences, setRefundReferences] = useState<Record<string, string>>({});
  const [reviewTarget, setReviewTarget] = useState<string | null>(null);
  const [reviewReason, setReviewReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [apiHealth, setApiHealth] = useState<HealthState>('loading');
  const [dbHealth, setDbHealth] = useState<HealthState>('loading');
  useScreenHeader({ headerShown: false, title: 'Spalon operations', headerTitle: 'Spalon operations' });

  const loadHealth = useCallback(async () => {
    setApiHealth('loading');
    setDbHealth('loading');
    try {
      const healthRes = await fetch(`${API}/health`);
      setApiHealth(healthRes.ok ? 'ok' : 'down');
    } catch {
      setApiHealth('down');
    }
    try {
      const readyRes = await fetch(`${API}/ready`);
      setDbHealth(readyRes.ok ? 'ok' : 'down');
    } catch {
      setDbHealth('down');
    }
  }, []);

  const load = useCallback(async () => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api<AdminDashboardResponse>('/api/admin/dashboard', { headers });
    if (res.status === 401) {
      await clearSecret('owner_token');
      router.replace('/owner/login');
      return;
    }
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    if (!res.data?.metrics || Object.values(res.data.metrics).some((value) => !Number.isInteger(value) || value < 0)) {
      setError('Admin counts are unavailable. Restart the backend and refresh this page.');
      setLoading(false);
      return;
    }
    setError('');
    setData({
      metrics: res.data.metrics,
      pending_salons: Array.isArray(res.data?.pending_salons) ? res.data.pending_salons : [],
      refunds_due: Array.isArray(res.data?.refunds_due) ? res.data.refunds_due : [],
      support_requests: Array.isArray(res.data?.support_requests) ? res.data.support_requests : [],
    });
    setLoading(false);
  }, [router]);

  useFocusEffect(useCallback(() => {
    load();
    loadHealth();
  }, [load, loadHealth]));

  const markSection = (key: string) => (event: { nativeEvent: { layout: { y: number } } }) => {
    sectionOffsets.current[key] = event.nativeEvent.layout.y;
  };

  const scrollToSection = (key: string) => {
    const y = sectionOffsets.current[key];
    if (typeof y === 'number') scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
  };

  const createInvite = async () => {
    if (!email.trim().includes('@')) {
      setError('Enter the salon owner’s email address');
      return;
    }
    setBusy('invite');
    setError('');
    const { headers } = await bearer('owner_token');
    const res = await api<NewInvite>('/api/admin/invites', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: email.trim(), expires_in_days: 14 }),
    });
    setBusy('');
    if (!res.ok || !res.data?.code) {
      setError(res.error || 'Could not create the invitation');
      return;
    }
    setInvite(res.data);
    setEmail('');
  };

  const reviewSalon = async (salonId: string, action: 'approve' | 'reject', reason?: string) => {
    if (action === 'reject' && (!reason || reason.trim().length < 5)) {
      setError('Explain what the salon needs to update');
      return;
    }
    setBusy(salonId);
    setError('');
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/admin/salons/${salonId}/${action}`, {
      method: 'POST',
      headers,
      ...(action === 'reject' ? { body: JSON.stringify({ reason: reason?.trim() }) } : {}),
    });
    setBusy('');
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReviewTarget(null);
    setReviewReason('');
    await load();
  };

  const resolveSupport = async (requestId: string) => {
    setBusy(requestId);
    setError('');
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/admin/support/${requestId}/resolve`, {
      method: 'POST',
      headers,
    });
    setBusy('');
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await load();
  };

  const completeRefund = async (refund: RefundDue) => {
    const refundReference = refundReferences[refund.id]?.trim();
    if (!refundReference) {
      setError('Enter the refund reference after processing the refund');
      return;
    }
    setBusy(refund.id);
    setError('');
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/admin/refunds/${refund.id}/complete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ refund_reference: refundReference }),
    });
    setBusy('');
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setRefundReferences((current) => {
      const next = { ...current };
      delete next[refund.id];
      return next;
    });
    await load();
  };

  const shareInvite = async () => {
    if (!invite) return;
    await Share.share({
      message: `Spalon salon invitation for ${invite.email}: ${invite.code}. Expires ${new Date(invite.expires_at).toLocaleString()}.`,
    });
  };

  const signOut = async () => {
    await clearSecret('owner_token');
    router.replace('/owner/login');
  };

  const overviewCards = data.metrics ? [
    { key: 'salons', directory: 'salons' as const, label: 'Salon profiles', value: data.metrics.salons_onboarded, icon: 'storefront-outline' as const, tone: styles.metricMint },
    { key: 'live', directory: 'salons' as const, status: 'live' as const, label: 'Live salons', value: data.metrics.salons_live, icon: 'checkmark-circle-outline' as const, tone: styles.metricCopper },
    { key: 'pending', directory: 'salons' as const, status: 'pending' as const, label: 'Awaiting review', value: data.metrics.salons_pending_review, icon: 'time-outline' as const, tone: styles.metricNeutral },
    { key: 'owner-emails', directory: 'owners' as const, label: 'Owner/admin emails', value: data.metrics.owner_emails, icon: 'mail-outline' as const, tone: styles.metricNeutral },
    { key: 'customer-emails', directory: 'customers' as const, label: 'Customer emails', value: data.metrics.customer_emails, icon: 'people-outline' as const, tone: styles.metricNeutral },
  ] : [];

  const supportOpen = data.metrics?.support_open ?? data.support_requests.length;
  const refundsOpen = data.refunds_due.length;
  const pendingReview = data.metrics?.salons_pending_review ?? data.pending_salons.length;

  const statusTone = (state: HealthState | 'warn' | 'clear') => {
    if (state === 'ok' || state === 'clear') return styles.statusOk;
    if (state === 'warn' || state === 'loading') return styles.statusWarn;
    return styles.statusDown;
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON OPERATIONS"
        title="Operations overview"
        showBack={false}
        markSize={36}
        right={(
          <TouchableOpacity style={styles.signOut} onPress={signOut} accessibilityRole="button" accessibilityLabel="Sign out">
            <Ionicons name="log-out-outline" size={18} color="#1E2C26" />
            <Text style={styles.signOutText}>Sign out</Text>
          </TouchableOpacity>
        )}
      />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadHealth()]); setRefreshing(false); }} />}
      >
        <Text style={styles.lede}>Check system status, review listings, resolve support, and export platform reports.</Text>

        <View style={styles.statusStrip} accessibilityLabel="Ops status">
          <View style={[styles.statusChip, statusTone(apiHealth)]}>
            <Text style={styles.statusLabel}>API</Text>
            <Text style={styles.statusValue}>{apiHealth === 'loading' ? '…' : apiHealth === 'ok' ? 'OK' : 'Down'}</Text>
          </View>
          <View style={[styles.statusChip, statusTone(dbHealth)]}>
            <Text style={styles.statusLabel}>Database</Text>
            <Text style={styles.statusValue}>{dbHealth === 'loading' ? '…' : dbHealth === 'ok' ? 'Ready' : 'Down'}</Text>
          </View>
          <TouchableOpacity
            style={[styles.statusChip, statusTone(supportOpen > 0 ? 'warn' : 'clear')]}
            onPress={() => scrollToSection('support')}
            accessibilityRole="button"
            accessibilityLabel="Open support queue"
          >
            <Text style={styles.statusLabel}>Support</Text>
            <Text style={styles.statusValue}>{supportOpen}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.statusChip, statusTone(refundsOpen > 0 ? 'warn' : 'clear')]}
            onPress={() => scrollToSection('refunds')}
            accessibilityRole="button"
            accessibilityLabel="Open refunds queue"
          >
            <Text style={styles.statusLabel}>Refunds</Text>
            <Text style={styles.statusValue}>{refundsOpen}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.statusChip, statusTone(pendingReview > 0 ? 'warn' : 'clear')]}
            onPress={() => router.push({ pathname: '/owner/admin-directory', params: { type: 'salons', status: 'pending' } })}
            accessibilityRole="button"
            accessibilityLabel="Open awaiting review"
          >
            <Text style={styles.statusLabel}>Review</Text>
            <Text style={styles.statusValue}>{pendingReview}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.toolRow}>
          <TouchableOpacity
            style={styles.reportsBtn}
            onPress={() => router.push('/owner/admin-reports')}
            accessibilityRole="button"
            accessibilityLabel="Open platform reports"
          >
            <Ionicons name="bar-chart-outline" size={18} color="#F7F1E8" />
            <Text style={styles.reportsBtnText}>Reports</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryTool}
            onPress={() => router.push('/owner/admin-invites')}
            accessibilityRole="button"
            accessibilityLabel="Manage salon invites"
          >
            <Ionicons name="mail-outline" size={18} color="#1E2C26" />
            <Text style={styles.secondaryToolText}>Invites</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryTool}
            onPress={() => router.push('/owner/admin-audit')}
            accessibilityRole="button"
            accessibilityLabel="Open audit trail"
          >
            <Ionicons name="list-outline" size={18} color="#1E2C26" />
            <Text style={styles.secondaryToolText}>Audit</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.overview}>
          <Text style={styles.sectionTitle}>At a glance</Text>
          <Text style={styles.help}>Salon counts exclude demo listings. Email counts are accounts with email on file, not unique addresses.</Text>
          {loading && !data.metrics ? <ActivityIndicator color="#1E2C26" style={styles.spinner} /> : null}
          {!loading && !data.metrics ? <Text style={styles.help}>Counts could not be loaded.</Text> : null}
          {data.metrics ? (
            <View style={styles.metricGrid}>
              {overviewCards.map((card) => (
                <TouchableOpacity
                  key={card.key}
                  style={[styles.metricCard, card.tone]}
                  onPress={() => router.push({
                    pathname: '/owner/admin-directory',
                    params: { type: card.directory, ...(card.status ? { status: card.status } : {}) },
                  })}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${card.label.toLowerCase()} details`}
                >
                  <View style={styles.metricTop}>
                    <Ionicons name={card.icon} size={17} color="#1E2C26" />
                    <Text style={styles.metricValue}>{card.value.toLocaleString('en-IN')}</Text>
                  </View>
                  <View style={styles.metricBottom}>
                    <Text style={styles.metricLabel}>{card.label}</Text>
                    <Ionicons name="chevron-forward" size={15} color="#5E5952" />
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>
        <Banner message={error} />

        <View style={styles.section} onLayout={markSection('invite')}>
          <Text style={styles.sectionTitle}>Invite a salon</Text>
          <Text style={styles.help}>Quick create stays here. Open Invites to list, filter, and revoke unused codes.</Text>
          <TextInput
            style={styles.input}
            placeholder="Salon owner email"
            placeholderTextColor="#8A837A"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.actions}>
            <TouchableOpacity style={[styles.primary, styles.actionButton, busy === 'invite' && styles.disabled]} disabled={busy !== ''} onPress={createInvite} accessibilityRole="button">
              <Text style={styles.primaryText}>{busy === 'invite' ? 'Creating…' : 'Create one-time invite'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondary, styles.actionButton]}
              onPress={() => router.push('/owner/admin-invites')}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryText}>Manage invites</Text>
            </TouchableOpacity>
          </View>
          {invite ? (
            <View style={styles.inviteCard}>
              <Text style={styles.help}>Send this code to {invite.email} before it expires:</Text>
              <Text selectable style={styles.inviteCode}>{invite.code}</Text>
              <Text style={styles.help}>Expires {new Date(invite.expires_at).toLocaleString()}</Text>
              <TouchableOpacity style={styles.secondary} onPress={shareInvite} accessibilityRole="button">
                <Text style={styles.secondaryText}>Share invitation</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Salons awaiting approval · {data.pending_salons.length}</Text>
          {loading ? <ActivityIndicator color="#1E2C26" style={styles.spinner} /> : null}
          {!loading && data.pending_salons.length === 0 ? <Text style={styles.help}>No salon listings need review.</Text> : null}
          {data.pending_salons.map((salon) => (
            <View key={salon.id} style={styles.card}>
              <Text style={styles.cardTitle}>{salon.name}</Text>
              <Text style={styles.help}>{salon.area} · {salon.address}</Text>
              <Text style={styles.help}>Owner: {salon.owner_email || 'Unknown'}</Text>
              {reviewTarget === salon.id ? (
                <View style={styles.reviewBox}>
                  <Text style={styles.help}>Tell the owner exactly what to update before the salon can be listed.</Text>
                  <TextInput
                    style={[styles.input, styles.reviewInput]}
                    placeholder="For example: Please confirm the entrance location and Sunday hours."
                    placeholderTextColor="#8A837A"
                    value={reviewReason}
                    onChangeText={setReviewReason}
                    multiline
                    maxLength={500}
                    textAlignVertical="top"
                    autoCorrect
                  />
                  <Text style={styles.counter}>{reviewReason.length}/500</Text>
                  <View style={styles.actions}>
                    <TouchableOpacity
                      style={[styles.primary, styles.actionButton, (busy !== '' || reviewReason.trim().length < 5) && styles.disabled]}
                      disabled={busy !== '' || reviewReason.trim().length < 5}
                      onPress={() => reviewSalon(salon.id, 'reject', reviewReason)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryText}>{busy === salon.id ? 'Sending…' : 'Send request'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondary, styles.actionButton]}
                      disabled={busy !== ''}
                      onPress={() => { setReviewTarget(null); setReviewReason(''); setError(''); }}
                      accessibilityRole="button"
                    >
                      <Text style={styles.secondaryText}>Keep reviewing</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.actions}>
                  <TouchableOpacity
                    style={[styles.primary, styles.actionButton, busy !== '' && styles.disabled]}
                    disabled={busy !== ''}
                    onPress={() => reviewSalon(salon.id, 'approve')}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryText}>{busy === salon.id ? 'Saving…' : 'Approve'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondary, styles.actionButton, busy !== '' && styles.disabled]}
                    disabled={busy !== ''}
                    onPress={() => { setReviewTarget(salon.id); setReviewReason(''); setError(''); }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.secondaryText}>Request changes</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ))}
        </View>

        <View style={styles.section} onLayout={markSection('support')}>
          <Text style={styles.sectionTitle}>Support requests · {data.support_requests.length}</Text>
          <Text style={styles.help}>Reply by email from the support inbox, then mark the request resolved here.</Text>
          {!loading && data.support_requests.length === 0 ? <Text style={styles.help}>No open support requests.</Text> : null}
          {data.support_requests.map((item) => (
            <View key={item.id} style={styles.card}>
              <Text style={styles.cardTitle}>{item.category_label || item.category}</Text>
              <Text style={styles.help}>{item.name} · {item.email}</Text>
              {item.booking_reference ? <Text style={styles.help}>Booking {item.booking_reference}</Text> : null}
              <Text style={styles.help}>{item.message}</Text>
              <TouchableOpacity
                style={[styles.primary, busy !== '' && styles.disabled]}
                disabled={busy !== ''}
                onPress={() => resolveSupport(item.id)}
              >
                <Text style={styles.primaryText}>{busy === item.id ? 'Saving…' : 'Mark resolved'}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        <View style={styles.section} onLayout={markSection('refunds')}>
          <Text style={styles.sectionTitle}>Refunds to review · {data.refunds_due.length}</Text>
          <Text style={styles.help}>Process the refund in Razorpay first, then record its refund reference here.</Text>
          {!loading && data.refunds_due.length === 0 ? <Text style={styles.help}>No refunds are awaiting review.</Text> : null}
          {data.refunds_due.map((refund) => (
            <View key={refund.id} style={styles.card}>
              <Text style={styles.cardTitle}>{refund.salon_name || 'Salon'} · ₹{refund.amount_inr}</Text>
              <Text style={styles.help}>{refund.customer_name} · {refund.customer_phone}</Text>
              <Text style={styles.help}>Booking {refund.reference}</Text>
              {refund.razorpay_payment_link_id ? (
                <Text style={styles.help}>Payment link {refund.razorpay_payment_link_id}</Text>
              ) : null}
              <TextInput
                style={styles.input}
                placeholder="Refund reference"
                placeholderTextColor="#8A837A"
                value={refundReferences[refund.id] || ''}
                onChangeText={(value) => setRefundReferences((current) => ({ ...current, [refund.id]: value }))}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={[styles.primary, (busy !== '' || !refundReferences[refund.id]?.trim()) && styles.disabled]}
                disabled={busy !== '' || !refundReferences[refund.id]?.trim()}
                onPress={() => completeRefund(refund)}
                accessibilityRole="button"
              >
                <Text style={styles.primaryText}>{busy === refund.id ? 'Saving…' : 'Record refund completed'}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { padding: 20, paddingTop: 8, paddingBottom: 40, gap: 16 },
  lede: { color: '#5E5952', fontFamily: font.regular, lineHeight: 21 },
  statusStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusChip: { minWidth: 88, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: '#E8E0D3' },
  statusOk: { backgroundColor: '#D5E6D8' },
  statusWarn: { backgroundColor: '#F4E0C8' },
  statusDown: { backgroundColor: '#F3D6D0' },
  statusLabel: { color: '#5E5952', fontFamily: font.medium, fontSize: 11 },
  statusValue: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16, marginTop: 2 },
  toolRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reportsBtn: { flexGrow: 1, minWidth: 120, backgroundColor: '#1E2C26', borderRadius: 18, minHeight: 50, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  reportsBtnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 15 },
  secondaryTool: { flexGrow: 1, minWidth: 96, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, minHeight: 50, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  secondaryToolText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  overview: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 22, padding: 16, gap: 10 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  metricCard: { width: '48%', minHeight: 82, borderRadius: 16, padding: 12, justifyContent: 'space-between' },
  metricMint: { backgroundColor: '#D5E6D8' },
  metricCopper: { backgroundColor: '#F4E0C8' },
  metricNeutral: { backgroundColor: '#F7F4EE' },
  metricTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metricBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  metricValue: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 22 },
  metricLabel: { color: '#1E2C26', fontFamily: font.medium, fontSize: 12, marginTop: 6 },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 10 },
  signOutText: { color: '#1E2C26', fontFamily: font.semibold },
  section: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 22, padding: 18, gap: 10 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 19 },
  help: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  input: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 15, paddingHorizontal: 14, minHeight: 50, color: '#1E2C26', fontFamily: font.regular, fontSize: 15 },
  primary: { backgroundColor: '#1E2C26', borderRadius: 17, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: '#D5E6D8', borderRadius: 17, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  inviteCard: { backgroundColor: '#F7F4EE', borderRadius: 18, padding: 15, gap: 8, borderWidth: 1, borderColor: '#E8E0D3' },
  inviteCode: { color: '#1E2C26', fontFamily: font.bold, fontSize: 20, letterSpacing: 1 },
  card: { backgroundColor: '#F7F4EE', borderRadius: 18, padding: 15, gap: 8, borderWidth: 1, borderColor: '#E8E0D3' },
  cardTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
  reviewBox: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 16, padding: 12, gap: 6 },
  reviewInput: { minHeight: 92, marginBottom: 0 },
  counter: { alignSelf: 'flex-end', color: '#5E5952', fontFamily: font.regular, fontSize: 12 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  actionButton: { flexGrow: 1 },
  disabled: { opacity: 0.5 },
  spinner: { marginVertical: 8 },
});
