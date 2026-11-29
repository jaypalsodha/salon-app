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
import { Banner } from '../../components/Banner';
import { LegalFooter } from '../../components/LegalFooter';
import { SalonMark } from '../../components/SalonMark';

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
  const shown = bookings.filter((booking) => {
    if (activeQueueBookingIds.has(booking.id)) return false;
    if (booking.fulfillment === 'queue' && booking.status === 'confirmed') return false;
    const upcoming = new Date(booking.start_at).getTime() > Date.now() && (booking.status === 'confirmed' || booking.status === 'pending_payment');
    return tab === 'upcoming' ? upcoming : !upcoming;
  });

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
            <Text style={styles.subtitle}>Appointments and visits, all in one place.</Text>
          </View>
        </View>
        {signedIn ? (
          <View style={styles.segment}>
            {(['upcoming', 'past'] as const).map((key) => (
              <TouchableOpacity
                key={key}
                style={[styles.segmentBtn, tab === key && styles.segmentOn]}
                onPress={() => setTab(key)}
                accessibilityRole="button"
                accessibilityState={{ selected: tab === key }}
              >
                <Text style={[styles.segmentText, tab === key && styles.segmentTextOn]}>{key === 'upcoming' ? 'Upcoming' : 'Past'}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        <Banner message={error} />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 16 }} /> : null}
        {!loading && signedIn && queueEntries.length > 0 ? (
          <View style={{ marginBottom: 4 }}>
            {queueEntries.map((entry) => (
              <TouchableOpacity
                key={entry.id}
                style={styles.queueCard}
                onPress={() => router.push(`/queue/${entry.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open live queue at ${entry.salon_name || 'salon'}`}
              >
                <View style={styles.queueBadge}>
                  <Text style={styles.queueBadgeText}>{entry.status === 'in_service' ? 'In chair' : 'In queue'}</Text>
                </View>
                <Text style={styles.queueTitle} numberOfLines={1}>
                  {entry.salon_name || 'Salon'}
                  {entry.status === 'waiting' && entry.position ? ` · #${entry.position}` : ''}
                </Text>
                <Text style={styles.queueMeta} numberOfLines={1}>
                  {entry.service_name || 'Service'}
                  {entry.wait?.label ? ` · ${entry.wait.label}` : ''}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        {!loading && !signedIn ? (
          !(guestBookingEnabled || otpAuthEnabled) ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="shield-checkmark-outline" size={40} color="#8A837A" />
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
                <Ionicons name="person-circle-outline" size={40} color="#8A837A" />
                <Text style={styles.emptyTitle}>See your bookings</Text>
                <Text style={styles.empty}>
                  {otpAuthEnabled
                    ? 'Verify the same mobile number you used to join or book.'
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
                placeholder="10-digit number"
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
                  <TouchableOpacity onPress={sendBookingsOtp} disabled={busy} accessibilityRole="button" accessibilityLabel="Resend code">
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
            </View>
          )
        ) : null}
        {!loading && signedIn && shown.length === 0 && !error ? (
          <View style={styles.emptyWrap}>
            <Ionicons name={tab === 'upcoming' ? 'calendar-outline' : 'time-outline'} size={40} color="#8A837A" />
            <Text style={styles.emptyTitle}>{tab === 'upcoming' ? 'No upcoming bookings' : 'No past bookings'}</Text>
            <Text style={styles.empty}>{tab === 'upcoming' ? 'New bookings will appear here.' : 'Finished visits show up here.'}</Text>
            {tab === 'upcoming' ? (
              <TouchableOpacity style={styles.btn} onPress={() => router.push('/discover')}>
                <Text style={styles.btnText}>Find a salon</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {shown.map((booking) => (
          <TouchableOpacity key={booking.id} style={styles.card} onPress={() => router.push(`/booking/${booking.id}`)}>
            <View style={styles.whenCol}>
              <Text style={styles.clock}>{formatSlot(booking.start_at)}</Text>
            </View>
            <View style={styles.body}>
              <Text style={styles.service} numberOfLines={1}>{booking.service_name_snapshot}</Text>
              {booking.salon_name ? <Text style={styles.meta} numberOfLines={1}>{booking.salon_name}{booking.salon_area ? ` · ${booking.salon_area}` : ''}</Text> : null}
              <Text style={styles.meta} numberOfLines={1}>{formatWhen(booking.start_at)} · ₹{booking.price_snapshot}</Text>
              <Text style={styles.ref}>{booking.reference}</Text>
            </View>
            <Text style={[styles.pill, (booking.status === 'cancelled' || booking.status === 'no_show') && styles.pillBad, booking.status === 'done' && booking.rating == null && styles.pillRate]} numberOfLines={1}>
              {booking.status === 'confirmed'
                ? 'Coming'
                : booking.status === 'done'
                  ? (booking.rating == null ? 'Rate visit' : `Rated ${booking.rating}`)
                  : booking.status === 'no_show'
                    ? 'No-show'
                    : booking.status === 'cancelled'
                      ? 'Cancelled'
                      : String(booking.status).replace(/_/g, ' ')}
            </Text>
          </TouchableOpacity>
        ))}
        {!loading && signedIn ? (
          <View style={styles.accountBox}>
            <TouchableOpacity onPress={useAnotherNumber}><Text style={styles.link}>Use another number</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => router.push('/support')}><Text style={styles.link}>Contact support or request my data</Text></TouchableOpacity>
            {!confirmDelete ? (
              <TouchableOpacity onPress={() => setConfirmDelete(true)}><Text style={styles.dangerLink}>Delete my account</Text></TouchableOpacity>
            ) : (
              <View style={styles.deleteConfirm}>
                <Text style={styles.empty}>This deletes your Spalon customer profile, signs you out, and cancels upcoming visits. Past booking records needed by salons may be kept for a limited time.</Text>
                <TouchableOpacity style={[styles.btn, styles.dangerBtn, deleting && styles.disabled]} disabled={deleting} onPress={deleteAccount}>
                  <Text style={styles.btnText}>{deleting ? 'Deleting…' : 'Yes, delete my account'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setConfirmDelete(false)}><Text style={styles.link}>Keep my account</Text></TouchableOpacity>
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
  subtitle: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, marginTop: 1 },
  segment: {
    flexDirection: 'row',
    backgroundColor: 'rgba(30, 44, 38, 0.06)',
    borderRadius: 12,
    padding: 2,
    marginTop: 10,
    marginBottom: 2,
  },
  segmentBtn: { flex: 1, minHeight: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#FFFEFB' },
  segmentText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  segmentTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  emptyWrap: {
    alignItems: 'center',
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 16,
    backgroundColor: '#FFFEFB',
    borderRadius: 22,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#E8E0D3',
  },
  signInCard: {
    backgroundColor: '#FFFEFB',
    borderRadius: 22,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 18,
  },
  signInHead: { alignItems: 'center', marginBottom: 4 },
  emptyTitle: { fontFamily: font.bold, fontSize: 18, color: '#1E2C26', marginTop: 8, textAlign: 'center', letterSpacing: -0.3 },
  empty: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, lineHeight: 20, textAlign: 'center' },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 6 },
  devHint: { color: '#9A5724', fontFamily: font.medium, fontSize: 13, marginTop: 8 },
  queueCard: { backgroundColor: '#D5E6D8', borderRadius: 20, padding: 16, marginTop: 10, borderWidth: 1, borderColor: '#A9C7B0' },
  queueBadge: { alignSelf: 'flex-start', backgroundColor: '#1E2C26', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 8 },
  queueBadgeText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 11 },
  queueTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 17 },
  queueMeta: { color: '#5E5952', fontFamily: font.medium, fontSize: 13, marginTop: 4 },
  card: { backgroundColor: '#FFFEFB', borderRadius: 20, padding: 14, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: '#E8E0D3' },
  whenCol: { width: 72, minHeight: 54, borderRadius: 14, backgroundColor: '#F3EADF', alignItems: 'center', justifyContent: 'center' },
  clock: { fontFamily: font.bold, color: '#1E2C26', fontSize: 13 },
  body: { flex: 1, minWidth: 0 },
  ref: { fontFamily: font.medium, color: '#8A837A', letterSpacing: 0.6, marginTop: 4, fontSize: 12 },
  pill: { flexShrink: 0, backgroundColor: '#D5E6D8', color: '#1E2C26', overflow: 'hidden', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 7, fontFamily: font.semibold, fontSize: 11 },
  pillBad: { backgroundColor: '#9C4034', color: '#F7F1E8' },
  pillRate: { backgroundColor: '#F4E0C8', color: '#1E2C26' },
  service: { fontFamily: font.bold, color: '#1E2C26' },
  meta: { color: '#5E5952', marginTop: 2, fontFamily: font.regular, fontSize: 13 },
  btn: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', marginTop: 14, backgroundColor: '#1E2C26', borderRadius: 28, minHeight: 50 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 16 },
  input: { backgroundColor: '#F7F1E8', borderRadius: 16, borderWidth: 1, borderColor: '#E8E0D3', paddingHorizontal: 16, minHeight: 50, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginTop: 12 },
  dangerLink: { color: '#9C4034', fontFamily: font.semibold, marginTop: 14 },
  accountBox: { marginTop: 8, marginBottom: 8 },
  deleteConfirm: { marginTop: 12, backgroundColor: '#FFFEFB', borderRadius: 18, borderWidth: 1, borderColor: '#E8E0D3', padding: 14 },
  dangerBtn: { backgroundColor: '#9C4034' },
  disabled: { opacity: 0.5 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
});
