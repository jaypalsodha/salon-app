import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

type InviteStatus = 'open' | 'used' | 'expired' | 'revoked' | 'all';

type InviteItem = {
  id: string;
  email: string;
  status: Exclude<InviteStatus, 'all'>;
  created_at?: string | null;
  expires_at?: string | null;
  used_at?: string | null;
  used_by_email?: string | null;
  revoked_at?: string | null;
};

type InviteListResponse = {
  items: InviteItem[];
  total: number;
  offset: number;
  limit: number;
};

type NewInvite = { id?: string | null; code: string; email: string; expires_at: string };

const FILTERS: { key: InviteStatus; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'used', label: 'Used' },
  { key: 'expired', label: 'Expired' },
  { key: 'revoked', label: 'Revoked' },
];

function whenLabel(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function AdminInvites() {
  const router = useRouter();
  const [status, setStatus] = useState<InviteStatus>('all');
  const [data, setData] = useState<InviteListResponse | null>(null);
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState<NewInvite | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  useScreenHeader({ headerShown: false, title: 'Salon invites', headerTitle: 'Salon invites' });

  const load = useCallback(async () => {
    setLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const query = new URLSearchParams({ status, offset: '0', limit: '100' });
    const res = await api<InviteListResponse>(`/api/admin/invites?${query.toString()}`, { headers });
    if (res.status === 401) {
      await clearSecret('owner_token');
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !Array.isArray(res.data?.items)) {
      setError(res.error || 'Could not load invites');
      setLoading(false);
      return;
    }
    setError('');
    setData(res.data);
    setLoading(false);
  }, [router, status]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const createInvite = async () => {
    if (!email.trim().includes('@')) {
      setError('Enter the salon owner’s email address');
      return;
    }
    setBusy('create');
    setError('');
    setNotice('');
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
    setNotice(`Invite created for ${res.data.email}`);
    await load();
  };

  const revokeInvite = async (item: InviteItem) => {
    setBusy(item.id);
    setError('');
    setNotice('');
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/admin/invites/${item.id}/revoke`, { method: 'POST', headers });
    setBusy('');
    if (!res.ok) {
      setError(res.error || 'Could not revoke invite');
      return;
    }
    setNotice(`Revoked invite for ${item.email}`);
    await load();
  };

  const shareInvite = async () => {
    if (!invite) return;
    await Share.share({
      message: `Spalon salon invitation for ${invite.email}: ${invite.code}. Expires ${new Date(invite.expires_at).toLocaleString()}.`,
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON ADMIN"
        title="Salon invites"
        backLabel="Back to admin dashboard"
        fallback="/owner/admin"
        markSize={34}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        <Text style={styles.lede}>Create one-time email invites, share the code once, and revoke unused invites. Codes are not stored in plain text after creation.</Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Create invite</Text>
          <TextInput
            style={styles.input}
            placeholder="Salon owner email"
            placeholderTextColor="#8A837A"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Salon owner email"
          />
          <TouchableOpacity
            style={[styles.primary, busy === 'create' && styles.disabled]}
            disabled={busy !== ''}
            onPress={createInvite}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>{busy === 'create' ? 'Creating…' : 'Create one-time invite'}</Text>
          </TouchableOpacity>
          {invite ? (
            <View style={styles.inviteCard}>
              <Text style={styles.help}>Send this code to {invite.email} before it expires:</Text>
              <Text selectable style={styles.inviteCode}>{invite.code}</Text>
              <Text style={styles.help}>Expires {whenLabel(invite.expires_at)}</Text>
              <TouchableOpacity style={styles.secondary} onPress={shareInvite} accessibilityRole="button">
                <Text style={styles.secondaryText}>Share invitation</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        <Banner message={error} />
        <Banner message={notice} tone="success" />

        <View style={styles.filters}>
          {FILTERS.map((filter) => (
            <TouchableOpacity
              key={filter.key}
              style={[styles.chip, status === filter.key && styles.chipOn]}
              onPress={() => setStatus(filter.key)}
              accessibilityRole="button"
              accessibilityLabel={`Filter ${filter.label}`}
            >
              <Text style={[styles.chipText, status === filter.key && styles.chipTextOn]}>{filter.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.listHeader}>
          <Text style={styles.count}>{data ? `${data.total.toLocaleString('en-IN')} invites` : 'Invites'}</Text>
        </View>
        {loading && !data ? <ActivityIndicator color="#1E2C26" /> : null}
        {!loading && data?.items.length === 0 ? <Text style={styles.help}>No invites in this filter.</Text> : null}
        {data?.items.map((item) => (
          <View key={item.id} style={styles.card}>
            <View style={styles.cardHeading}>
              <Text selectable style={styles.cardTitle}>{item.email}</Text>
              <View style={[styles.badge, item.status === 'open' ? styles.badgeLive : styles.badgeMuted]}>
                <Text style={styles.badgeText}>{item.status}</Text>
              </View>
            </View>
            <Text style={styles.help}>Created {whenLabel(item.created_at)}</Text>
            <Text style={styles.help}>Expires {whenLabel(item.expires_at)}</Text>
            {item.used_at ? <Text style={styles.help}>Used {whenLabel(item.used_at)}{item.used_by_email ? ` · ${item.used_by_email}` : ''}</Text> : null}
            {item.revoked_at ? <Text style={styles.help}>Revoked {whenLabel(item.revoked_at)}</Text> : null}
            {item.status === 'open' ? (
              <TouchableOpacity
                style={[styles.secondary, busy === item.id && styles.disabled]}
                disabled={busy !== ''}
                onPress={() => revokeInvite(item)}
                accessibilityRole="button"
                accessibilityLabel={`Revoke invite for ${item.email}`}
              >
                <Text style={styles.secondaryText}>{busy === item.id ? 'Revoking…' : 'Revoke'}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { padding: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },
  lede: { color: '#5E5952', fontFamily: font.regular, lineHeight: 21 },
  section: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 22, padding: 16, gap: 10 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 18 },
  input: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 15, paddingHorizontal: 14, minHeight: 50, color: '#1E2C26', fontFamily: font.regular, fontSize: 15 },
  primary: { backgroundColor: '#1E2C26', borderRadius: 17, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: '#D5E6D8', borderRadius: 17, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, marginTop: 4 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  inviteCard: { backgroundColor: '#F7F4EE', borderRadius: 18, padding: 15, gap: 8, borderWidth: 1, borderColor: '#E8E0D3' },
  inviteCode: { color: '#1E2C26', fontFamily: font.bold, fontSize: 20, letterSpacing: 1 },
  help: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 16, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  chipOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  chipTextOn: { color: '#F7F1E8' },
  listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17 },
  card: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, padding: 15, gap: 6 },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  cardTitle: { flex: 1, color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  badge: { borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5 },
  badgeLive: { backgroundColor: '#D5E6D8' },
  badgeMuted: { backgroundColor: '#F4E0C8' },
  badgeText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 11, textTransform: 'capitalize' },
  disabled: { opacity: 0.5 },
});
