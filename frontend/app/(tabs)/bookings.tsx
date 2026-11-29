import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator, TextInput, Keyboard, Platform, InputAccessoryView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, bearer } from '../../lib/api';
import { clearSecret, saveSecret } from '../../lib/session';
import { requestOtp, verifyOtp } from '../../lib/otpAuth';
import { font } from '../../lib/theme';
import { formatSlot, formatWhen } from '../../lib/time';
import { shortWaitLabel, type WaitInfo } from '../../lib/waitBadge';
import { Banner } from '../../components/Banner';
import { LegalFooter } from '../../components/LegalFooter';
import { SalonMark } from '../../components/SalonMark';

function bookingDayParts(iso: string) {
  const when = new Date(iso);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options }).format(when);
  return {
    weekday: format({ weekday: 'short' }),
    day: format({ day: 'numeric' }),
    month: format({ month: 'short' }),
    time: formatSlot(iso),
  };
}

function statusLabel(booking: any): string {
  if (booking.status === 'confirmed') return booking.fulfillment === 'queue' ? 'Queued' : 'Upcoming';
  if (booking.status === 'pending_payment') return 'Payment due';
  if (booking.status === 'done') return booking.rating == null ? 'Rate visit' : `Rated ${booking.rating}`;
  if (booking.status === 'no_show') return 'No-show';
  if (booking.status === 'cancelled') return 'Cancelled';
  return String(booking.status || '').replace(/_/g, ' ');
}

