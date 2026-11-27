import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator, Modal, Pressable, TextInput, Keyboard, Platform, useWindowDimensions, InputAccessoryView, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenHeader } from '../../../lib/screenHeader';
import { api, bearer } from '../../../lib/api';
import { clearSecret } from '../../../lib/session';
import { clearEntryRole, setEntryRole } from '../../../lib/entryRole';
import { font } from '../../../lib/theme';
import { useLocale } from '../../../lib/i18n';
import { Banner } from '../../../components/Banner';
import { ChipRow } from '../../../components/ChipRow';
import { LanguageSwitcher } from '../../../components/LanguageSwitcher';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { bookingsInIstWeek, buildDayReport, inr, istMonthString, istWeekBounds } from '../../../lib/ownerDesk';
import { BOOKING_DAYS_AHEAD, formatSlot, formatWhen, nextDays } from '../../../lib/time';

function dialablePhone(phone?: string | null): string | null {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  // Walk-in placeholder used when phone was omitted
  if (digits === '9999999999') return null;
  return digits;
}

const COLLECT_AMOUNT_ACCESSORY = 'spalon-collect-amount-done';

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
  reference?: string | null;
  chair_no?: number | null;
  staff_id?: string | null;
  staff_name?: string | null;
  reserved_start_at?: string | null;
  estimated_start_at?: string | null;
};

type Service = { id: string; name: string; price_inr: number; duration_min: number };
type StaffMember = { id: string; name: string; on_leave?: boolean };

type QueuePayload = {
  salon: {
    id: string;
    name: string;
    live_status: LiveStatus;
    is_active: boolean;
    chairs?: number;
    default_service_id?: string | null;
    rating?: number | null;
    review_count?: number;
    services: Service[];
    staff?: StaffMember[];
  };
  wait: {
    wait_min: number;
    people_ahead: number;
    label?: string;
    accept_joins?: boolean;
  };
  entries: QueueEntry[];
  needs_payment: QueueEntry[];
  recent_no_shows?: QueueEntry[];
  automation?: { no_shows?: number; leave_now?: number; warnings?: number };
};

const POLL_MS = 12000;

