import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenHeader } from '../../../lib/screenHeader';
import { api, bearer } from '../../../lib/api';
import { clearSecret } from '../../../lib/session';
import { font } from '../../../lib/theme';
import { useLocale } from '../../../lib/i18n';
import { Banner } from '../../../components/Banner';
import { LanguageSwitcher } from '../../../components/LanguageSwitcher';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { inr } from '../../../lib/ownerDesk';

type LiveStatus = 'open' | 'busy' | 'closed';

type QueueEntry = {
  id: string;
  status: 'waiting' | 'in_service' | 'done' | 'cancelled' | 'no_show';
  source: string;
  customer_name: string;
  customer_phone?: string;
  service_name: string;
  price_inr: number;
  duration_min: number;
  prompt_done?: boolean;
  payment_status?: string | null;
  booking_id?: string | null;
};

type Service = { id: string; name: string; price_inr: number; duration_min: number };

type QueuePayload = {
  salon: {
    id: string;
    name: string;
    live_status: LiveStatus;
    is_active: boolean;
    default_service_id?: string | null;
    services: Service[];
  };
  wait: {
    wait_min: number;
    people_ahead: number;
    label?: string;
    accept_joins?: boolean;
  };
  entries: QueueEntry[];
  needs_payment: QueueEntry[];
  automation?: { no_shows?: number; leave_now?: number; warnings?: number };
};

const POLL_MS = 12000;

/**
 * Today = live queue for a small salon.
 * Waiting → Start. In service → Done. Optional Got money after Done.
 */
