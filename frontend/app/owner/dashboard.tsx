import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, Linking, ActivityIndicator, TextInput, Keyboard, Platform, InputAccessoryView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { colors, font } from '../../lib/theme';
import { formatSlot, istDateString, nextDays } from '../../lib/time';
import { DayHours, isClosedOn, weekFrom } from '../../lib/hours';
import { Banner } from '../../components/Banner';
import { ChipRow } from '../../components/ChipRow';

const phoneAccessoryId = 'strand-desk-phone-done';

type StaffPerson = { id: string; name: string };
type SalonDesk = { id: string; services: { id: string; name: string; price_inr: number; duration_min: number }[]; hours: DayHours[]; staff: StaffPerson[] };

function asStaff(value: unknown): StaffPerson[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((person) => person && typeof person.id === 'string' && typeof person.name === 'string')
    .map((person) => ({ id: person.id, name: person.name }));
}

function inr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function deskClock(iso: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

function visitLabel(status: string, started: boolean) {
  if (status === 'done') return 'Completed';
  if (status === 'no_show') return 'No-show';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'pending_payment') return 'Unpaid';
  if (status === 'confirmed' && started) return 'In the chair';
  if (status === 'confirmed') return 'Coming';
  return status.replace(/_/g, ' ');
}

function istWhen(date: string) {
  const when = new Date(`${date}T12:00:00+05:30`);
  return {
    weekday: new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(when),
    day: new Intl.DateTimeFormat('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' }).format(when),
    month: new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }).format(when),
    long: new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(when),
  };
}

function istWeekday(iso: string) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));
}

function openStarts(slots: { start_at: string; state: string; free: number }[], durationMin: number, ownStarts: string[] = []) {
  const own = new Set(ownStarts);
  const blocks = Math.max(1, Math.floor((durationMin + 29) / 30));
  return slots.filter((slot, index) => {
    for (let step = 0; step < blocks; step += 1) {
      const next = slots[index + step];
      if (!next || next.state === 'past') return false;
      if (!own.has(next.start_at) && (next.state === 'full' || next.free < 1)) return false;
      if (step > 0) {
        const gap = new Date(next.start_at).getTime() - new Date(slots[index + step - 1].start_at).getTime();
        if (gap !== 30 * 60 * 1000) return false;
      }
    }
    return slot.state === 'available' || slot.state === 'few_left' || own.has(slot.start_at);
  });
}