/** Compact floor strip: lead “Chair N” + quiet seat dots (mine / busy / free). */
function ChairSeatRow({
  chairCount,
  activeChair,
  busyChairs,
  label,
  lead,
}: {
  chairCount: number;
  activeChair?: number | null;
  busyChairs: Set<number>;
  label: string;
  lead: string;
}) {
  const seats = Math.min(20, Math.max(1, chairCount));
  const active = activeChair != null ? Number(activeChair) : null;
  return (
    <View
      style={styles.seatStrip}
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
    >
      <View style={styles.seatStripLead}>
        <Ionicons name="cut-outline" size={12} color="#1E2C26" />
        <Text style={styles.seatStripLeadText} numberOfLines={1}>{lead}</Text>
      </View>
      <View style={styles.seatStripDivider} />
      <View style={styles.seatStripDots}>
        {Array.from({ length: seats }, (_, i) => {
          const n = i + 1;
          const mine = active != null && n === active;
          const busy = !mine && busyChairs.has(n);
          return (
            <View
              key={n}
              style={[
                styles.seatDot,
                mine && styles.seatDotMine,
                busy && styles.seatDotBusy,
                !mine && !busy && styles.seatDotFree,
              ]}
            >
              <Text
                style={[
                  styles.seatDotNum,
                  mine && styles.seatDotNumMine,
                  busy && styles.seatDotNumBusy,
                ]}
              >
                {n}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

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
  const [weekTaken, setWeekTaken] = useState(0);
  const [weekDue, setWeekDue] = useState(0);
  const [weekLoaded, setWeekLoaded] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [walkOpen, setWalkOpen] = useState(false);
  const [walkName, setWalkName] = useState('');
  const [walkPhone, setWalkPhone] = useState('');
  const [walkError, setWalkError] = useState('');
  const [hideRecentNoShows, setHideRecentNoShows] = useState(false);
  const [startEntry, setStartEntry] = useState<QueueEntry | null>(null);
  const [startChair, setStartChair] = useState<number | null>(null);
  const [startStaffId, setStartStaffId] = useState<string | null>(null);
  const [collectEntry, setCollectEntry] = useState<QueueEntry | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changeEntry, setChangeEntry] = useState<QueueEntry | null>(null);
  const [cancelEntry, setCancelEntry] = useState<QueueEntry | null>(null);
  const [moreEntry, setMoreEntry] = useState<QueueEntry | null>(null);
  const [slotDate, setSlotDate] = useState(nextDays()[0].date);
  const [slots, setSlots] = useState<{ start_at: string; state?: string }[]>([]);
  const [pickedSlot, setPickedSlot] = useState<{ start_at: string } | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const bookingDays = nextDays(BOOKING_DAYS_AHEAD + 1);
  const request = useRef(0);
  const lastAutoNotice = useRef(0);
  const amountRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  useScreenHeader({ headerShown: false, title: 'Today', headerTitle: 'Today' });

  useEffect(() => {
    if (!collectEntry && !walkOpen && !passwordOpen) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    // Focus amount after the collect sheet mounts so layout can lift with the keypad.
    const focusTimer = collectEntry
      ? setTimeout(() => amountRef.current?.focus(), 280)
      : null;
    return () => {
      showSub.remove();
      hideSub.remove();
      if (focusTimer) clearTimeout(focusTimer);
      setKeyboardHeight(0);
    };
  }, [collectEntry, walkOpen, passwordOpen]);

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

  const loadWeekMoney = useCallback(async () => {
    const { token, headers } = await bearer('owner_token');
    if (!token) return;
    const weekStartMonth = istWeekBounds().start.slice(0, 7);
    const thisMonth = istMonthString();
    const months = weekStartMonth === thisMonth ? [thisMonth] : [weekStartMonth, thisMonth];
    const chunks = await Promise.all(
      months.map((month) => api<any[]>(`/api/owner/bookings?month=${month}`, { headers })),
    );
    if (chunks.some((res) => !res.ok || !Array.isArray(res.data))) {
      setWeekLoaded(true);
      return;
    }
    const merged = chunks.flatMap((res) => res.data as any[]);
    const weekBookings = bookingsInIstWeek(merged);
    const report = buildDayReport(weekBookings);
    setWeekTaken(report.taken);
    setWeekDue(report.stillDue);
    setWeekLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
      void loadWeekMoney();
      const timer = setInterval(() => { void load(); }, POLL_MS);
      return () => clearInterval(timer);
    }, [load, loadWeekMoney]),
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

  const act = async (path: string, okMessage: string, id?: string, body: Record<string, unknown> = {}) => {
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
      body: JSON.stringify(body),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Something went wrong');
      return;
    }
    setNotice(okMessage);
    await load();
    void loadWeekMoney();
  };

  const availableStaff = (data?.salon?.staff || []).filter((person) => person.id && !person.on_leave);
  const chairCountNow = Math.max(1, Number(data?.salon?.chairs || 1));
  const needsStartSheet = chairCountNow > 1 || availableStaff.length > 0;

  const closeStartSheet = () => {
    setStartEntry(null);
    setStartChair(null);
    setStartStaffId(null);
  };

  const requestStart = (entry: QueueEntry) => {
    if (!needsStartSheet) {
      void act(`/api/owner/queue/${entry.id}/start`, 'Started', entry.id, { chair_no: 1 });
      return;
    }
    const free = Array.from({ length: chairCountNow }, (_, i) => i + 1).filter((n) => {
      const busy = new Set(
        (data?.entries || [])
          .filter((row) => row.status === 'in_service' && row.chair_no)
          .map((row) => Number(row.chair_no)),
      );
      return !busy.has(n);
    });
    setStartChair(chairCountNow <= 1 ? 1 : free.length === 1 ? free[0] : null);
    setStartStaffId(availableStaff.length === 1 ? availableStaff[0].id : null);
    setStartEntry(entry);
  };

  const confirmStart = async (overrides?: { chairNo?: number; staffId?: string | null }) => {
    if (!startEntry) return;
    const chairNo = overrides?.chairNo ?? startChair ?? (chairCountNow <= 1 ? 1 : null);
    const staffId = overrides?.staffId !== undefined ? overrides.staffId : startStaffId;
    if (chairCountNow > 1 && !chairNo) {
      setError(t('owner.pickChair'));
      return;
    }
    if (availableStaff.length > 0 && !staffId) {
      setError(t('owner.pickStylist'));
      return;
    }
    const entryId = startEntry.id;
    closeStartSheet();
    await act(`/api/owner/queue/${entryId}/start`, 'Started', entryId, {
      chair_no: chairNo || 1,
      ...(staffId ? { staff_id: staffId } : {}),
    });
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

  const openCollect = (entry: QueueEntry) => {
    setCollectEntry(entry);
    setCollectAmount(String(entry.price_inr ?? 0));
  };

  const confirmCollect = async () => {
    if (!collectEntry) return;
    const parsed = Number(String(collectAmount).replace(/[^\d]/g, ''));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError('Enter a valid amount');
      return;
    }
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    setBusyId(collectEntry.id);
    setError('');
    const res = await api(`/api/owner/queue/${collectEntry.id}/collect`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': `collect-${collectEntry.id}-${Date.now()}`,
      },
      body: JSON.stringify({ amount_inr: parsed }),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Could not record money');
      return;
    }
    setCollectEntry(null);
    setNotice('Money recorded');
    await load();
    void loadWeekMoney();
  };

  const dismissWalkIn = () => {
    Keyboard.dismiss();
    setWalkOpen(false);
    setWalkName('');
    setWalkPhone('');
    setWalkError('');
  };

  const openWalkIn = () => {
    setWalkName('');
    setWalkPhone('');
    setWalkError('');
    setWalkOpen(true);
  };

  const addWalkIn = async (serviceId: string) => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const name = walkName.trim();
    const phone = walkPhone.replace(/\D/g, '');
    if (phone && !/^[6-9]\d{9}$/.test(phone)) {
      setWalkError(t('owner.walkPhoneInvalid'));
      return;
    }
    setWalkError('');
    setBusyId(`walk:${serviceId}`);
    const res = await api('/api/owner/queue/walk-in', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': `walk-${Date.now()}`,
      },
      body: JSON.stringify({
        service_id: serviceId,
        ...(name ? { customer_name: name } : {}),
        ...(phone ? { customer_phone: phone } : {}),
      }),
    });
    setBusyId('');
    Keyboard.dismiss();
    if (!res.ok) {
      setWalkError(res.error || 'Could not add walk-in');
      return;
    }
    dismissWalkIn();
    setNotice(t('owner.walkAdded'));
    await load();
  };

  const changePassword = async () => {
    if (currentPassword.length < 1) {
      setError('Enter your current password');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    setBusyId('password');
    setError('');
    const res = await api('/api/owner/change-password', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Could not change password');
      return;
    }
    setPasswordOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setNotice(t('owner.passwordChanged'));
  };

  const isBookedWaiting = (entry: QueueEntry) => (
    entry.status === 'waiting'
    && entry.source === 'appointment'
    && Boolean(entry.booking_id)
  );

  type MoreAction = 'call' | 'no_show' | 'change_time' | 'cancel_visit';

  const moreActionsFor = (entry: QueueEntry): MoreAction[] => {
    const actions: MoreAction[] = [];
    if (dialablePhone(entry.customer_phone)) actions.push('call');
    if (entry.status === 'waiting') actions.push('no_show');
    if (isBookedWaiting(entry)) {
      actions.push('change_time');
      actions.push('cancel_visit');
    }
    return actions;
  };

  const closeMoreSheet = () => setMoreEntry(null);

  const runMoreAction = (action: MoreAction) => {
    const entry = moreEntry;
    if (!entry) return;
    closeMoreSheet();
    if (action === 'call') {
      const phone = dialablePhone(entry.customer_phone);
      if (phone) void Linking.openURL(`tel:${phone}`);
      return;
    }
    if (action === 'no_show') {
      void act(`/api/owner/queue/${entry.id}/no-show`, 'Marked didn’t come', entry.id);
      return;
    }
    if (action === 'change_time') {
      openChangeTime(entry);
      return;
    }
    if (action === 'cancel_visit') {
      openCancelVisit(entry);
    }
  };

  const openChangeTime = (entry: QueueEntry) => {
    setCancelEntry(null);
    setMoreEntry(null);
    setPickedSlot(null);
    setSlotDate(nextDays()[0].date);
    setSlots([]);
    setChangeEntry(entry);
  };

  const openCancelVisit = (entry: QueueEntry) => {
    setChangeEntry(null);
    setMoreEntry(null);
    setCancelEntry(entry);
  };

  useEffect(() => {
    const salonId = data?.salon?.id;
    if (!changeEntry || !salonId) {
      return;
    }
    let active = true;
    setSlotsLoading(true);
    api<{ start_at: string; state?: string }[]>(`/api/salons/${salonId}/slots?date=${slotDate}`).then((res) => {
      if (!active) return;
      setSlotsLoading(false);
      setSlots(res.ok && Array.isArray(res.data) ? res.data : []);
      if (!res.ok) setError(res.error || 'Could not load times');
    });
    return () => { active = false; };
  }, [changeEntry, slotDate, data?.salon?.id]);

  const confirmChangeTime = async () => {
    if (!changeEntry?.booking_id || !pickedSlot) {
      setError(t('owner.pickNewTime'));
      return;
    }
    const bookingId = changeEntry.booking_id;
    const entryId = changeEntry.id;
    setBusyId(entryId);
    setError('');
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api(`/api/owner/bookings/${bookingId}/reschedule`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_at: pickedSlot.start_at }),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Could not change time');
      return;
    }
    setChangeEntry(null);
    setPickedSlot(null);
    setNotice(t('owner.timeChanged'));
    await load();
  };

  const confirmCancelVisit = async () => {
    if (!cancelEntry?.booking_id) return;
    const bookingId = cancelEntry.booking_id;
    const entryId = cancelEntry.id;
    setBusyId(entryId);
    setError('');
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api(`/api/owner/bookings/${bookingId}/cancel`, {
      method: 'POST',
      headers,
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error || 'Could not cancel visit');
      return;
    }
    setCancelEntry(null);
    setNotice(t('owner.visitCancelled'));
    await load();
  };

  const salon = data?.salon;
  const rawEntries = data?.entries || [];
  // In chair first, then waiting in join order (#1 = next Start).
  const entries = rawEntries.slice().sort((a, b) => {
    const rank = (status: string) => (status === 'in_service' ? 0 : status === 'waiting' ? 1 : 2);
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return 0;
  });
  const waitingOrder = new Map<string, number>();
  entries.filter((row) => row.status === 'waiting').forEach((row, index) => {
    waitingOrder.set(row.id, index + 1);
  });
  const chairCount = Math.max(1, Number(salon?.chairs || 1));
  const busyChairs = new Set(
    entries
      .filter((row) => row.status === 'in_service' && row.chair_no)
      .map((row) => Number(row.chair_no)),
  );
  const freeChairs = Array.from({ length: chairCount }, (_, i) => i + 1).filter((n) => !busyChairs.has(n));
  const needsPay = data?.needs_payment || [];
  const recentNoShows = hideRecentNoShows ? [] : (data?.recent_no_shows || []);
  const walkServiceListMax = Math.max(
    160,
    Math.min(320, windowHeight - keyboardHeight - insets.bottom - 340),
  );
  const liveStatus = (salon?.live_status || 'closed') as LiveStatus;
  const services = salon?.services || [];
  const defaultServiceId = salon?.default_service_id || services[0]?.id;
  const startTitle = availableStaff.length > 0 && chairCount > 1
    ? t('owner.startSheetTitle')
    : availableStaff.length > 0
      ? t('owner.pickStylist')
      : t('owner.pickChair');
  const startHint = startEntry
    ? availableStaff.length > 0
      ? t('owner.pickStylistHint', { name: startEntry.customer_name })
      : t('owner.pickChairHint', { name: startEntry.customer_name })
    : '';
  const canConfirmStart = Boolean(
    startEntry
    && (chairCount <= 1 || startChair)
    && (availableStaff.length === 0 || startStaffId)
    && (chairCount <= 1 || freeChairs.length > 0),
  );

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
              <TouchableOpacity
                style={styles.round}
                onPress={() => setProfileMenuOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.account')}
              >
                <Ionicons name="person-circle-outline" size={22} color="#1E2C26" />
              </TouchableOpacity>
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

        {salon?.id && weekLoaded ? (
          <TouchableOpacity
            style={styles.moneyStrip}
            onPress={() => router.push('/owner/desk/day-close')}
            accessibilityRole="button"
            accessibilityLabel={t('owner.weekMoneyA11y', { taken: inr(weekTaken), due: inr(weekDue) })}
          >
            <View style={styles.moneyStripIcon}>
              <Ionicons name="wallet-outline" size={16} color="#1E2C26" />
            </View>
            <View style={styles.moneyStripCopy}>
              <Text style={styles.moneyStripTitle}>{t('owner.weekMoneyTitle')}</Text>
              <View style={styles.moneyStripTotals}>
                <Text style={styles.moneyStripTaken}>{t('owner.weekTaken', { amount: inr(weekTaken) })}</Text>
                <Text style={styles.moneyStripDot}>·</Text>
                <Text style={[styles.moneyStripDue, weekDue > 0 && styles.moneyStripDueOn]}>
                  {t('owner.weekDue', { amount: inr(weekDue) })}
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#1E2C26" />
          </TouchableOpacity>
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
          const queueNum = entry.status === 'waiting' ? waitingOrder.get(entry.id) : undefined;
          const isNext = queueNum === 1;
          const statusLabel = entry.status === 'waiting' && queueNum
            ? t('owner.queueWaiting', { n: queueNum })
            : entry.status === 'waiting'
              ? t('owner.waiting')
              : entry.status === 'in_service'
                ? t('owner.inChair')
                : entry.status;
          const waitingLabel = isNext
            ? `${t('owner.nextUp')} · ${t('owner.waiting')}`
            : t('owner.waiting');
          return (
            <View
              key={entry.id}
              style={[
                styles.card,
                entry.status === 'waiting' && styles.cardWaiting,
                entry.status === 'in_service' && styles.cardActive,
                isNext && styles.cardNext,
                entry.prompt_done && styles.cardWarn,
              ]}
              accessibilityLabel={statusLabel}
            >
              <View style={styles.cardTop}>
                <View style={styles.cardLabelRow}>
                  {queueNum ? (
                    <View style={[styles.queueBadge, isNext && styles.queueBadgeNext]}>
                      <Text style={[styles.queueBadgeText, isNext && styles.queueBadgeTextNext]}>{t('owner.queueNum', { n: queueNum })}</Text>
                    </View>
                  ) : null}
                  {entry.status === 'in_service' ? (
                    chairCount > 1 ? (
                      <ChairSeatRow
                        chairCount={chairCount}
                        activeChair={entry.chair_no}
                        busyChairs={busyChairs}
                        lead={
                          entry.chair_no
                            ? t('owner.chairN', { n: entry.chair_no })
                            : t('owner.inChair')
                        }
                        label={
                          entry.chair_no
                            ? t('owner.chairInService', { n: entry.chair_no })
                            : t('owner.inChair')
                        }
                      />
                    ) : (
                      <View style={styles.inChairPill}>
                        <Ionicons name="cut-outline" size={12} color="#1E2C26" />
                        <Text style={styles.inChairPillText}>{t('owner.inChair')}</Text>
                      </View>
                    )
                  ) : (
                    <Text style={[styles.cardLabel, isNext && styles.cardLabelNext]}>
                      {entry.status === 'waiting' ? waitingLabel : entry.status}
                    </Text>
                  )}
                </View>
                <Text style={styles.cardPrice}>{amount}</Text>
              </View>
              <Text style={styles.cardName}>{entry.customer_name}</Text>
              {entry.reference ? (
                <Text style={styles.cardRef}>{t('owner.ref', { ref: entry.reference })}</Text>
              ) : null}
              {entry.staff_name ? (
                <Text style={styles.cardRef}>{t('owner.withStylist', { name: entry.staff_name })}</Text>
              ) : null}
              {entry.source === 'appointment' && (entry.reserved_start_at || entry.estimated_start_at) ? (
                <Text style={styles.cardRef}>
                  {t('owner.bookedFor', { when: formatWhen(String(entry.reserved_start_at || entry.estimated_start_at)) })}
                </Text>
              ) : null}
              <Text style={styles.cardService} numberOfLines={2}>
                {entry.source === 'walk_in' ? `${t('owner.walkIn')} · ` : entry.source === 'appointment' ? `${t('owner.booked')} · ` : ''}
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
                      <Ionicons name="time-outline" size={18} color="#1E2C26" />
                      <Text style={styles.secondaryBtnText}>{t('owner.extend')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.doneBtn}
                      onPress={() => act(`/api/owner/queue/${entry.id}/done`, 'Visit finished', entry.id)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.done')}
                    >
                      <Ionicons name="checkmark-circle" size={20} color="#1E2C26" />
                      <Text style={styles.doneBtnText}>{busyId === entry.id ? '…' : t('owner.done')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.cardActions}>
                  {primaryKey === 'start' ? (
                    <TouchableOpacity
                      style={styles.startBtn}
                      onPress={() => requestStart(entry)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={primaryLabel}
                    >
                      <Ionicons name="play" size={16} color="#F7F1E8" />
                      <Text style={styles.startBtnText}>{busyId === entry.id ? '…' : primaryLabel}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {primaryKey === 'done' ? (
                    <TouchableOpacity
                      style={styles.doneBtn}
                      onPress={() => act(`/api/owner/queue/${entry.id}/done`, 'Visit finished', entry.id)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={primaryLabel}
                    >
                      <Ionicons name="checkmark-circle" size={18} color="#1E2C26" />
                      <Text style={styles.doneBtnText}>{busyId === entry.id ? '…' : primaryLabel}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {moreActionsFor(entry).length ? (
                    <TouchableOpacity
                      style={styles.moreBtn}
                      onPress={() => setMoreEntry(entry)}
                      disabled={Boolean(busyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('owner.moreA11y', { name: entry.customer_name })}
                    >
                      <Ionicons name="ellipsis-horizontal" size={20} color="#1E2C26" />
                      <Text style={styles.moreBtnText}>{t('owner.more')}</Text>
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
                {entry.reference ? (
                  <Text style={styles.cardRef}>{t('owner.ref', { ref: entry.reference })}</Text>
                ) : null}
                <Text style={styles.cardService}>{entry.service_name} · booked {inr(entry.price_inr)}</Text>
                <TouchableOpacity
                  style={styles.collectBtn}
                  onPress={() => openCollect(entry)}
                  disabled={Boolean(busyId)}
                  accessibilityRole="button"
                  accessibilityLabel={t('owner.gotMoney', { price: entry.price_inr })}
                >
                  <Ionicons name="cash-outline" size={18} color="#8A5A32" />
                  <Text style={styles.collectBtnText}>
                    {busyId === entry.id ? '…' : t('owner.gotMoney', { price: entry.price_inr })}
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}

        {recentNoShows.length ? (
          <View style={styles.paySection}>
            <View style={styles.sectionTitleRow}>
              <Text style={styles.sectionTitle}>{t('owner.recentNoShows')}</Text>
              <TouchableOpacity
                style={styles.sectionDismiss}
                onPress={() => setHideRecentNoShows(true)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.hideNoShows')}
                hitSlop={8}
              >
                <Ionicons name="close" size={18} color="#5E5952" />
                <Text style={styles.sectionDismissText}>{t('owner.hideNoShows')}</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.sectionHint}>{t('owner.recentNoShowsHint')}</Text>
            {recentNoShows.map((entry) => (
              <View key={`noshow-${entry.id}`} style={[styles.card, styles.cardNoShow]}>
                <Text style={styles.cardName}>{entry.customer_name}</Text>
                {entry.reference ? (
                  <Text style={styles.cardRef}>{t('owner.ref', { ref: entry.reference })}</Text>
                ) : null}
                <Text style={styles.cardService}>{entry.service_name || 'Service'}</Text>
                <TouchableOpacity
                  style={styles.undoBtn}
                  onPress={() => act(`/api/owner/queue/${entry.id}/undo-no-show`, t('owner.undoNoShowDone'), entry.id)}
                  disabled={Boolean(busyId)}
                  accessibilityRole="button"
                  accessibilityLabel={t('owner.undoNoShow')}
                >
                  <Ionicons name="arrow-undo-outline" size={16} color="#1E2C26" />
                  <Text style={styles.undoBtnText}>
                    {busyId === entry.id ? '…' : t('owner.undoNoShow')}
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
            onPress={openWalkIn}
            disabled={Boolean(busyId)}
            accessibilityRole="button"
            accessibilityLabel={t('owner.walkIn')}
          >
            <Ionicons name="add" size={22} color="#F7F1E8" />
            <Text style={styles.fabText}>{t('owner.walkIn')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Modal
        visible={profileMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setProfileMenuOpen(false)}
      >
        <View style={styles.accountModalRoot}>
          <Pressable
            style={styles.accountBackdrop}
            onPress={() => setProfileMenuOpen(false)}
            accessibilityRole="button"
            accessibilityLabel={t('owner.cancel')}
          />
          <View style={[styles.profileMenu, { top: Math.max(12, insets.top + 8) }]}>
            <TouchableOpacity
              style={styles.profileMenuAction}
              onPress={() => { setProfileMenuOpen(false); router.push('/owner/salon'); }}
              accessibilityRole="button"
              accessibilityLabel={salon?.name ? t('owner.settings') : 'Add your salon'}
            >
              <Ionicons name="settings-outline" size={18} color="#1E2C26" />
              <Text style={styles.profileMenuText}>{salon?.name ? t('owner.settings') : 'Add your salon'}</Text>
            </TouchableOpacity>
            {salon?.id ? (
              <TouchableOpacity
                style={styles.profileMenuAction}
                onPress={() => {
                  setProfileMenuOpen(false);
                  router.push({ pathname: '/owner/salon', params: { tab: 'reviews' } });
                }}
                accessibilityRole="button"
                accessibilityLabel="Customer reviews"
              >
                <Ionicons name="star-outline" size={18} color="#1E2C26" />
                <Text style={styles.profileMenuText}>Customer reviews</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={styles.profileMenuAction}
              onPress={() => {
                setProfileMenuOpen(false);
                setCurrentPassword('');
                setNewPassword('');
                setPasswordOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('owner.changePassword')}
            >
              <Ionicons name="key-outline" size={18} color="#1E2C26" />
              <Text style={styles.profileMenuText}>{t('owner.changePassword')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.profileMenuAction}
              onPress={() => {
                setProfileMenuOpen(false);
                void setEntryRole('customer');
                router.replace('/discover');
              }}
              accessibilityRole="button"
              accessibilityLabel={t('owner.customerApp')}
            >
              <Ionicons name="compass-outline" size={18} color="#1E2C26" />
              <Text style={styles.profileMenuText}>{t('owner.customerApp')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.profileMenuAction}
              onPress={() => {
                setProfileMenuOpen(false);
                void clearEntryRole();
                router.replace('/?choose=1');
              }}
              accessibilityRole="button"
              accessibilityLabel={t('owner.switchRole')}
            >
              <Ionicons name="swap-horizontal-outline" size={18} color="#1E2C26" />
              <Text style={styles.profileMenuText}>{t('owner.switchRole')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.profileMenuAction}
              onPress={() => {
                setProfileMenuOpen(false);
                router.push('/support?from=owner');
              }}
              accessibilityRole="button"
              accessibilityLabel={t('owner.support')}
            >
              <Ionicons name="help-circle-outline" size={18} color="#1E2C26" />
              <Text style={styles.profileMenuText}>{t('owner.support')}</Text>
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
        </View>
      </Modal>

      <Modal
        visible={Boolean(startEntry)}
        transparent
        animationType="slide"
        onRequestClose={closeStartSheet}
      >
        <View style={styles.sheetBg}>
          <Pressable style={styles.sheetBackdrop} onPress={closeStartSheet} />
          <View
            style={[
              styles.sheet,
              { paddingBottom: Math.max(16, insets.bottom + 8) },
            ]}
          >
            <Text style={styles.sheetTitle}>{startTitle}</Text>
            {startHint ? <Text style={styles.sheetHint}>{startHint}</Text> : null}

            {chairCount > 1 ? (
              <>
                <Text style={styles.sheetSectionLabel}>{t('owner.pickChair')}</Text>
                {freeChairs.length === 0 ? (
                  <Text style={styles.sheetHint}>{t('owner.allChairsBusy')}</Text>
                ) : (
                  <View style={styles.chairGrid}>
                    {freeChairs.map((chairNo) => {
                      const selected = startChair === chairNo;
                      return (
                        <TouchableOpacity
                          key={chairNo}
                          style={[styles.pickChip, selected && styles.pickChipOn]}
                          onPress={() => setStartChair(chairNo)}
                          disabled={Boolean(busyId)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          accessibilityLabel={t('owner.chairN', { n: chairNo })}
                        >
                          <Text style={[styles.pickChipText, selected && styles.pickChipTextOn]}>
                            {t('owner.chairN', { n: chairNo })}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </>
            ) : null}

            {availableStaff.length > 0 ? (
              <>
                <Text style={styles.sheetSectionLabel}>{t('owner.pickStylist')}</Text>
                <View style={styles.chairGrid}>
                  {availableStaff.map((person) => {
                    const selected = startStaffId === person.id;
                    return (
                      <TouchableOpacity
                        key={person.id}
                        style={[styles.pickChip, selected && styles.pickChipOn]}
                        onPress={() => setStartStaffId(person.id)}
                        disabled={Boolean(busyId)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={person.name}
                      >
                        <Ionicons
                          name="person-outline"
                          size={14}
                          color={selected ? '#F7F1E8' : '#1E2C26'}
                        />
                        <Text style={[styles.pickChipText, selected && styles.pickChipTextOn]}>
                          {person.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            ) : null}

            <TouchableOpacity
              style={[styles.startConfirmBtn, !canConfirmStart && styles.disabled]}
              onPress={() => { void confirmStart(); }}
              disabled={!canConfirmStart || Boolean(busyId)}
              accessibilityRole="button"
              accessibilityLabel={t('owner.start')}
            >
              <Ionicons name="play" size={16} color="#F7F1E8" />
              <Text style={styles.startConfirmBtnText}>
                {busyId === startEntry?.id ? '…' : t('owner.start')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetCancel}
              onPress={closeStartSheet}
              accessibilityRole="button"
              accessibilityLabel={t('owner.cancel')}
            >
              <Text style={styles.sheetCancelText}>{t('owner.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={walkOpen}
        transparent
        animationType="slide"
        onRequestClose={dismissWalkIn}
      >
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) {
                Keyboard.dismiss();
                return;
              }
              dismissWalkIn();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('owner.cancel')}
          />
          <View
            style={[
              styles.sheet,
              {
                marginBottom: keyboardHeight,
                paddingBottom: keyboardHeight > 0 ? 12 : Math.max(16, insets.bottom + 8),
                maxHeight: Math.max(360, windowHeight - keyboardHeight - 24),
              },
            ]}
          >
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>{t('owner.walkSheet')}</Text>
              <TouchableOpacity
                style={styles.sheetX}
                onPress={dismissWalkIn}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color="#1E2C26" />
              </TouchableOpacity>
            </View>
            <Text style={styles.sheetHint}>{t('owner.walkHint')}</Text>
            <Text style={styles.amountLabel}>{t('owner.walkName')}</Text>
            <TextInput
              style={styles.walkNameInput}
              value={walkName}
              onChangeText={(value) => {
                setWalkName(value);
                if (walkError) setWalkError('');
              }}
              placeholder={t('owner.walkNamePlaceholder')}
              placeholderTextColor="#8A837A"
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="next"
              blurOnSubmit={false}
              accessibilityLabel={t('owner.walkName')}
              maxLength={80}
            />
            <Text style={styles.amountLabel}>{t('owner.walkPhone')}</Text>
            <TextInput
              style={styles.walkNameInput}
              value={walkPhone}
              onChangeText={(value) => {
                setWalkPhone(value.replace(/\D/g, '').slice(0, 10));
                if (walkError) setWalkError('');
              }}
              placeholder={t('owner.walkPhonePlaceholder')}
              placeholderTextColor="#8A837A"
              keyboardType="phone-pad"
              inputMode="tel"
              autoCorrect={false}
              returnKeyType="done"
              blurOnSubmit
              onSubmitEditing={() => Keyboard.dismiss()}
              accessibilityLabel={t('owner.walkPhone')}
              maxLength={10}
            />
            {walkError ? <Banner message={walkError} /> : null}
            <Text style={styles.sheetSectionLabel}>{t('owner.walkPickService')}</Text>
            <ScrollView
              style={[styles.walkServiceList, { maxHeight: walkServiceListMax }]}
              contentContainerStyle={styles.walkServiceListContent}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator
            >
              {services.length === 0 ? (
                <Text style={styles.sheetHint}>{t('owner.walkNoServices')}</Text>
              ) : (
                services.map((service) => (
                  <TouchableOpacity
                    key={service.id}
                    style={[styles.serviceRow, service.id === defaultServiceId && styles.serviceRowOn]}
                    onPress={() => {
                      Keyboard.dismiss();
                      void addWalkIn(service.id);
                    }}
                    disabled={Boolean(busyId)}
                    accessibilityRole="button"
                    accessibilityLabel={service.name}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.serviceName}>{service.name}</Text>
                      <Text style={styles.serviceMeta}>{service.duration_min} min · {inr(service.price_inr)}</Text>
                    </View>
                    {service.id === defaultServiceId ? <Text style={styles.defaultTag}>{t('owner.usual')}</Text> : null}
                    {busyId === `walk:${service.id}` ? (
                      <ActivityIndicator color="#1E2C26" />
                    ) : (
                      <Ionicons name="add-circle-outline" size={22} color="#1E2C26" />
                    )}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={dismissWalkIn}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
              >
                <Text style={styles.sheetCancelBtnText}>{t('owner.cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={passwordOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          Keyboard.dismiss();
          setPasswordOpen(false);
          setCurrentPassword('');
          setNewPassword('');
        }}
      >
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) {
                Keyboard.dismiss();
                return;
              }
              setPasswordOpen(false);
              setCurrentPassword('');
              setNewPassword('');
            }}
          />
          <View
            style={[
              styles.sheet,
              {
                marginBottom: keyboardHeight,
                paddingBottom: keyboardHeight > 0 ? 12 : Math.max(16, insets.bottom + 8),
              },
            ]}
          >
            <Text style={styles.sheetTitle}>{t('owner.changePassword')}</Text>
            <Text style={styles.sheetHint}>{t('owner.changePasswordHint')}</Text>
            <Text style={styles.amountLabel}>{t('owner.currentPassword')}</Text>
            <TextInput
              style={styles.walkNameInput}
              value={currentPassword}
              onChangeText={setCurrentPassword}
              placeholder={t('owner.currentPassword')}
              placeholderTextColor="#8A837A"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              returnKeyType="next"
              accessibilityLabel={t('owner.currentPassword')}
            />
            <Text style={styles.amountLabel}>{t('owner.newPassword')}</Text>
            <TextInput
              style={styles.walkNameInput}
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder={t('owner.newPasswordHint')}
              placeholderTextColor="#8A837A"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              returnKeyType="done"
              blurOnSubmit
              onSubmitEditing={() => {
                Keyboard.dismiss();
                void changePassword();
              }}
              accessibilityLabel={t('owner.newPassword')}
            />
            <TouchableOpacity
              style={[styles.startConfirmBtn, Boolean(busyId) && styles.disabled]}
              onPress={() => {
                Keyboard.dismiss();
                void changePassword();
              }}
              disabled={Boolean(busyId)}
              accessibilityRole="button"
              accessibilityLabel={t('owner.savePassword')}
            >
              <Ionicons name="checkmark" size={18} color="#F7F1E8" />
              <Text style={styles.startConfirmBtnText}>
                {busyId === 'password' ? '…' : t('owner.savePassword')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetCancel}
              onPress={() => {
                Keyboard.dismiss();
                setPasswordOpen(false);
                setCurrentPassword('');
                setNewPassword('');
              }}
              accessibilityRole="button"
              accessibilityLabel={t('owner.cancel')}
            >
              <Text style={styles.sheetCancelText}>{t('owner.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(changeEntry)}
        transparent
        animationType="slide"
        onRequestClose={() => { setChangeEntry(null); setPickedSlot(null); }}
      >
        <View style={styles.sheetBg}>
          <Pressable style={styles.sheetBackdrop} onPress={() => { setChangeEntry(null); setPickedSlot(null); }} />
          <View
            style={[
              styles.sheet,
              {
                paddingBottom: Math.max(16, insets.bottom + 8),
                maxHeight: Math.max(360, windowHeight - 48),
              },
            ]}
          >
            <Text style={styles.sheetTitle}>{t('owner.changeTime')}</Text>
            <Text style={styles.sheetHint}>
              {changeEntry
                ? t('owner.changeTimeHint', { name: changeEntry.customer_name })
                : t('owner.changeTime')}
            </Text>
            <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.walkServiceList}>
              <ChipRow inset={false}>
                {bookingDays.map((day) => (
                  <TouchableOpacity
                    key={day.date}
                    style={[styles.dayChip, slotDate === day.date && styles.dayChipOn]}
                    onPress={() => { setSlotDate(day.date); setPickedSlot(null); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: slotDate === day.date }}
                    accessibilityLabel={day.label}
                  >
                    <Text style={[styles.dayChipText, slotDate === day.date && styles.dayChipTextOn]}>{day.label}</Text>
                  </TouchableOpacity>
                ))}
              </ChipRow>
              {slotsLoading ? <ActivityIndicator color="#1E2C26" style={{ marginVertical: 16 }} /> : null}
              <View style={styles.slotGrid}>
                {slots.map((slot) => {
                  const disabled = slot.state === 'full' || slot.state === 'past';
                  const selected = pickedSlot?.start_at === slot.start_at;
                  return (
                    <TouchableOpacity
                      key={slot.start_at}
                      style={[styles.slotChip, disabled && styles.disabled, selected && styles.slotChipOn]}
                      disabled={disabled}
                      onPress={() => setPickedSlot(slot)}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled }}
                      accessibilityLabel={formatSlot(slot.start_at)}
                    >
                      <Text style={[styles.slotChipText, selected && styles.slotChipTextOn]}>
                        {formatSlot(slot.start_at)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {!slotsLoading && slots.length === 0 ? (
                <Text style={styles.sheetHint}>{t('owner.noSlots')}</Text>
              ) : null}
            </ScrollView>
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.formSecondary}
                onPress={() => { setChangeEntry(null); setPickedSlot(null); }}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
              >
                <Text style={styles.formSecondaryText}>{t('owner.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.formPrimary, (!pickedSlot || Boolean(busyId)) && styles.disabled]}
                onPress={() => { void confirmChangeTime(); }}
                disabled={!pickedSlot || Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.saveTime')}
              >
                <Text style={styles.formPrimaryText}>
                  {busyId === changeEntry?.id ? '…' : t('owner.saveTime')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(moreEntry)}
        transparent
        animationType="slide"
        onRequestClose={closeMoreSheet}
      >
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={closeMoreSheet}
            accessibilityRole="button"
            accessibilityLabel={t('owner.cancel')}
          />
          <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom + 8) }]}>
            <View style={styles.sheetHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {moreEntry ? moreEntry.customer_name : t('owner.more')}
                </Text>
                {moreEntry?.reference ? (
                  <Text style={styles.sheetHint}>{t('owner.ref', { ref: moreEntry.reference })}</Text>
                ) : (
                  <Text style={styles.sheetHint}>{t('owner.moreHint')}</Text>
                )}
              </View>
              <TouchableOpacity
                style={styles.sheetX}
                onPress={closeMoreSheet}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color="#1E2C26" />
              </TouchableOpacity>
            </View>
            <View style={styles.moreList}>
              {(moreEntry ? moreActionsFor(moreEntry) : []).map((action) => {
                const meta = {
                  call: {
                    label: t('owner.call'),
                    icon: 'call-outline' as const,
                    tone: 'default' as const,
                  },
                  no_show: {
                    label: t('owner.didntCome'),
                    icon: 'close-circle-outline' as const,
                    tone: 'danger' as const,
                  },
                  change_time: {
                    label: t('owner.changeTime'),
                    icon: 'time-outline' as const,
                    tone: 'default' as const,
                  },
                  cancel_visit: {
                    label: t('owner.cancelVisit'),
                    icon: 'trash-outline' as const,
                    tone: 'danger' as const,
                  },
                }[action];
                return (
                  <TouchableOpacity
                    key={action}
                    style={[styles.moreRow, meta.tone === 'danger' && styles.moreRowDanger]}
                    onPress={() => runMoreAction(action)}
                    disabled={Boolean(busyId)}
                    accessibilityRole="button"
                    accessibilityLabel={meta.label}
                  >
                    <View style={[styles.moreRowIcon, meta.tone === 'danger' && styles.moreRowIconDanger]}>
                      <Ionicons
                        name={meta.icon}
                        size={18}
                        color={meta.tone === 'danger' ? '#9C4034' : '#1E2C26'}
                      />
                    </View>
                    <Text style={[styles.moreRowText, meta.tone === 'danger' && styles.moreRowTextDanger]}>
                      {meta.label}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color="#8A837A" />
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={closeMoreSheet}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
              >
                <Text style={styles.sheetCancelBtnText}>{t('owner.cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(cancelEntry)}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelEntry(null)}
      >
        <View style={styles.sheetBg}>
          <Pressable style={styles.sheetBackdrop} onPress={() => setCancelEntry(null)} />
          <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom + 8) }]}>
            <Text style={styles.sheetTitle}>{t('owner.cancelVisit')}</Text>
            <Text style={styles.sheetHint}>
              {cancelEntry
                ? t('owner.cancelVisitHint', { name: cancelEntry.customer_name })
                : t('owner.cancelVisit')}
            </Text>
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.formSecondary}
                onPress={() => setCancelEntry(null)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.keepVisit')}
              >
                <Text style={styles.formSecondaryText}>{t('owner.keepVisit')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.formDanger, Boolean(busyId) && styles.disabled]}
                onPress={() => { void confirmCancelVisit(); }}
                disabled={Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.confirmCancelVisit')}
              >
                <Text style={styles.formDangerText}>
                  {busyId === cancelEntry?.id ? '…' : t('owner.confirmCancelVisit')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(collectEntry)}
        transparent
        animationType="slide"
        onRequestClose={() => { Keyboard.dismiss(); setCollectEntry(null); }}
      >
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) {
                Keyboard.dismiss();
                return;
              }
              setCollectEntry(null);
            }}
          />
          <View
            style={[
              styles.sheet,
              {
                marginBottom: keyboardHeight,
                paddingBottom: keyboardHeight > 0 ? 12 : Math.max(16, insets.bottom + 8),
                maxHeight: Math.max(280, windowHeight - keyboardHeight - 24),
              },
            ]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              bounces={false}
              contentContainerStyle={styles.collectSheetContent}
            >
              <Text style={styles.sheetTitle}>{t('owner.collectTitle')}</Text>
              <Text style={styles.sheetHint}>{t('owner.collectHint')}</Text>
              {collectEntry ? (
                <>
                  <Text style={styles.collectName}>{collectEntry.customer_name}</Text>
                  {collectEntry.reference ? (
                    <Text style={styles.cardRef}>{t('owner.ref', { ref: collectEntry.reference })}</Text>
                  ) : null}
                  <Text style={styles.serviceMeta}>
                    {collectEntry.service_name} · booked {inr(collectEntry.price_inr)}
                  </Text>
                </>
              ) : null}
              <Text style={styles.amountLabel}>{t('owner.amountLabel')}</Text>
              <TextInput
                ref={amountRef}
                style={styles.amountInput}
                value={collectAmount}
                onChangeText={setCollectAmount}
                keyboardType="number-pad"
                inputMode="numeric"
                accessibilityLabel={t('owner.amountLabel')}
                inputAccessoryViewID={Platform.OS === 'ios' ? COLLECT_AMOUNT_ACCESSORY : undefined}
                returnKeyType="done"
                blurOnSubmit
                onSubmitEditing={() => Keyboard.dismiss()}
              />
              <TouchableOpacity
                style={[styles.collectBtn, { marginTop: 4 }, Boolean(busyId) && styles.disabled]}
                onPress={() => {
                  Keyboard.dismiss();
                  void confirmCollect();
                }}
                disabled={Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel={t('owner.confirmCollect')}
              >
                <Ionicons name="cash-outline" size={18} color="#8A5A32" />
                <Text style={styles.collectBtnText}>
                  {busyId ? '…' : `${t('owner.confirmCollect')} · ₹${String(collectAmount).replace(/[^\d]/g, '') || '0'}`}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sheetCancel}
                onPress={() => { Keyboard.dismiss(); setCollectEntry(null); }}
                accessibilityRole="button"
                accessibilityLabel={t('owner.cancel')}
              >
                <Text style={styles.sheetCancelText}>{t('owner.cancel')}</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
        {Platform.OS === 'ios' ? (
          <InputAccessoryView nativeID={COLLECT_AMOUNT_ACCESSORY}>
            <View style={styles.keyboardBar}>
              <TouchableOpacity
                onPress={() => Keyboard.dismiss()}
                accessibilityRole="button"
                accessibilityLabel="Done"
                hitSlop={8}
              >
                <Text style={styles.keyboardBarDone}>Done</Text>
              </TouchableOpacity>
            </View>
          </InputAccessoryView>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  pageContent: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: 16, paddingBottom: 110 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', alignItems: 'center', justifyContent: 'center' },
  accountModalRoot: { flex: 1 },
  accountBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(30, 44, 38, 0.28)' },
  profileMenu: {
    position: 'absolute',
    right: 16,
    width: 220,
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingVertical: 6,
    shadowColor: '#1E2C26',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
    zIndex: 50,
  },
  profileMenuAction: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  profileMenuText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  profileMenuTextDanger: { color: '#9C4034', fontFamily: font.semibold, fontSize: 14 },
  statusRow: { flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 8 },
  moneyStrip: {
    marginTop: 0,
    marginBottom: 10,
    minHeight: 58,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    backgroundColor: '#D5E6D8',
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  moneyStripIcon: {
    width: 36,
    height: 36,
    borderRadius: 14,
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moneyStripCopy: { flex: 1, minWidth: 0, gap: 2 },
  moneyStripTitle: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  moneyStripTotals: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  moneyStripTaken: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 13 },
  moneyStripDot: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  moneyStripDue: { color: '#5E5952', fontFamily: font.semibold, fontSize: 13 },
  moneyStripDueOn: { color: '#9A5724' },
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
    marginTop: 10,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E6DDD0',
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 13,
    gap: 4,
  },
  cardWaiting: { backgroundColor: '#FFFEFB' },
  cardActive: {
    borderColor: '#B7CFBC',
    backgroundColor: '#F0F6F1',
  },
  cardNext: { borderColor: '#E2C4A0', borderWidth: 1.5, backgroundColor: '#F8F2E8' },
  cardWarn: { borderColor: '#E2C4A0', backgroundColor: '#F8F1E7' },
  cardPay: { backgroundColor: '#F6F0E6', borderColor: '#E2CDB3' },
  cardNoShow: { backgroundColor: '#F8F2F1', borderColor: '#E6D4D0' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 },
  queueBadge: {
    minWidth: 32,
    minHeight: 24,
    paddingHorizontal: 7,
    borderRadius: 9,
    backgroundColor: '#EFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueBadgeNext: { backgroundColor: '#24332C' },
  queueBadgeText: { color: '#8A5A32', fontFamily: font.extrabold, fontSize: 13, letterSpacing: -0.2 },
  queueBadgeTextNext: { color: '#F7F1E8' },
  inChairPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#DCE9DF',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  inChairPillText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 11, letterSpacing: 0.2 },
  seatStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    maxWidth: '82%',
    minWidth: 0,
    backgroundColor: '#DCE9DF',
    borderRadius: 999,
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 5,
  },
  seatStripLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
    minWidth: 0,
  },
  seatStripLeadText: {
    color: '#1E2C26',
    fontFamily: font.bold,
    fontSize: 11,
    letterSpacing: 0.2,
  },
  seatStripDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(30,44,38,0.12)',
    marginVertical: 2,
  },
  seatStripDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  seatDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatDotMine: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#1E2C26',
  },
  seatDotBusy: {
    backgroundColor: 'rgba(30,44,38,0.22)',
  },
  seatDotFree: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: 'rgba(30,44,38,0.28)',
  },
  seatDotNum: {
    color: '#5E5952',
    fontFamily: font.bold,
    fontSize: 9,
    letterSpacing: -0.2,
  },
  seatDotNumMine: { color: '#F7F1E8', fontSize: 10 },
  seatDotNumBusy: { color: '#1E2C26' },
  cardLabel: { color: '#8A837A', fontFamily: font.bold, fontSize: 11, letterSpacing: 0.8, flexShrink: 1 },
  cardLabelNext: { color: '#9A5724' },
  cardPrice: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 16 },
  cardName: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 20, letterSpacing: -0.3 },
  cardRef: { color: '#8A837A', fontFamily: font.semibold, fontSize: 12, marginTop: 1 },
  cardService: { color: '#5E5952', fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  collectName: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 18, marginBottom: 2 },
  amountLabel: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14, marginTop: 14, marginBottom: 6 },
  amountInput: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    paddingHorizontal: 14,
    color: '#1E2C26',
    fontFamily: font.bold,
    fontSize: 20,
    marginBottom: 12,
  },
  walkNameInput: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    paddingHorizontal: 14,
    color: '#1E2C26',
    fontFamily: font.semibold,
    fontSize: 16,
    marginBottom: 10,
  },
  disabled: { opacity: 0.45 },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'stretch' },
  moreBtn: {
    minWidth: 72,
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  moreBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  moreList: { gap: 8, marginTop: 4 },
  moreRow: {
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    backgroundColor: '#FFFEFB',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  moreRowDanger: { backgroundColor: '#F9F4F3', borderColor: '#E6D4D0' },
  moreRowIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#EBE3D6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreRowIconDanger: { backgroundColor: '#F0E0DC' },
  moreRowText: { flex: 1, minWidth: 0, color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  moreRowTextDanger: { color: '#9C4034' },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: '#1E2C26',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
  },
  primaryBtnText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 15 },
  startBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: '#24332C',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
  },
  startBtnText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 15 },
  doneBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: '#E3EFE6',
    borderWidth: 1,
    borderColor: '#BDD2C3',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
  },
  doneBtnText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  collectBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: '#EFE2D0',
    borderWidth: 1,
    borderColor: '#E0C9AE',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
    marginTop: 8,
  },
  collectBtnText: { color: '#8A5A32', fontFamily: font.bold, fontSize: 15 },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E6DDD0',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  secondaryBtnText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  callBtn: {
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#D5E0D7',
    backgroundColor: '#EEF4EF',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  callBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  ghostBtn: {
    minHeight: 46,
    paddingHorizontal: 11,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E6D4D0',
    backgroundColor: '#F9F4F3',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  ghostBtnText: { color: '#9C4034', fontFamily: font.semibold, fontSize: 13 },
  bookedActions: { flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'stretch' },
  cancelVisitBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E6D4D0',
    backgroundColor: '#F9F4F3',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
  },
  cancelVisitBtnText: { color: '#9C4034', fontFamily: font.semibold, fontSize: 13 },
  dayChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E8E0D3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  dayChipOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  dayChipText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  dayChipTextOn: { color: '#F7F1E8' },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12, marginBottom: 8 },
  slotChip: {
    minWidth: 88,
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E6DDD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotChipOn: { backgroundColor: '#24332C', borderColor: '#24332C' },
  slotChipText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  slotChipTextOn: { color: '#F7F1E8' },
  formActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  formSecondary: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  formSecondaryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  formPrimary: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#24332C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  formPrimaryText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 15 },
  formDanger: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#9C4034',
    alignItems: 'center',
    justifyContent: 'center',
  },
  formDangerText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 15 },
  undoBtn: {
    minHeight: 46,
    marginTop: 8,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#D5E0D7',
    backgroundColor: '#EEF4EF',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  undoBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  promptBox: { marginTop: 8, gap: 8 },
  promptText: { color: '#9A5724', fontFamily: font.semibold, fontSize: 15 },
  promptActions: { flexDirection: 'row', gap: 8 },
  paySection: { marginTop: 18, gap: 4 },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 2,
  },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17, flexShrink: 1 },
  sectionHint: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, marginBottom: 6 },
  sectionDismiss: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  sectionDismissText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 13 },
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
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 6,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 2,
  },
  sheetX: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EBE3D6',
  },
  walkServiceList: { flexGrow: 0, flexShrink: 1, minHeight: 120 },
  walkServiceListContent: { gap: 8, paddingBottom: 4 },
  collectSheetContent: { paddingBottom: 8, gap: 4 },
  sheetTitle: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 22, flex: 1 },
  sheetHint: { color: '#5E5952', fontFamily: font.regular, marginBottom: 4 },
  sheetCancelBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  sheetSectionLabel: {
    color: '#1E2C26',
    fontFamily: font.semibold,
    fontSize: 14,
    marginTop: 6,
  },
  chairGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4, marginBottom: 8 },
  pickChip: {
    minWidth: 96,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6DDD0',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  pickChipOn: {
    backgroundColor: '#24332C',
    borderColor: '#24332C',
  },
  pickChipText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  pickChipTextOn: { color: '#F7F1E8' },
  startConfirmBtn: {
    minHeight: 52,
    borderRadius: 16,
    backgroundColor: '#24332C',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  startConfirmBtnText: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 16 },
  keyboardBar: {
    backgroundColor: '#EBE3D6',
    borderTopWidth: 1,
    borderTopColor: '#E8E0D3',
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'flex-end',
  },
  keyboardBarDone: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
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