export default function OwnerDeskToday() {
  const router = useRouter();
  const { t } = useLocale();
  const [data, setData] = useState<QueuePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [walkOpen, setWalkOpen] = useState(false);
  const request = useRef(0);
  const lastAutoNotice = useRef(0);
  useScreenHeader({ headerShown: false, title: 'Today', headerTitle: 'Today' });

  const load = useCallback(async () => {
    const ticket = ++request.current;
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api<QueuePayload>('/api/owner/queue', { headers });
    if (ticket !== request.current) return;
    if (res.status === 401) {
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error || 'Could not load the queue');
      setLoading(false);
      return;
    }
    setError('');
    setData(res.data);
    const autoCount = Number(res.data.automation?.no_shows || 0);
    if (autoCount > 0 && Date.now() - lastAutoNotice.current > 8_000) {
      lastAutoNotice.current = Date.now();
      setNotice(autoCount === 1 ? t('owner.autoNoShowOne') : t('owner.autoNoShowMany', { n: autoCount }));
    }
    setLoading(false);
  }, [router, t]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
      const timer = setInterval(() => { void load(); }, POLL_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 2500);
    return () => clearTimeout(t);
  }, [notice]);

  const logout = async () => {
    await clearSecret('owner_token');
    router.replace('/owner/login');
  };

  const act = async (path: string, okMessage: string, id?: string) => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    setBusyId(id || path);
    setError('');
    const res = await api(path, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${id || path}-${Date.now()}`,
      },
      body: '{}',
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Something went wrong');
      return;
    }
    setNotice(okMessage);
    await load();
  };

  const setStatus = async (live_status: LiveStatus) => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    setBusyId(`status:${live_status}`);
    const res = await api('/api/owner/salon/live-status', {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ live_status }),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Could not update status');
      return;
    }
    setNotice(
      live_status === 'open'
        ? t('owner.openNotice')
        : live_status === 'busy'
          ? t('owner.busyNotice')
          : t('owner.closedNotice'),
    );
    await load();
  };

  const addWalkIn = async (serviceId: string) => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    setBusyId(`walk:${serviceId}`);
    const res = await api('/api/owner/queue/walk-in', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': `walk-${Date.now()}`,
      },
      body: JSON.stringify({ service_id: serviceId }),
    });
    setBusyId('');
    setWalkOpen(false);
    if (!res.ok) {
      setError(res.error || 'Could not add walk-in');
      return;
    }
    setNotice(t('owner.walkAdded'));
    await load();
  };

  const salon = data?.salon;
  const entries = data?.entries || [];
  const needsPay = data?.needs_payment || [];
  const liveStatus = (salon?.live_status || 'closed') as LiveStatus;
  const services = salon?.services || [];
  const defaultServiceId = salon?.default_service_id || services[0]?.id;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        contentContainerStyle={styles.pageContent}
      >
        <ScreenHeader
          padded={false}
          showBack={false}
          markSize={30}
          kicker={t('owner.kicker')}
          title={salon?.name || 'Your salon'}
          subtitle={data?.wait ? `${data.wait.wait_min} min · ${data.wait.people_ahead} ahead` : undefined}
          right={(
            <View style={styles.headerRight}>
              <LanguageSwitcher />
              <View style={styles.profileAnchor}>
                <TouchableOpacity
                  style={styles.round}
                  onPress={() => setProfileMenuOpen((open) => !open)}
                  accessibilityRole="button"
                  accessibilityLabel={t('owner.account')}
                >
                  <Ionicons name="person-circle-outline" size={22} color="#1E2C26" />
                </TouchableOpacity>
                {profileMenuOpen ? (
                  <View style={styles.profileMenu}>
                    <TouchableOpacity
                      style={styles.profileMenuAction}
                      onPress={() => { setProfileMenuOpen(false); router.push('/owner/salon'); }}
                      accessibilityRole="button"
                      accessibilityLabel={salon?.name ? t('owner.settings') : 'Add your salon'}
                    >
                      <Ionicons name="settings-outline" size={18} color="#1E2C26" />
                      <Text style={styles.profileMenuText}>{salon?.name ? t('owner.settings') : 'Add your salon'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.profileMenuAction}
                      onPress={() => { setProfileMenuOpen(false); router.replace('/'); }}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.customerApp')}
                    >
                      <Ionicons name="compass-outline" size={18} color="#1E2C26" />
                      <Text style={styles.profileMenuText}>{t('owner.customerApp')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.profileMenuAction}
                      onPress={() => { setProfileMenuOpen(false); void logout(); }}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.signOut')}
                    >
                      <Ionicons name="log-out-outline" size={18} color="#9C4034" />
                      <Text style={styles.profileMenuTextDanger}>{t('owner.signOut')}</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            </View>
          )}
        />

        <Banner message={error} />
        <Banner message={notice} tone="success" />

        {!loading && !salon?.id ? (
          <TouchableOpacity style={styles.emptyHero} onPress={() => router.push('/owner/salon')} accessibilityRole="button">
            <Text style={styles.emptyHeroTitle}>Add your salon</Text>
            <Text style={styles.emptyHeroBody}>Name, place, chairs, hours, and prices — then open the queue.</Text>
            <Text style={styles.emptyHeroCta}>Open salon settings</Text>
          </TouchableOpacity>
        ) : null}

        {salon?.id ? (
          <View style={styles.statusRow}>
            {([
              { id: 'open' as const, label: t('owner.open'), a11y: t('owner.setOpen') },
              { id: 'busy' as const, label: t('owner.busy'), a11y: t('owner.setBusy') },
              { id: 'closed' as const, label: t('owner.closed'), a11y: t('owner.setClosed') },
            ]).map((item) => {
              const on = liveStatus === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.statusChip, on && styles.statusChipOn, item.id === 'busy' && on && styles.statusBusy, item.id === 'closed' && on && styles.statusClosed]}
                  onPress={() => setStatus(item.id)}
                  disabled={Boolean(busyId)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={item.a11y}
                >
                  <Text style={[styles.statusChipText, on && styles.statusChipTextOn]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 28 }} /> : null}

        {!loading && salon?.id && entries.length === 0 && needsPay.length === 0 ? (
          <View style={styles.emptyHero}>
            <Ionicons name="cut-outline" size={42} color="#8A837A" />
            <Text style={styles.emptyHeroTitle}>No one waiting</Text>
            <Text style={styles.emptyHeroBody}>
              {liveStatus === 'closed'
                ? t('owner.emptyClosed')
                : liveStatus === 'busy'
                  ? t('owner.emptyBusy')
                  : t('owner.emptyOpen')}
            </Text>
          </View>
        ) : null}

        {entries.map((entry) => {
          const primaryKey = entry.status === 'waiting' ? 'start' : entry.status === 'in_service' ? 'done' : '';
          const primaryLabel = primaryKey === 'start' ? t('owner.start') : primaryKey === 'done' ? t('owner.done') : '';
          const amount = inr(entry.price_inr);
          return (
            <View key={entry.id} style={[styles.card, entry.status === 'in_service' && styles.cardActive, entry.prompt_done && styles.cardWarn]}>
              <View style={styles.cardTop}>
                <Text style={styles.cardLabel}>
                  {entry.status === 'waiting' ? t('owner.waiting') : entry.status === 'in_service' ? t('owner.inChair') : entry.status}
                </Text>
                <Text style={styles.cardPrice}>{amount}</Text>
              </View>
              <Text style={styles.cardName}>{entry.customer_name}</Text>
              <Text style={styles.cardService} numberOfLines={2}>
                {entry.source === 'walk_in' ? `${t('owner.walkIn')} · ` : entry.source === 'appointment' ? 'Booked · ' : ''}
                {entry.service_name || 'Service'} · {entry.duration_min} min
              </Text>
              {entry.prompt_done ? (
                <View style={styles.promptBox}>
                  <Text style={styles.promptText}>Is this customer done?</Text>
                  <View style={styles.promptActions}>
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() => act(`/api/owner/queue/${entry.id}/extend`, 'Added 5 minutes', entry.id)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.extend')}
                    >
                      <Text style={styles.secondaryBtnText}>{t('owner.extend')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => act(`/api/owner/queue/${entry.id}/done`, 'Visit finished', entry.id)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.done')}
                    >
                      <Text style={styles.primaryBtnText}>{busyId === entry.id ? '…' : t('owner.done')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.cardActions}>
                  {primaryKey ? (
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => act(
                        `/api/owner/queue/${entry.id}/${primaryKey}`,
                        primaryKey === 'start' ? 'Started' : 'Visit finished',
                        entry.id,
                      )}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={primaryLabel}
                    >
                      <Text style={styles.primaryBtnText}>{busyId === entry.id ? '…' : primaryLabel}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {entry.status === 'waiting' ? (
                    <TouchableOpacity
                      style={styles.ghostBtn}
                      onPress={() => act(`/api/owner/queue/${entry.id}/no-show`, 'Marked didn’t come', entry.id)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.didntCome')}
                    >
                      <Text style={styles.ghostBtnText}>{t('owner.didntCome')}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              )}
            </View>
          );
        })}

        {needsPay.length ? (
          <View style={styles.paySection}>
            <Text style={styles.sectionTitle}>{t('owner.collect')}</Text>
            {needsPay.map((entry) => (
              <View key={`pay-${entry.id}`} style={[styles.card, styles.cardPay]}>
                <Text style={styles.cardName}>{entry.customer_name}</Text>
                <Text style={styles.cardService}>{entry.service_name} · {inr(entry.price_inr)}</Text>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => act(`/api/owner/queue/${entry.id}/collect`, 'Money recorded', entry.id)}
                  disabled={Boolean(busyId)}
                  accessibilityRole="button"
                  accessibilityLabel={t('owner.gotMoney', { price: entry.price_inr })}
                >
                  <Text style={styles.primaryBtnText}>
                    {busyId === entry.id ? '…' : t('owner.gotMoney', { price: entry.price_inr })}
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>

      {salon?.id && liveStatus !== 'closed' ? (
        <View style={styles.fabBar}>
          <TouchableOpacity
            style={styles.fab}
            onPress={() => {
              if (services.length <= 1 && defaultServiceId) {
                void addWalkIn(defaultServiceId);
                return;
              }
              setWalkOpen(true);
            }}
            disabled={Boolean(busyId)}
            accessibilityRole="button"
            accessibilityLabel={t('owner.walkIn')}
          >
            <Ionicons name="add" size={22} color="#F7F1E8" />
            <Text style={styles.fabText}>{t('owner.walkIn')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Modal visible={walkOpen} transparent animationType="slide" onRequestClose={() => setWalkOpen(false)}>
        <View style={styles.sheetBg}>
          <Pressable style={styles.sheetBackdrop} onPress={() => setWalkOpen(false)} />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{t('owner.walkSheet')}</Text>
            <Text style={styles.sheetHint}>{t('owner.walkHint')}</Text>
            {services.map((service) => (
              <TouchableOpacity
                key={service.id}
                style={[styles.serviceRow, service.id === defaultServiceId && styles.serviceRowOn]}
                onPress={() => addWalkIn(service.id)}
                disabled={Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel={service.name}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.serviceName}>{service.name}</Text>
                  <Text style={styles.serviceMeta}>{service.duration_min} min · {inr(service.price_inr)}</Text>
                </View>
                {service.id === defaultServiceId ? <Text style={styles.defaultTag}>{t('owner.usual')}</Text> : null}
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.sheetCancel} onPress={() => setWalkOpen(false)} accessibilityRole="button" accessibilityLabel={t('owner.cancel')}>
              <Text style={styles.sheetCancelText}>{t('owner.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  pageContent: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: 16, paddingBottom: 110 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  profileAnchor: { position: 'relative', zIndex: 20 },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', alignItems: 'center', justifyContent: 'center' },
  profileMenu: {
    position: 'absolute',
    top: 48,
    right: 0,
    width: 210,
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingVertical: 6,
    shadowColor: '#1E2C26',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  profileMenuAction: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  profileMenuText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  profileMenuTextDanger: { color: '#9C4034', fontFamily: font.semibold, fontSize: 14 },
  statusRow: { flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 8 },
  statusChip: {
    flex: 1,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusChipOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  statusBusy: { backgroundColor: '#9A5724', borderColor: '#9A5724' },
  statusClosed: { backgroundColor: '#5E5952', borderColor: '#5E5952' },
  statusChipText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  statusChipTextOn: { color: '#F7F1E8' },
  emptyHero: { marginTop: 28, alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  emptyHeroTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 20 },
  emptyHeroBody: { color: '#5E5952', fontFamily: font.regular, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  emptyHeroCta: { marginTop: 8, color: '#1E2C26', fontFamily: font.semibold },
  card: {
    marginTop: 12,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E8E0D3',
    borderRadius: 22,
    padding: 16,
    gap: 6,
  },
  cardActive: { borderColor: '#1E2C26', backgroundColor: '#F3F7F3' },
  cardWarn: { borderColor: '#9A5724', backgroundColor: '#FBF3EA' },
  cardPay: { backgroundColor: '#F7F4EE' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardLabel: { color: '#9A5724', fontFamily: font.bold, fontSize: 12, letterSpacing: 1 },
  cardPrice: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 18 },
  cardName: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 24, letterSpacing: -0.4 },
  cardService: { color: '#5E5952', fontFamily: font.medium, fontSize: 14, lineHeight: 20 },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  primaryBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 18,
    backgroundColor: '#1E2C26',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  primaryBtnText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 17 },
  secondaryBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 18,
    backgroundColor: '#D5E6D8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
  ghostBtn: {
    minHeight: 52,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: { color: '#5E5952', fontFamily: font.semibold },
  promptBox: { marginTop: 10, gap: 10 },
  promptText: { color: '#9A5724', fontFamily: font.semibold, fontSize: 15 },
  promptActions: { flexDirection: 'row', gap: 8 },
  paySection: { marginTop: 18, gap: 4 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17, marginBottom: 4 },
  fabBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    alignItems: 'center',
  },
  fab: {
    minHeight: 56,
    minWidth: 180,
    paddingHorizontal: 22,
    borderRadius: 20,
    backgroundColor: '#1E2C26',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  fabText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 17 },
  sheetBg: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(30,44,38,0.35)' },
  sheetBackdrop: { flex: 1 },
  sheet: {
    backgroundColor: '#F7F1E8',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
    gap: 8,
  },
  sheetTitle: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 22 },
  sheetHint: { color: '#5E5952', fontFamily: font.regular, marginBottom: 8 },
  serviceRow: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    backgroundColor: '#FFFEFB',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  serviceRowOn: { borderColor: '#1E2C26', backgroundColor: '#D5E6D8' },
  serviceName: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
  serviceMeta: { color: '#5E5952', fontFamily: font.medium, fontSize: 13, marginTop: 2 },
  defaultTag: { color: '#9A5724', fontFamily: font.bold, fontSize: 12 },
  sheetCancel: { marginTop: 8, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  sheetCancelText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 15 },
});