export default function Dashboard() {
  const router = useRouter();
  const days = nextDays();
  const [date, setDate] = useState(days[0].date);
  const [bookings, setBookings] = useState<any[]>([]);
  const [salonName, setSalonName] = useState('');
  const [salon, setSalon] = useState<SalonDesk | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [walkIn, setWalkIn] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [slots, setSlots] = useState<{ start_at: string; state: string; free: number }[]>([]);
  const [slot, setSlot] = useState('');
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [moveDate, setMoveDate] = useState(days[0].date);
  const [moveSlots, setMoveSlots] = useState<{ start_at: string; state: string; free: number }[]>([]);
  const [moveSlot, setMoveSlot] = useState('');
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveSaving, setMoveSaving] = useState(false);
  const [moreId, setMoreId] = useState<string | null>(null);
  const [walkStaff, setWalkStaff] = useState('');
  const [staffBusy, setStaffBusy] = useState<string | null>(null);
  const [serveId, setServeId] = useState<string | null>(null);
  const [teamFocus, setTeamFocus] = useState<'all' | 'none' | string>('all');
  const request = useRef(0);
  useScreenHeader({ headerShown: false, title: salonName || 'Salon desk', headerTitle: salonName || 'Salon desk' });

  const load = useCallback(async () => {
    const ticket = ++request.current;
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const [res, me] = await Promise.all([
      api<any[]>(`/api/owner/bookings?date=${date}`, { headers }),
      api<{ salon?: { id?: string; name?: string; open_time?: string; close_time?: string; hours?: DayHours[]; services?: SalonDesk['services']; staff?: StaffPerson[] } }>('/api/owner/me', { headers }),
    ]);
    if (ticket !== request.current) return;
    if (res.status === 401 || me.status === 401) {
      router.replace('/owner/login');
      return;
    }
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    setError('');
    const found = me.ok ? me.data?.salon : null;
    setSalonName(found?.name || '');
    setSalon(found?.id ? { id: found.id, services: found.services || [], hours: weekFrom(found.open_time, found.close_time, found.hours), staff: asStaff(found.staff) } : null);
    setBookings(Array.isArray(res.data) ? res.data : []);
    setLoading(false);
  }, [router, date]);

  useEffect(() => {
    if (!walkIn || !salon?.id || !serviceId) {
      setSlots([]);
      return;
    }
    let cancel = false;
    setSlotsLoading(true);
    api<{ start_at: string; state: string; free: number }[]>(`/api/salons/${salon.id}/slots?date=${date}`).then((res) => {
      if (cancel) return;
      setSlots(res.ok && Array.isArray(res.data) ? res.data : []);
      setSlotsLoading(false);
    });
    return () => { cancel = true; };
  }, [walkIn, salon?.id, serviceId, date]);

  const moving = bookings.find((booking) => booking.id === moveId);
  useEffect(() => {
    if (!moveId || !salon?.id) {
      setMoveSlots([]);
      return;
    }
    let cancel = false;
    setMoveLoading(true);
    api<{ start_at: string; state: string; free: number }[]>(`/api/salons/${salon.id}/slots?date=${moveDate}`).then((res) => {
      if (cancel) return;
      setMoveSlots(res.ok && Array.isArray(res.data) ? res.data : []);
      setMoveLoading(false);
    });
    return () => { cancel = true; };
  }, [moveId, salon?.id, moveDate]);

  const chosenService = salon?.services.find((service) => service.id === serviceId);
  const times = useMemo(
    () => openStarts(slots, chosenService?.duration_min || 30),
    [slots, chosenService?.duration_min],
  );
  const moveTimes = useMemo(
    () => openStarts(moveSlots, Number(moving?.duration_snapshot) || 30, Array.isArray(moving?.slot_starts) ? moving.slot_starts : []),
    [moveSlots, moving?.duration_snapshot, moving?.slot_starts],
  );

  const saveMove = async () => {
    if (!moveId || !moveSlot) {
      setError('Choose a new time');
      return;
    }
    setMoveSaving(true);
    const { headers } = await bearer('owner_token');
    const res = await api<{ start_at: string }>(`/api/owner/bookings/${moveId}/reschedule`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ start_at: moveSlot }),
    });
    setMoveSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const landed = istDateString(new Date(moveSlot));
    setError('');
    setMoveId(null);
    setMoveSlot('');
    setMoreId(null);
    setCancelId(null);
    if (landed !== date) setDate(landed);
    else await load();
  };

  const logout = async () => {
    await clearSecret('owner_token');
    router.replace('/owner/login');
  };

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const act = async (id: string, action: 'done' | 'no-show' | 'cancel' | 'collect' | 'uncollect') => {
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/owner/bookings/${id}/${action}`, { method: 'POST', headers });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setCancelId(null);
    setMoreId(null);
    await load();
  };

  const assignStaff = async (id: string, staffId: string | null) => {
    setStaffBusy(id);
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/owner/bookings/${id}/staff`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ staff_id: staffId }),
    });
    setStaffBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError('');
    await load();
  };

  const openMore = (id: string) => {
    setError('');
    setMoveId(null);
    setMoveSlot('');
    setCancelId(null);
    setMoreId((current) => (current === id ? null : id));
  };

  const saveWalkIn = async () => {
    const name = guestName.trim();
    if (name.length < 2) {
      setError('Enter the customer name');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(guestPhone)) {
      setError('Phone must be 10 digits starting with 6-9');
      return;
    }
    if (!serviceId || !slot) {
      setError('Choose a service and a time');
      return;
    }
    setSaving(true);
    const { headers } = await bearer('owner_token');
    const res = await api('/api/owner/bookings', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customer_name: name,
        customer_phone: guestPhone,
        service_id: serviceId,
        ...(walkStaff ? { staff_id: walkStaff } : {}),
        start_at: slot,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError('');
    setWalkIn(false);
    setGuestName('');
    setGuestPhone('');
    setServiceId('');
    setSlot('');
    setWalkStaff('');
    await load();
  };

  const listed = bookings
    .slice()
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  const visible = listed.filter((booking) => booking.status !== 'cancelled');
  const due = visible
    .filter((booking) => (booking.status === 'confirmed' || booking.status === 'done') && booking.payment_status !== 'collected' && booking.payment_status !== 'paid')
    .reduce((sum, booking) => sum + Number(booking.price_snapshot || 0), 0);
  const stillToServe = visible.filter((booking) => booking.status === 'confirmed').length;
  const doneVisits = visible.filter((booking) => booking.status === 'done');
  const earned = doneVisits.reduce((sum, booking) => sum + Number(booking.price_snapshot || 0), 0);
  const focus = salon?.staff.some((person) => person.id === teamFocus) || teamFocus === 'none' ? teamFocus : 'all';
  const shown = !salon?.staff.length || focus === 'all'
    ? listed
    : focus === 'none'
      ? listed.filter((booking) => !booking.staff_id && ['confirmed', 'done', 'pending_payment'].includes(booking.status))
      : listed.filter((booking) => booking.staff_id === focus);
  const headline = istWhen(date);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />} contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        <View style={styles.topBar}>
          <TouchableOpacity style={styles.round} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color="#1E2C26" />
          </TouchableOpacity>
          <View style={styles.topActions}>
            <TouchableOpacity style={styles.topLink} onPress={() => router.push('/owner/salon')} accessibilityRole="button">
              <Ionicons name="settings-outline" size={16} color="#1E2C26" />
              <Text style={styles.topLinkText}>{salonName ? 'Salon settings' : 'Add your salon'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.topLink} onPress={logout} accessibilityRole="button">
              <Ionicons name="log-out-outline" size={16} color="#9C4034" />
              <Text style={styles.signOutText}>Sign out</Text>
            </TouchableOpacity>
          </View>
        </View>
        <Text style={styles.title} numberOfLines={2}>{salonName || 'Salon desk'}</Text>
        <Text style={styles.kicker}>{headline.long} · {listed.length} {listed.length === 1 ? 'booking' : 'bookings'}{due > 0 ? ` · ${inr(due)} still due` : ''}</Text>
        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statNum}>{stillToServe}</Text>
            <Text style={styles.statLabel}>Still to serve</Text>
          </View>
          <View style={[styles.stat, styles.statEarned]}>
            <Text style={styles.statNum} numberOfLines={1}>{inr(earned)}</Text>
            <Text style={styles.statLabel}>Earned · {doneVisits.length} done</Text>
          </View>
        </View>
        <View style={styles.days}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayContent}>
            {days.map((day, index) => {
              const parts = istWhen(day.date);
              const on = date === day.date;
              return (
                <TouchableOpacity key={day.date} style={[styles.dayCard, on && styles.dayCardOn]} onPress={() => { setDate(day.date); setCancelId(null); setMoveId(null); setMoreId(null); setServeId(null); setSlot(''); setLoading(true); }}>
                  <Text style={[styles.dayTop, on && styles.dayTextOn]}>{index === 0 ? 'Today' : parts.weekday}</Text>
                  <Text style={[styles.dayBottom, on && styles.dayTextOn]}>{parts.day} {parts.month}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
        {!loading && salon && isClosedOn(salon.hours, date) ? <Text style={styles.closedNote}>Closed this day.</Text> : null}
        {!loading && salon && salon.staff.length === 0 ? (
          <TouchableOpacity style={styles.teamPrompt} onPress={() => router.push('/owner/salon')} accessibilityRole="button">
            <Ionicons name="people-outline" size={18} color="#1E2C26" />
            <Text style={styles.teamPromptText}>Add your team in Salon settings to track who served whom</Text>
          </TouchableOpacity>
        ) : null}
        {!loading && salon && salon.staff.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters} contentContainerStyle={styles.filterContent}>
            {([{ id: 'all', name: 'Everyone' }, ...salon.staff, { id: 'none', name: 'Unassigned' }] as { id: string; name: string }[]).map((person) => {
              const on = focus === person.id;
              return (
                <TouchableOpacity key={person.id} style={[styles.filterChip, on && styles.filterOn]} onPress={() => { setTeamFocus(person.id); setServeId(null); }} accessibilityRole="button">
                  <Text style={[styles.filterText, on && styles.filterTextOn]}>{person.name}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}
        <Banner message={error} />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 16 }} /> : null}
        {!loading && !salonName && !error ? (
          <TouchableOpacity style={styles.notice} onPress={() => router.push('/owner/salon')}>
            <Text style={styles.noticeTitle}>Your salon is not listed yet</Text>
            <Text style={styles.meta}>Add hours and services so customers can book.</Text>
          </TouchableOpacity>
        ) : null}
        {!loading && salon ? (
          walkIn ? (
            <View style={styles.form}>
              <Text style={styles.formTitle}>Walk-in</Text>
              {isClosedOn(salon.hours, date) ? <Text style={styles.meta}>Closed this day. Pick another day, or change the hours for this salon.</Text> : (
                <>
              <Text style={styles.formLabel}>Name</Text>
              <TextInput style={styles.input} placeholder="Customer name" placeholderTextColor="#8A837A" value={guestName} onChangeText={setGuestName} autoCorrect={false} />
              <Text style={styles.formLabel}>Mobile number</Text>
              <TextInput
                style={styles.input}
                placeholder="10-digit number"
                placeholderTextColor="#8A837A"
                value={guestPhone}
                onChangeText={setGuestPhone}
                keyboardType="number-pad"
                maxLength={10}
                inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
              />
              {salon.staff.length > 0 ? (
                <>
                  <Text style={styles.formLabel}>Stylist, if you want</Text>
                  <View style={styles.serveRow}>
                    {salon.staff.map((person) => (
                      <TouchableOpacity key={person.id} style={[styles.serveChip, walkStaff === person.id && styles.serveChipOn]} onPress={() => setWalkStaff(walkStaff === person.id ? '' : person.id)} accessibilityRole="button">
                        <Text style={[styles.serveChipText, walkStaff === person.id && styles.serveChipTextOn]}>{person.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              ) : null}
              <Text style={styles.formLabel}>Service</Text>
              <ChipRow inset={false}>
                {salon.services.map((service) => (
                  <TouchableOpacity key={service.id} style={[styles.chip, serviceId === service.id && styles.chipOn]} onPress={() => { setServiceId(service.id); setSlot(''); }}>
                    <Text style={[styles.chipText, serviceId === service.id && styles.chipTextOn]}>{service.name}</Text>
                  </TouchableOpacity>
                ))}
              </ChipRow>
              {serviceId ? <Text style={styles.formLabel}>Time</Text> : null}
              {slotsLoading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 8 }} /> : null}
              {serviceId && !slotsLoading && times.length === 0 ? <Text style={styles.meta}>No free time left on this day. The next open time is at least 30 minutes from now.</Text> : null}
              {times.length > 0 ? (
                <ChipRow inset={false}>
                  {times.map((item) => (
                    <TouchableOpacity key={item.start_at} style={[styles.chip, slot === item.start_at && styles.chipOn]} onPress={() => setSlot(item.start_at)}>
                      <Text style={[styles.chipText, slot === item.start_at && styles.chipTextOn]}>{formatSlot(item.start_at)}</Text>
                    </TouchableOpacity>
                  ))}
                </ChipRow>
              ) : null}
              <TouchableOpacity style={[styles.save, saving && styles.disabled]} disabled={saving} onPress={saveWalkIn}>
                <Text style={styles.btnText}>{saving ? 'Saving…' : `Save walk-in${chosenService ? ` · ${inr(chosenService.price_inr)}` : ''}`}</Text>
              </TouchableOpacity>
                </>
              )}
              <TouchableOpacity style={styles.keepWide} onPress={() => { setWalkIn(false); setError(''); }} accessibilityRole="button">
                <Text style={styles.ghostText}>Close</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.walkLink} onPress={() => { setWalkIn(true); setError(''); setMoreId(null); setMoveId(null); setCancelId(null); }} accessibilityRole="button">
              <Ionicons name="add" size={18} color="#1E2C26" />
              <Text style={styles.walkLinkText}>Add a walk-in</Text>
            </TouchableOpacity>
          )
        ) : null}
        {!loading && listed.length > 0 && shown.length === 0 ? <Text style={styles.closedNote}>Nothing in this list today.</Text> : null}
        {!loading && listed.length === 0 && !error ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="calendar-outline" size={42} color="#8A837A" />
            <Text style={styles.emptyTitle}>No bookings for this day</Text>
            <Text style={styles.empty}>New bookings will appear here automatically.</Text>
          </View>
        ) : null}
        {shown.map((booking) => {
          const started = new Date(booking.start_at).getTime() <= Date.now();
          const paid = booking.payment_status === 'collected' || booking.payment_status === 'paid';
          const canPay = (booking.status === 'confirmed' || booking.status === 'done') && !paid;
          const canMove = !started && booking.status === 'confirmed';
          const canCancel = !started && (booking.status === 'confirmed' || booking.status === 'pending_payment');
          const canNoShow = started && booking.status === 'confirmed';
          const canUnpay = booking.payment_status === 'collected' && (booking.status === 'confirmed' || booking.status === 'done');
          const hasMore = canMove || canCancel || canNoShow || canUnpay;
          const open = moreId === booking.id;
          const status = String(booking.status);
          const pillStyle = status === 'cancelled' || status === 'no_show'
            ? [styles.pill, styles.pillBad]
            : status === 'done'
              ? [styles.pill, styles.pillDone]
              : status === 'confirmed' && started
                ? [styles.pill, styles.pillNow]
                : styles.pill;
          const canAssign = ['confirmed', 'done', 'pending_payment'].includes(status) && !!salon?.staff.length;
          return (
            <View key={booking.id} style={styles.card}>
              <View style={styles.main}>
                <View style={styles.timeCol}>
                  <Text style={styles.time}>{deskClock(booking.start_at)}</Text>
                  <Text style={styles.timeDay}>{istWeekday(booking.start_at)}</Text>
                </View>
                <View style={styles.body}>
                  <Text style={styles.name} numberOfLines={1}>{booking.customer_name}</Text>
                  <Text style={styles.meta} numberOfLines={2}>{booking.source === 'walk_in' ? 'Walk-in · ' : ''}{booking.service_name_snapshot} · {inr(Number(booking.price_snapshot || 0))}{paid ? ' · Paid' : ''}</Text>
                  <Text style={styles.meta} numberOfLines={2}>
                    {booking.customer_phone ? <Text style={styles.phone} onPress={() => Linking.openURL(`tel:${booking.customer_phone}`)}>{booking.customer_phone}</Text> : null}
                    {booking.customer_phone ? ' · ' : ''}Ref {booking.reference}
                  </Text>
                  {canAssign ? <Text style={styles.assigned}>{booking.staff_name || 'Not assigned yet'}</Text> : null}
                </View>
                <Text style={pillStyle}>{visitLabel(status, started)}</Text>
              </View>
              {canAssign && serveId === booking.id ? (
                <View style={styles.assignRow}>
                  {salon.staff.map((person) => {
                    const on = booking.staff_id === person.id;
                    return (
                      <TouchableOpacity
                        key={person.id}
                        style={[styles.serveChip, on && styles.serveChipOn]}
                        disabled={staffBusy === booking.id}
                        onPress={() => { setServeId(null); assignStaff(booking.id, on ? null : person.id); }}
                        accessibilityRole="button"
                        accessibilityLabel={on ? `Clear ${person.name}` : `Served by ${person.name}`}
                      >
                        <Text style={[styles.serveChipText, on && styles.serveChipTextOn]}>{person.name}</Text>
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity style={styles.serveChip} onPress={() => setServeId(null)} accessibilityRole="button">
                    <Text style={styles.serveChipText}>Close</Text>
                  </TouchableOpacity>
                </View>
              ) : canAssign ? (
                <TouchableOpacity style={styles.assignLink} onPress={() => { setServeId(booking.id); setMoreId(null); setCancelId(null); }} accessibilityRole="button">
                  <Ionicons name="person-add-outline" size={16} color="#1E2C26" />
                  <Text style={styles.assignText}>Assign stylist</Text>
                </TouchableOpacity>
              ) : null}
              {booking.status === 'confirmed' && started ? (
                <TouchableOpacity style={styles.primaryAction} onPress={() => act(booking.id, 'done')} accessibilityRole="button">
                  <Text style={styles.btnText}>Done</Text>
                </TouchableOpacity>
              ) : null}
              {canPay || hasMore ? (
                <View style={styles.secondaryRow}>
                  {canPay ? (
                    <TouchableOpacity style={styles.action} onPress={() => act(booking.id, 'collect')} accessibilityRole="button">
                      <Text style={styles.ghostText}>Paid {inr(Number(booking.price_snapshot || 0))}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {hasMore ? (
                    <TouchableOpacity style={styles.action} onPress={() => openMore(booking.id)} accessibilityRole="button" accessibilityLabel={open ? 'Close more actions' : 'More actions'}>
                      <Text style={styles.ghostText}>{open ? 'Close' : 'More'}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
              {open ? (
                <View style={styles.moreBox}>
                  {moveId === booking.id ? (
                    <View style={styles.moveBox}>
                      <Text style={styles.formTitle}>New time</Text>
                      <ChipRow inset={false}>
                        {days.map((day) => (
                          <TouchableOpacity key={day.date} style={[styles.chip, moveDate === day.date && styles.chipOn]} onPress={() => { setMoveDate(day.date); setMoveSlot(''); }}>
                            <Text style={[styles.chipText, moveDate === day.date && styles.chipTextOn]}>{day.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </ChipRow>
                      {isClosedOn(salon?.hours, moveDate) ? <Text style={styles.meta}>Closed this day.</Text> : null}
                      {!isClosedOn(salon?.hours, moveDate) && moveLoading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 8 }} /> : null}
                      {!isClosedOn(salon?.hours, moveDate) && !moveLoading && moveTimes.length === 0 ? <Text style={styles.meta}>No free time left on this day.</Text> : null}
                      {moveTimes.length > 0 ? (
                        <ChipRow inset={false}>
                          {moveTimes.map((item) => (
                            <TouchableOpacity key={item.start_at} style={[styles.chip, moveSlot === item.start_at && styles.chipOn]} onPress={() => setMoveSlot(item.start_at)}>
                              <Text style={[styles.chipText, moveSlot === item.start_at && styles.chipTextOn]}>{formatSlot(item.start_at)}</Text>
                            </TouchableOpacity>
                          ))}
                        </ChipRow>
                      ) : null}
                      <TouchableOpacity style={[styles.save, (!moveSlot || moveSaving) && styles.disabled]} disabled={!moveSlot || moveSaving} onPress={saveMove}>
                        <Text style={styles.btnText}>{moveSaving ? 'Saving…' : 'Save new time'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.keepWide} onPress={() => { setMoveId(null); setMoveSlot(''); setError(''); }} accessibilityRole="button">
                        <Text style={styles.ghostText}>Close</Text>
                      </TouchableOpacity>
                    </View>
                  ) : cancelId === booking.id && canCancel ? (
                    <View style={styles.confirmActions}>
                      <TouchableOpacity style={styles.confirmDanger} onPress={() => act(booking.id, 'cancel')} accessibilityRole="button"><Text style={styles.btnText}>Cancel this visit</Text></TouchableOpacity>
                      <TouchableOpacity style={styles.confirmKeep} onPress={() => setCancelId(null)} accessibilityRole="button"><Text style={styles.ghostText}>Keep it</Text></TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      {canMove ? (
                        <TouchableOpacity style={styles.moreAction} onPress={() => { setMoveId(booking.id); setMoveDate(date); setMoveSlot(''); setCancelId(null); setWalkIn(false); setError(''); }} accessibilityRole="button">
                          <Text style={styles.ghostText}>Change time</Text>
                        </TouchableOpacity>
                      ) : null}
                      {canNoShow ? (
                        <TouchableOpacity style={styles.moreAction} onPress={() => act(booking.id, 'no-show')} accessibilityRole="button">
                          <Text style={styles.ghostText}>No-show</Text>
                        </TouchableOpacity>
                      ) : null}
                      {canUnpay ? (
                        <TouchableOpacity style={styles.moreAction} onPress={() => act(booking.id, 'uncollect')} accessibilityRole="button">
                          <Text style={styles.ghostText}>Not paid yet</Text>
                        </TouchableOpacity>
                      ) : null}
                      {canCancel ? (
                        <TouchableOpacity style={styles.moreAction} onPress={() => setCancelId(booking.id)} accessibilityRole="button">
                          <Text style={styles.ghostText}>Cancel visit</Text>
                        </TouchableOpacity>
                      ) : null}
                    </>
                  )}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {Platform.OS === 'ios' ? (
        <InputAccessoryView nativeID={phoneAccessoryId}>
          <View style={styles.accessory}>
            <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={8}>
              <Text style={styles.accessoryText}>Done</Text>
            </TouchableOpacity>
          </View>
        </InputAccessoryView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  topActions: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12 },
  topLink: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  topLinkText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  signOutText: { color: '#9C4034', fontFamily: font.semibold, fontSize: 13 },
  kicker: { fontFamily: font.regular, color: '#5E5952', fontSize: 14, marginTop: 4 },
  title: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26', marginTop: 14 },
  stats: { flexDirection: 'row', gap: 10, marginTop: 14 },
  stat: { flex: 1, minWidth: 0, backgroundColor: '#D5E6D8', borderRadius: 18, paddingVertical: 14, paddingHorizontal: 14 },
  statEarned: { backgroundColor: colors.copperWash },
  statNum: { fontFamily: font.extrabold, fontSize: 26, color: '#1E2C26' },
  statLabel: { fontFamily: font.medium, fontSize: 13, color: '#1E2C26', marginTop: 2 },
  days: { marginTop: 16, width: '100%', maxWidth: '100%', overflow: 'hidden' },
  dayContent: { paddingRight: 4 },
  dayCard: { width: 74, height: 72, borderRadius: 18, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  dayCardOn: { backgroundColor: '#1E2C26' },
  dayTop: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 13 },
  dayBottom: { fontFamily: font.medium, color: '#5E5952', fontSize: 12, marginTop: 2 },
  dayTextOn: { color: '#F7F1E8' },
  closedNote: { color: '#5E5952', fontFamily: font.medium, marginTop: 8 },
  teamPrompt: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 16 },
  teamPromptText: { flex: 1, color: '#1E2C26', fontFamily: font.semibold, fontSize: 15, lineHeight: 21 },
  filters: { marginTop: 16, maxWidth: '100%' },
  filterContent: { paddingRight: 8 },
  filterChip: { backgroundColor: '#EBE3D6', borderRadius: 20, paddingHorizontal: 14, minHeight: 36, alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  filterOn: { backgroundColor: '#1E2C26' },
  filterText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  filterTextOn: { color: '#F7F1E8' },
  serveRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  serveChip: { backgroundColor: '#EBE3D6', borderRadius: 16, paddingHorizontal: 12, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  serveChipOn: { backgroundColor: '#1E2C26' },
  serveChipText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  serveChipTextOn: { color: '#F7F1E8' },
  walkLink: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, marginTop: 4 },
  walkLinkText: { color: '#1E2C26', fontFamily: font.semibold },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextOn: { color: '#F7F1E8' },
  notice: { backgroundColor: '#fff', borderRadius: 18, padding: 16, marginTop: 16 },
  noticeTitle: { fontFamily: font.semibold, color: '#1E2C26' },
  emptyWrap: { alignItems: 'center', paddingTop: 36, paddingHorizontal: 12 },
  emptyTitle: { fontFamily: font.bold, fontSize: 18, color: '#1E2C26', marginTop: 12, textAlign: 'center' },
  empty: { color: '#5E5952', fontFamily: font.regular, lineHeight: 20, marginTop: 6, textAlign: 'center' },
  form: { backgroundColor: '#fff', borderRadius: 18, padding: 14, marginTop: 16 },
  formTitle: { fontFamily: font.bold, color: '#1E2C26', fontSize: 18, marginBottom: 10 },
  formLabel: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 6, marginBottom: 8 },
  input: { backgroundColor: '#F7F1E8', borderRadius: 12, padding: 14, marginBottom: 10, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  save: { minHeight: 48, backgroundColor: '#1E2C26', borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  walkBtn: { minHeight: 48, backgroundColor: '#D5E6D8', borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  keepWide: { minHeight: 48, backgroundColor: '#D5E6D8', borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  moreAction: { minHeight: 48, backgroundColor: '#fff', borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  disabled: { opacity: 0.5 },
  moveBox: { backgroundColor: '#fff', borderRadius: 14, padding: 12 },
  moreBox: { backgroundColor: '#F7F1E8', borderRadius: 14, padding: 12, marginTop: 12 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  card: { backgroundColor: '#F3EADF', borderRadius: 18, padding: 16, marginTop: 14 },
  main: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  timeCol: { width: 92, alignItems: 'flex-start', paddingTop: 2 },
  time: { fontFamily: font.bold, color: '#1E2C26', fontSize: 15 },
  timeDay: { fontFamily: font.regular, color: '#5E5952', fontSize: 12, marginTop: 2 },
  body: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontFamily: font.bold, color: '#1E2C26' },
  pill: { flexShrink: 0, backgroundColor: '#D5E6D8', color: '#1E2C26', overflow: 'hidden', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, fontFamily: font.semibold, fontSize: 12 },
  pillDone: { backgroundColor: '#E4D8C8', color: '#5E5952' },
  pillNow: { backgroundColor: '#1E2C26', color: '#F7F1E8' },
  pillBad: { backgroundColor: '#9C4034', color: '#F7F1E8' },
  meta: { color: '#5E5952', marginTop: 4, fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  phone: { color: '#1E2C26', fontFamily: font.semibold },
  assigned: { color: '#5E5952', fontFamily: font.medium, fontSize: 13, marginTop: 6 },
  assignLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, marginTop: 6 },
  assignText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  assignRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 12 },
  primaryAction: { marginTop: 12, minHeight: 48, backgroundColor: '#1E2C26', borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  secondaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  action: { flexGrow: 1, flexBasis: '46%', minHeight: 44, backgroundColor: '#D5E6D8', borderRadius: 22, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  confirmActions: { marginTop: 8, gap: 8 },
  confirmDanger: { minHeight: 48, borderRadius: 24, backgroundColor: '#1E2C26', alignItems: 'center', justifyContent: 'center' },
  confirmKeep: { minHeight: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold },
  ghostText: { color: '#1E2C26', fontFamily: font.semibold },
});
