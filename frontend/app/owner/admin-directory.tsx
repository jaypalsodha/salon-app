import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

type DirectoryType = 'salons' | 'owners' | 'customers';
type SalonStatus = 'live' | 'pending';

type DirectoryItem = {
  id: string;
  name?: string;
  area?: string;
  address?: string;
  status?: string;
  is_active?: boolean;
  owner_name?: string | null;
  owner_email?: string | null;
  email?: string | null;
  phone?: string | null;
  account_type?: string;
  created_at?: string | null;
};

type DirectoryResponse = {
  items: DirectoryItem[];
  total: number;
  offset: number;
  limit: number;
};

const PAGE_SIZE = 50;

function createdLabel(value?: string | null) {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function displayStatus(item: DirectoryItem) {
  if (item.is_active || item.status === 'live') return 'Live';
  const status = (item.status || 'inactive').replaceAll('_', ' ');
  if (status === 'pending') return 'Awaiting review';
  if (status === 'rejected') return 'Changes requested';
  return status.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function AdminDirectory() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string; status?: string }>();
  const directoryType: DirectoryType | null = ['salons', 'owners', 'customers'].includes(params.type || '')
    ? params.type as DirectoryType
    : null;
  const salonStatus: SalonStatus | undefined = params.status === 'live' || params.status === 'pending'
    ? params.status
    : undefined;
  const title = directoryType === 'salons'
    ? salonStatus === 'live' ? 'Live salons' : salonStatus === 'pending' ? 'Awaiting review' : 'Salon profiles'
    : directoryType === 'owners' ? 'Owner & admin accounts' : 'Customer email accounts';
  const [data, setData] = useState<DirectoryResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  useScreenHeader({ headerShown: false, title, headerTitle: title });

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedSearch, directoryType, salonStatus]);

  const load = useCallback(async (pageOffset: number) => {
    if (!directoryType) {
      setError('This admin directory is unavailable.');
      setLoading(false);
      return;
    }
    setLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const query = new URLSearchParams({ offset: String(pageOffset), limit: String(PAGE_SIZE) });
    if (directoryType === 'salons' && salonStatus) query.set('status', salonStatus);
    if (debouncedSearch) query.set('q', debouncedSearch);
    const res = await api<DirectoryResponse>(`/api/admin/directory/${directoryType}?${query.toString()}`, { headers });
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
    if (!Array.isArray(res.data?.items) || !Number.isInteger(res.data.total) || !Number.isInteger(res.data.limit)) {
      setError('The directory response was incomplete. Refresh and try again.');
      setLoading(false);
      return;
    }
    setError('');
    setData(res.data);
    setLoading(false);
  }, [debouncedSearch, directoryType, router, salonStatus]);

  useFocusEffect(useCallback(() => {
    load(offset);
  }, [load, offset]));

  const refresh = async () => {
    setRefreshing(true);
    await load(offset);
    setRefreshing(false);
  };

  const firstRecord = data && data.total > 0 ? offset + 1 : 0;
  const lastRecord = data ? Math.min(offset + data.items.length, data.total) : 0;

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON ADMIN"
        title={title}
        backLabel="Back to admin dashboard"
        fallback="/owner/admin"
        markSize={34}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        <Text style={styles.lede}>
          {directoryType === 'salons'
            ? 'Salon listing, location, owner contact, and review status. Tap a salon for detail.'
            : 'Accounts with an email address on file. Phone-only customer accounts are not included.'}
        </Text>
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={18} color="#5E5952" />
          <TextInput
            style={styles.searchInput}
            placeholder={directoryType === 'salons' ? 'Search name, area, or address' : 'Search name or email'}
            placeholderTextColor="#8A837A"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search directory"
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#8A837A" />
            </TouchableOpacity>
          ) : null}
        </View>
        <Banner message={error} />

        <View style={styles.listHeader}>
          <Text style={styles.count}>{data ? `${data.total.toLocaleString('en-IN')} records` : 'Directory'}</Text>
          {data && data.total > 0 ? <Text style={styles.range}>{firstRecord}–{lastRecord}</Text> : null}
        </View>

        {loading && !data ? <ActivityIndicator color="#1E2C26" style={styles.spinner} /> : null}
        {!loading && data?.items.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="folder-open-outline" size={26} color="#6B766E" />
            <Text style={styles.emptyTitle}>No records found</Text>
          </View>
        ) : null}
        {data?.items.map((item) => {
          const body = (
            <>
              <View style={styles.cardHeading}>
                <Text style={styles.cardTitle}>{item.name?.trim() || 'Name not provided'}</Text>
                {directoryType === 'salons' ? (
                  <View style={[styles.badge, item.is_active ? styles.badgeLive : styles.badgeMuted]}>
                    <Text style={styles.badgeText}>{displayStatus(item)}</Text>
                  </View>
                ) : null}
              </View>
              {directoryType === 'salons' ? (
                <>
                  <Text style={styles.detail}>{[item.area, item.address].filter(Boolean).join(' · ') || 'Location unavailable'}</Text>
                  <Text selectable style={styles.detail}>Owner: {item.owner_name || item.owner_email || 'Not linked'}</Text>
                  {item.owner_name && item.owner_email ? <Text selectable style={styles.detail}>{item.owner_email}</Text> : null}
                </>
              ) : (
                <>
                  {item.account_type ? <Text style={styles.accountType}>{item.account_type}</Text> : null}
                  <Text selectable style={styles.detail}>{item.email || 'Email unavailable'}</Text>
                  {item.phone ? <Text selectable style={styles.detail}>Phone: {item.phone}</Text> : null}
                </>
              )}
              <Text style={styles.date}>Joined {createdLabel(item.created_at)}</Text>
            </>
          );
          if (directoryType === 'salons') {
            return (
              <TouchableOpacity
                key={item.id}
                style={styles.card}
                onPress={() => router.push({ pathname: '/owner/admin-salon', params: { id: item.id } })}
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.name || 'salon'} detail`}
              >
                {body}
              </TouchableOpacity>
            );
          }
          return <View key={item.id} style={styles.card}>{body}</View>;
        })}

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
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 16, paddingHorizontal: 12, minHeight: 48 },
  searchInput: { flex: 1, color: '#1E2C26', fontFamily: font.regular, fontSize: 15, minHeight: 44 },
  listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  count: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17 },
  range: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  spinner: { marginVertical: 20 },
  empty: { alignItems: 'center', padding: 28, gap: 8, backgroundColor: '#FFFEFB', borderRadius: 18 },
  emptyTitle: { color: '#1E2C26', fontFamily: font.semibold },
  card: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, padding: 15, gap: 8 },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  cardTitle: { flex: 1, color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
  badge: { borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5 },
  badgeLive: { backgroundColor: '#D5E6D8' },
  badgeMuted: { backgroundColor: '#F4E0C8' },
  badgeText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 11 },
  accountType: { color: '#9A5724', fontFamily: font.semibold, fontSize: 13 },
  detail: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  date: { color: '#777168', fontFamily: font.regular, fontSize: 12, marginTop: 2 },
  pagination: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 4 },
  pageButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#D5E6D8' },
  pageText: { color: '#1E2C26', fontFamily: font.semibold },
  disabled: { opacity: 0.4 },
});
