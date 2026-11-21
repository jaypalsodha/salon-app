import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

type AuditItem = {
  id: string;
  action: string;
  entity_type?: string;
  entity_id?: string | null;
  summary: string;
  detail?: Record<string, unknown>;
  actor_email?: string | null;
  created_at?: string | null;
};

type AuditResponse = {
  items: AuditItem[];
  total: number;
  offset: number;
  limit: number;
};

const PAGE_SIZE = 50;

const ACTION_FILTERS = [
  { key: '', label: 'All' },
  { key: 'invite.create', label: 'Invites' },
  { key: 'salon.approve', label: 'Approvals' },
  { key: 'salon.request_changes', label: 'Changes' },
  { key: 'support.resolve', label: 'Support' },
  { key: 'refund.complete', label: 'Refunds' },
];

function whenLabel(value?: string | null) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminAudit() {
  const router = useRouter();
  const [action, setAction] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Admin audit', headerTitle: 'Admin audit' });

  const load = useCallback(async (pageOffset: number) => {
    setLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const query = new URLSearchParams({ offset: String(pageOffset), limit: String(PAGE_SIZE) });
    if (action) query.set('action', action);
    const res = await api<AuditResponse>(`/api/admin/audit?${query.toString()}`, { headers });
    if (res.status === 401) {
      await clearSecret('owner_token');
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !Array.isArray(res.data?.items)) {
      setError(res.error || 'Could not load audit log');
      setLoading(false);
      return;
    }
    setError('');
    setData(res.data);
    setLoading(false);
  }, [action, router]);

  useFocusEffect(useCallback(() => {
    load(offset);
  }, [load, offset]));

  const changeFilter = (next: string) => {
    setAction(next);
    setOffset(0);
  };

  const firstRecord = data && data.total > 0 ? offset + 1 : 0;
  const lastRecord = data ? Math.min(offset + data.items.length, data.total) : 0;

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON ADMIN"
        title="Audit trail"
        backLabel="Back to admin dashboard"
        fallback="/owner/admin"
        markSize={34}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(offset); setRefreshing(false); }} />}
      >
        <Text style={styles.lede}>Sensitive admin actions are logged with actor, time, and a short summary. Newer entries appear first.</Text>

        <View style={styles.filters}>
          {ACTION_FILTERS.map((filter) => (
            <TouchableOpacity
              key={filter.key || 'all'}
              style={[styles.chip, action === filter.key && styles.chipOn]}
              onPress={() => changeFilter(filter.key)}
              accessibilityRole="button"
              accessibilityLabel={`Filter ${filter.label}`}
            >
              <Text style={[styles.chipText, action === filter.key && styles.chipTextOn]}>{filter.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Banner message={error} />
        <View style={styles.listHeader}>
          <Text style={styles.count}>{data ? `${data.total.toLocaleString('en-IN')} events` : 'Audit'}</Text>
          {data && data.total > 0 ? <Text style={styles.range}>{firstRecord}–{lastRecord}</Text> : null}
        </View>

        {loading && !data ? <ActivityIndicator color="#1E2C26" /> : null}
        {!loading && data?.items.length === 0 ? <Text style={styles.help}>No audit events yet.</Text> : null}
        {data?.items.map((item) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.action}>{item.action}</Text>
            <Text style={styles.summary}>{item.summary}</Text>
            <Text style={styles.help}>{whenLabel(item.created_at)} · {item.actor_email || 'Admin'}</Text>
            {item.entity_type ? <Text style={styles.meta}>{item.entity_type}{item.entity_id ? ` · ${item.entity_id}` : ''}</Text> : null}
          </View>
        ))}

        {data && data.total > PAGE_SIZE ? (
          <View style={styles.pagination}>
            <TouchableOpacity
              style={[styles.pageButton, offset === 0 && styles.disabled]}
              disabled={offset === 0 || loading}
              onPress={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              accessibilityRole="button"
            >
              <Ionicons name="chevron-back" size={17} color="#1E2C26" />
              <Text style={styles.pageText}>Previous</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.pageButton, offset + PAGE_SIZE >= data.total && styles.disabled]}
              disabled={offset + PAGE_SIZE >= data.total || loading}
              onPress={() => setOffset(offset + PAGE_SIZE)}
              accessibilityRole="button"
            >
              <Text style={styles.pageText}>Next</Text>
              <Ionicons name="chevron-forward" size={17} color="#1E2C26" />
            </TouchableOpacity>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { padding: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },
  lede: { color: '#5E5952', fontFamily: font.regular, lineHeight: 21 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 16, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  chipOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  chipTextOn: { color: '#F7F1E8' },
  listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17 },
  range: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  help: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  card: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, padding: 15, gap: 6 },
  action: { color: '#9A5724', fontFamily: font.semibold, fontSize: 12, letterSpacing: 0.3 },
  summary: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  meta: { color: '#777168', fontFamily: font.regular, fontSize: 12 },
  pagination: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  pageButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#D5E6D8' },
  pageText: { color: '#1E2C26', fontFamily: font.semibold },
  disabled: { opacity: 0.4 },
});