export default function Bookings() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [bookings, setBookings] = useState<any[]>([]);
  const [queueEntries, setQueueEntries] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [guestBookingEnabled, setGuestBookingEnabled] = useState(false);
  const [otpAuthEnabled, setOtpAuthEnabled] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devCodeHint, setDevCodeHint] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const phoneAccessoryId = 'strand-bookings-phone-done';

  useEffect(() => {
    AsyncStorage.getItem('guest_name').then((value) => { if (value) setName(value); });
    AsyncStorage.getItem('guest_phone').then((value) => { if (value) setPhone(value); });
  }, []);

  const load = useCallback(async () => {
    const [{ token, headers }, config] = await Promise.all([
      bearer('user_token'),
      api<{ guest_booking_enabled: boolean; otp_auth_enabled?: boolean }>('/api/config'),
    ]);
    setGuestBookingEnabled(Boolean(config.ok && config.data?.guest_booking_enabled));
    setOtpAuthEnabled(Boolean(config.ok && config.data?.otp_auth_enabled));
    setSignedIn(Boolean(token));
    if (!token) {
      setBookings([]);
      setQueueEntries([]);
      setError('');
      setLoading(false);
      return;
    }
    const [res, queueRes] = await Promise.all([
      api<any[]>('/api/bookings/mine', { headers }),
      api<{ entries: any[] }>('/api/queue/mine', { headers }),
    ]);
    if (!res.ok) {
      setError(res.error);
      setBookings([]);
    } else {
      setError('');
      setBookings(Array.isArray(res.data) ? res.data : []);
    }
    if (queueRes.ok && Array.isArray(queueRes.data?.entries)) {
      setQueueEntries(queueRes.data.entries.filter((row) => row.status === 'waiting' || row.status === 'in_service'));
    } else {
      setQueueEntries([]);
    }
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const sendBookingsOtp = async () => {
    Keyboard.dismiss();
    setError('');
    if (name.trim().length < 2) {
      setError('Enter your name');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setError('Phone must be 10 digits starting with 6-9');
      return;
    }
    setBusy(true);
    try {
      const res = await requestOtp(phone, name.trim());
      if (!res.ok) {
        setError(res.error || 'Could not send code');
        return;
      }
      setOtpSent(true);
      setDevCodeHint(res.data?.dev_code ? String(res.data.dev_code) : '');
      if (res.data?.dev_code) setOtpCode(res.data.dev_code);
    } finally {
      setBusy(false);
    }
  };

  const findBookings = async () => {
    Keyboard.dismiss();
    setError('');
    if (name.trim().length < 2) {
      setError('Enter your name');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setError('Phone must be 10 digits starting with 6-9');
      return;
    }
    if (otpAuthEnabled && !otpSent) {
      await sendBookingsOtp();
      return;
    }
    setBusy(true);
    try {
      if (otpAuthEnabled) {
        if (!/^\d{4,8}$/.test(otpCode.trim())) {
          setError('Enter the SMS code');
          return;
        }
        const verified = await verifyOtp(phone, otpCode.trim(), name.trim());
        if (!verified.ok || !verified.data?.token) {
          setError(verified.error || 'Could not verify code');
          return;
        }
        setOtpSent(false);
        setOtpCode('');
        setDevCodeHint('');
        await load();
        return;
      }
      const guest = await api<{ token: string }>('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), phone }),
      });
      if (!guest.ok || !guest.data?.token) {
        setError(guest.error);
        return;
      }
      await saveSecret('user_token', guest.data.token);
      await AsyncStorage.multiSet([['guest_name', name.trim()], ['guest_phone', phone]]);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const useAnotherNumber = async () => {
    await clearSecret('user_token');
    setBookings([]);
    setQueueEntries([]);
    setSignedIn(false);
    setConfirmDelete(false);
    setOtpSent(false);
    setOtpCode('');
    setDevCodeHint('');
    setError('');
  };

  const deleteAccount = async () => {
    setError('');
    setDeleting(true);
    const { headers } = await bearer('user_token');
    const res = await api('/api/auth/account', { method: 'DELETE', headers });
    setDeleting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await clearSecret('user_token');
    setBookings([]);
    setSignedIn(false);
    setConfirmDelete(false);
    setError('');
  };

  // Live queue visits already have a green In-queue card — hide their linked booking from appointment lists.
  const activeQueueBookingIds = new Set(
    queueEntries.map((entry) => entry.booking_id).filter((id): id is string => Boolean(id)),
  );
  const listable = bookings.filter((booking) => {
    if (activeQueueBookingIds.has(booking.id)) return false;
    if (booking.fulfillment === 'queue' && booking.status === 'confirmed') return false;
    return true;
  });
  const upcomingBookings = listable.filter((booking) => {
    const upcoming = new Date(booking.start_at).getTime() > Date.now()
      && (booking.status === 'confirmed' || booking.status === 'pending_payment');
    return upcoming;
  });
  const pastBookings = listable.filter((booking) => !upcomingBookings.includes(booking));
  const shown = tab === 'upcoming' ? upcomingBookings : pastBookings;

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        contentInset={Platform.OS === 'ios' ? { top: 0, left: 0, right: 0, bottom: 0 } : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        <View style={styles.heading}>
          <SalonMark size={28} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.kicker}>YOUR VISITS</Text>
            <Text style={styles.title}>My bookings</Text>
            <Text style={styles.subtitle}>
              {signedIn
                ? 'Live queue and booked visits in one place.'
                : 'Verify your phone to see queue places and appointments.'}
            </Text>
          </View>
        </View>
        {signedIn ? (
          <View style={styles.segment}>
            {([
              { key: 'upcoming' as const, label: 'Upcoming', count: upcomingBookings.length + queueEntries.length },
              { key: 'past' as const, label: 'Past', count: pastBookings.length },
            ]).map((item) => (
              <TouchableOpacity
                key={item.key}
                style={[styles.segmentBtn, tab === item.key && styles.segmentOn]}
                onPress={() => setTab(item.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: tab === item.key }}
                accessibilityLabel={`${item.label}, ${item.count}`}
              >
                <Text style={[styles.segmentText, tab === item.key && styles.segmentTextOn]}>
                  {item.label}
                  {item.count > 0 ? ` · ${item.count}` : ''}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        <Banner message={error} />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 16 }} /> : null}
        {!loading && signedIn && tab === 'upcoming' && queueEntries.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>Live now</Text>
            {queueEntries.map((entry) => {
              const waitCopy = entry.wait ? shortWaitLabel(entry.wait as WaitInfo) : '';
              return (
                <TouchableOpacity
                  key={entry.id}
                  style={styles.queueCard}
                  onPress={() => router.push(`/queue/${entry.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open live queue at ${entry.salon_name || 'salon'}`}
                >
                  <View style={styles.queueTop}>
                    <View style={styles.queueBadge}>
                      <Text style={styles.queueBadgeText}>{entry.status === 'in_service' ? 'In chair' : 'In queue'}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color="#5E5952" />
                  </View>
                  <Text style={styles.queueTitle} numberOfLines={1}>{entry.salon_name || 'Salon'}</Text>
                  <Text style={styles.queueMeta} numberOfLines={2}>
                    {entry.service_name || 'Service'}
                    {entry.status === 'waiting' && entry.position ? ` · #${entry.position} in line` : ''}
                    {waitCopy ? ` · ${waitCopy}` : ''}
                  </Text>
                  <Text style={styles.queueAction}>Open live ticket</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
        {!loading && !signedIn ? (
          !(guestBookingEnabled || otpAuthEnabled) ? (
            <View style={styles.emptyWrap}>
              <View style={styles.emptyIcon}>
                <Ionicons name="shield-checkmark-outline" size={22} color="#5E5952" />
              </View>
              <Text style={styles.emptyTitle}>Phone verification required</Text>
              <Text style={styles.empty}>
                Booking history needs customer phone verification on this server. You can still browse salons on Discover.
              </Text>
              <TouchableOpacity style={styles.btn} onPress={() => router.push('/discover')} accessibilityRole="button">
                <Text style={styles.btnText}>Browse salons</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.signInCard}>
              <View style={styles.signInHead}>
                <Text style={styles.signInKicker}>SIGN IN</Text>
                <Text style={styles.emptyTitle}>See your bookings</Text>
                <Text style={styles.empty}>
                  {otpAuthEnabled
                    ? 'Use the same mobile number you used to join the queue or book.'
                    : 'Use the same name and mobile number you booked with.'}
                </Text>
              </View>
              <Text style={styles.field}>Name</Text>
              <TextInput
                style={styles.input}
                placeholder="Your name"
                placeholderTextColor="#8A837A"
                value={name}
                onChangeText={setName}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => phoneRef.current?.focus()}
                accessibilityLabel="Your name"
              />
              <Text style={styles.field}>Mobile number</Text>
              <TextInput
                ref={phoneRef}
                style={styles.input}
                placeholder="10-digit Indian mobile"
                placeholderTextColor="#8A837A"
                value={phone}
                onChangeText={(value) => { setPhone(value); setOtpSent(false); setDevCodeHint(''); }}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={10}
                inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
                accessibilityLabel="Mobile number"
              />
              {otpAuthEnabled && otpSent ? (
                <>
                  <Text style={styles.field}>SMS code</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="6-digit code"
                    placeholderTextColor="#8A837A"
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={8}
                    accessibilityLabel="SMS code"
                  />
                  {devCodeHint ? <Text style={styles.devHint}>Local test code: {devCodeHint}</Text> : null}
                  <TouchableOpacity onPress={sendBookingsOtp} disabled={busy} accessibilityRole="button" accessibilityLabel="Resend code" hitSlop={6}>
                    <Text style={styles.link}>Resend code</Text>
                  </TouchableOpacity>
                </>
              ) : null}
              <TouchableOpacity
                style={[styles.btn, busy && styles.disabled]}
                disabled={busy}
                onPress={findBookings}
                accessibilityRole="button"
                accessibilityLabel={otpAuthEnabled && !otpSent ? 'Send code' : otpAuthEnabled ? 'Verify & show bookings' : 'Show my bookings'}
              >
                <Text style={styles.btnText}>
                  {busy
                    ? (otpAuthEnabled && !otpSent ? 'Sending…' : 'Looking…')
                    : otpAuthEnabled && !otpSent
                      ? 'Send code'
                      : otpAuthEnabled
                        ? 'Verify & show bookings'
                        : 'Show my bookings'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryLink} onPress={() => router.push('/discover')} accessibilityRole="button">
                <Text style={styles.linkMuted}>Browse salons instead</Text>
              </TouchableOpacity>
            </View>
          )
        ) : null}
        {!loading && signedIn && shown.length === 0 && !(tab === 'upcoming' && queueEntries.length > 0) && !error ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <Ionicons name={tab === 'upcoming' ? 'calendar-outline' : 'time-outline'} size={22} color="#5E5952" />
            </View>
            <Text style={styles.emptyTitle}>{tab === 'upcoming' ? 'No upcoming visits' : 'No past visits yet'}</Text>
            <Text style={styles.empty}>
              {tab === 'upcoming'
                ? 'When you join a queue or book for later, it will show up here with time, salon, and price.'
                : 'Finished, cancelled, and rated visits appear here after your appointment.'}
            </Text>
            {tab === 'upcoming' ? (
              <TouchableOpacity style={styles.btn} onPress={() => router.push('/discover')} accessibilityRole="button">
                <Text style={styles.btnText}>Find a salon</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {!loading && signedIn && shown.length > 0 ? (
          <View style={styles.sectionBlock}>
            {tab === 'upcoming' && queueEntries.length > 0 ? (
              <Text style={styles.sectionLabel}>Booked for later</Text>
            ) : null}
            {shown.map((booking) => {
              const day = bookingDayParts(booking.start_at);
              const label = statusLabel(booking);
              const bad = booking.status === 'cancelled' || booking.status === 'no_show';
              const rate = booking.status === 'done' && booking.rating == null;
              return (
                <TouchableOpacity
                  key={booking.id}
                  style={styles.card}
                  onPress={() => router.push(`/booking/${booking.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${booking.service_name_snapshot || 'Visit'} at ${booking.salon_name || 'salon'}, ${formatWhen(booking.start_at)}, ${label}`}
                >
                  <View style={styles.whenCol}>
                    <Text style={styles.whenWeekday}>{day.weekday}</Text>
                    <Text style={styles.whenDay}>{day.day}</Text>
                    <Text style={styles.whenMonth}>{day.month}</Text>
                    <Text style={styles.clock}>{day.time}</Text>
                  </View>
                  <View style={styles.body}>
                    <View style={styles.cardTop}>
                      <Text style={styles.service} numberOfLines={1}>{booking.service_name_snapshot || 'Service'}</Text>
                      <View style={[styles.pill, bad && styles.pillBad, rate && styles.pillRate]}>
                        <Text style={[styles.pillText, bad && styles.pillTextOn]} numberOfLines={1}>{label}</Text>
                      </View>
                    </View>
                    {booking.salon_name ? (
                      <Text style={styles.meta} numberOfLines={1}>
                        {booking.salon_name}{booking.salon_area ? ` · ${booking.salon_area}` : ''}
                      </Text>
                    ) : null}
                    <Text style={styles.meta} numberOfLines={1}>
                      {booking.fulfillment === 'queue' ? 'Walk-in queue' : 'Appointment'}
                      {booking.price_snapshot != null ? ` · ₹${booking.price_snapshot}` : ''}
                      {booking.payment_mode === 'online' ? ' · Paid online' : ' · Pay at salon'}
                    </Text>
                    {booking.reference ? <Text style={styles.ref}>Ref {booking.reference}</Text> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#8A837A" />
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
        {!loading && signedIn ? (
          <View style={styles.accountBox}>
            <Text style={styles.sectionLabel}>Account</Text>
            <TouchableOpacity style={styles.accountRow} onPress={useAnotherNumber} accessibilityRole="button">
              <Text style={styles.accountRowText}>Use another number</Text>
              <Ionicons name="chevron-forward" size={16} color="#8A837A" />
            </TouchableOpacity>
            <TouchableOpacity style={styles.accountRow} onPress={() => router.push('/support')} accessibilityRole="button">
              <Text style={styles.accountRowText}>Support & my data</Text>
              <Ionicons name="chevron-forward" size={16} color="#8A837A" />
            </TouchableOpacity>
            {!confirmDelete ? (
              <TouchableOpacity style={styles.accountRow} onPress={() => setConfirmDelete(true)} accessibilityRole="button">
                <Text style={styles.dangerLink}>Delete my account</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.deleteConfirm}>
                <Text style={styles.emptyLeft}>This deletes your Spalon customer profile, signs you out, and cancels upcoming visits. Past booking records needed by salons may be kept for a limited time.</Text>
                <TouchableOpacity style={[styles.btn, styles.dangerBtn, deleting && styles.disabled]} disabled={deleting} onPress={deleteAccount} accessibilityRole="button">
                  <Text style={styles.btnText}>{deleting ? 'Deleting…' : 'Yes, delete my account'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setConfirmDelete(false)} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.link}>Keep my account</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}
        <LegalFooter />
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  listContent: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32 },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 2 },
  kicker: { color: '#5E5952', fontFamily: font.semibold, fontSize: 10, letterSpacing: 1.1, textTransform: 'uppercase' },
  title: { fontSize: 20, fontFamily: font.bold, color: '#1E2C26', letterSpacing: -0.4, marginTop: 1 },
  subtitle: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, marginTop: 1, lineHeight: 17 },
  segment: {
    flexDirection: 'row',
    backgroundColor: 'rgba(30, 44, 38, 0.06)',
    borderRadius: 12,
    padding: 2,
    marginTop: 12,
    marginBottom: 4,
  },
  segmentBtn: { flex: 1, minHeight: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#FFFEFB' },
  segmentText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  segmentTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  sectionBlock: { marginTop: 8 },
  sectionLabel: {
    color: '#8A837A',
    fontFamily: font.semibold,
    fontSize: 12,
    marginTop: 8,
    marginBottom: 4,
  },
  emptyWrap: {
    alignItems: 'center',
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: '#F7F4EE',
    borderRadius: 18,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#D0C6B6',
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
  },
  signInCard: {
    backgroundColor: '#F7F4EE',
    borderRadius: 18,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 16,
  },
  signInHead: { marginBottom: 4 },
  signInKicker: { color: '#8A837A', fontFamily: font.semibold, fontSize: 10, letterSpacing: 1.1 },
  emptyTitle: { fontFamily: font.bold, fontSize: 17, color: '#1E2C26', marginTop: 6, letterSpacing: -0.3 },
  empty: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, lineHeight: 19, fontSize: 13 },
  emptyLeft: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19, fontSize: 13, textAlign: 'left' },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 6, fontSize: 13 },
  devHint: { color: '#9A5724', fontFamily: font.medium, fontSize: 13, marginTop: 8 },
  queueCard: {
    backgroundColor: '#E7F0E9',
    borderRadius: 16,
    padding: 14,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#B7CFBD',
  },
  queueTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  queueBadge: { alignSelf: 'flex-start', backgroundColor: '#1E2C26', borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  queueBadgeText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 11 },
  queueTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
  queueMeta: { color: '#5E5952', fontFamily: font.medium, fontSize: 13, marginTop: 4, lineHeight: 18 },
  queueAction: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13, marginTop: 10 },
  card: {
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    padding: 12,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#D0C6B6',
  },
  whenCol: {
    width: 64,
    minHeight: 72,
    borderRadius: 12,
    backgroundColor: '#F3EADF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  whenWeekday: { fontFamily: font.medium, color: '#8A837A', fontSize: 11 },
  whenDay: { fontFamily: font.bold, color: '#1E2C26', fontSize: 18, marginTop: 1, letterSpacing: -0.3 },
  whenMonth: { fontFamily: font.medium, color: '#5E5952', fontSize: 11 },
  clock: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 11, marginTop: 4 },
  body: { flex: 1, minWidth: 0 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ref: { fontFamily: font.medium, color: '#8A837A', letterSpacing: 0.4, marginTop: 4, fontSize: 11 },
  pill: {
    flexShrink: 0,
    backgroundColor: 'rgba(30, 44, 38, 0.08)',
    overflow: 'hidden',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pillBad: { backgroundColor: '#9C4034' },
  pillRate: { backgroundColor: '#F4E0C8' },
  pillText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 11 },
  pillTextOn: { color: '#F7F1E8' },
  service: { flex: 1, minWidth: 0, fontFamily: font.bold, color: '#1E2C26', fontSize: 15 },
  meta: { color: '#5E5952', marginTop: 3, fontFamily: font.regular, fontSize: 12, lineHeight: 17 },
  btn: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
    backgroundColor: '#1E2C26',
    borderRadius: 14,
    minHeight: 48,
  },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 15 },
  input: {
    backgroundColor: '#FFFEFB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    paddingHorizontal: 14,
    minHeight: 46,
    fontFamily: font.regular,
    color: '#1E2C26',
    fontSize: 16,
  },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginTop: 12, fontSize: 14 },
  linkMuted: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  secondaryLink: { alignSelf: 'center', marginTop: 12, paddingVertical: 4 },
  dangerLink: { color: '#9C4034', fontFamily: font.semibold, fontSize: 14 },
  accountBox: { marginTop: 16, marginBottom: 8 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#D0C6B6',
  },
  accountRowText: { color: '#1E2C26', fontFamily: font.medium, fontSize: 14 },
  deleteConfirm: {
    marginTop: 12,
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    padding: 14,
  },
  dangerBtn: { backgroundColor: '#9C4034' },
  disabled: { opacity: 0.5 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
});
