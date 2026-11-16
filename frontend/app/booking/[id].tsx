import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useScreenHeader } from '../../lib/screenHeader';
import { api, bearer } from '../../lib/api';
import { colors, font } from '../../lib/theme';
import { formatSlot, formatWhen, nextDays } from '../../lib/time';
import { Banner } from '../../components/Banner';
import { ChipRow } from '../../components/ChipRow';
import { PageHeader } from '../../components/PageHeader';

export default function BookingPass() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const id = String(params.id || '');
  const [booking, setBooking] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [date, setDate] = useState(nextDays()[0].date);
  const [slots, setSlots] = useState<any[]>([]);
  const [picked, setPicked] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const days = nextDays();

  const load = useCallback(async () => {
    setLoading(true);
    const { token, headers } = await bearer('user_token');
    if (!token) {
      setError('This booking is not on this phone.');
      setBooking(null);
      setLoading(false);
      return;
    }
    const res = await api(`/api/bookings/${id}`, { headers });
    if (!res.ok) {
      setError(res.error);
      setBooking(null);
    } else {
      setError('');
      setBooking(res.data);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { if (id && id !== 'new') load(); }, [id, load]);

  useEffect(() => {
    if (!rescheduling || !booking?.salon_id) return;
    api<any[]>(`/api/salons/${booking.salon_id}/slots?date=${date}`).then((res) => {
      setSlots(res.ok && Array.isArray(res.data) ? res.data : []);
      if (!res.ok) setError(res.error);
    });
  }, [rescheduling, date, booking?.salon_id]);

  useScreenHeader({
    headerShown: false,
    title: 'Booking',
    headerTitle: 'Booking',
    headerBackTitle: 'Back',
    headerBackButtonDisplayMode: 'minimal',
  });

  const upcoming = booking ? new Date(booking.start_at).getTime() > Date.now() : false;
  const canChange = booking && upcoming && (booking.status === 'confirmed' || booking.status === 'pending_payment');

  const cancel = async () => {
    setBusy(true);
    const { headers } = await bearer('user_token');
    const res = await api(`/api/bookings/${id}/cancel`, { method: 'POST', headers });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setConfirmCancel(false);
    await load();
  };

  const reschedule = async () => {
    if (!picked) return;
    setBusy(true);
    const { headers } = await bearer('user_token');
    const res = await api(`/api/bookings/${id}/reschedule`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ start_at: picked.start_at }),
    });
    setBusy(false);
    if (res.status === 409) {
      setError(res.error);
      setPicked(null);
      return;
    }
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setRescheduling(false);
    setPicked(null);
    await load();
  };

  const rate = async (rating: number) => {
    setBusy(true);
    const { headers } = await bearer('user_token');
    const res = await api(`/api/bookings/${id}/rate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rating }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await load();
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <PageHeader title="Booking" fallback="/bookings" />
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  if (!booking) {
    return (
      <SafeAreaView style={styles.container}>
        <PageHeader title="Booking" fallback="/bookings" />
        <View style={{ paddingHorizontal: 20 }}><Banner message={error || 'Booking not found'} /></View>
      </SafeAreaView>
    );
  }

  const paymentLabel = booking.payment_status === 'not_required'
    ? 'Pay at the salon when you arrive'
    : booking.payment_status === 'pending'
      ? 'Payment pending · hold lasts 20 minutes'
      : String(booking.payment_status).replace('_', ' ');
  const heading = booking.status === 'cancelled'
    ? 'Visit cancelled'
    : booking.status === 'done'
      ? 'Visit finished'
      : booking.status === 'no_show'
        ? 'Marked as a no-show'
        : 'You are booked';

  return (
    <SafeAreaView style={styles.container}>
      <PageHeader title="Booking" fallback="/bookings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32 }}>
        <Banner message={error} />
        <Text style={styles.kicker}>{heading}</Text>
        <View style={styles.ticket}>
          <Text style={styles.service}>{booking.service_name_snapshot}</Text>
          <Text style={styles.when}>{formatWhen(booking.start_at)}</Text>
          {booking.salon_name ? <Text style={styles.meta}>{booking.salon_name}{booking.salon_area ? ` · ${booking.salon_area}` : ''}</Text> : null}
          {booking.salon_address ? <Text style={styles.meta}>{booking.salon_address}</Text> : null}
          <View style={styles.tear} />
          <Text style={styles.refLabel}>Show this at the chair</Text>
          <Text style={styles.ref}>{booking.reference}</Text>
          <Text style={styles.amount}>₹{booking.price_snapshot}</Text>
          <Text style={styles.status}>{String(booking.status).replace('_', ' ')}</Text>
          <Text style={styles.payNote}>{paymentLabel}</Text>
          {booking.rating ? <Text style={styles.meta}>You rated {booking.rating} / 5</Text> : null}
        </View>

        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/bookings')}>
          <Text style={styles.secondaryText}>All bookings</Text>
        </TouchableOpacity>

        {canChange && booking.status === 'confirmed' ? (
          <TouchableOpacity style={styles.secondary} onPress={() => { setRescheduling((open) => !open); setError(''); }}>
            <Text style={styles.secondaryText}>{rescheduling ? 'Close times' : 'Change time'}</Text>
          </TouchableOpacity>
        ) : null}

        {rescheduling ? (
          <View style={{ marginTop: 12 }}>
            <ChipRow inset={false}>
              {days.map((day) => (
                <TouchableOpacity key={day.date} style={[styles.chip, date === day.date && styles.chipActive]} onPress={() => { setDate(day.date); setPicked(null); }}>
                  <Text style={[styles.chipText, date === day.date && styles.chipTextActive]}>{day.label}</Text>
                </TouchableOpacity>
              ))}
            </ChipRow>
            <View style={styles.grid}>
              {slots.map((slot) => {
                const disabled = slot.state === 'full' || slot.state === 'past';
                return (
                  <View key={slot.start_at} style={styles.slotWrap}>
                    <TouchableOpacity disabled={disabled} style={[styles.slot, disabled && styles.disabled, picked?.start_at === slot.start_at && styles.slotOn]} onPress={() => setPicked(slot)}>
                      <Text style={styles.slotText}>{formatSlot(slot.start_at)}</Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
            <TouchableOpacity style={[styles.primary, (!picked || busy) && styles.disabled]} disabled={!picked || busy} onPress={reschedule}>
              <Text style={styles.primaryText}>{busy ? 'Saving…' : 'Save new time'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {canChange && !confirmCancel ? (
          <TouchableOpacity style={styles.secondary} onPress={() => setConfirmCancel(true)}>
            <Text style={styles.secondaryText}>Cancel visit</Text>
          </TouchableOpacity>
        ) : null}
        {confirmCancel ? (
          <View style={styles.confirm}>
            <Text style={styles.meta}>Cancel this visit?</Text>
            <TouchableOpacity style={styles.primary} disabled={busy} onPress={cancel}>
              <Text style={styles.primaryText}>Yes, cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.keep} onPress={() => setConfirmCancel(false)} accessibilityRole="button">
              <Text style={styles.secondaryText}>Keep it</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'done' && booking.rating == null ? (
          <View style={styles.confirm}>
            <Text style={styles.service}>How was the visit?</Text>
            <Text style={styles.meta}>Tap a star. 1 is poor, 5 is great.</Text>
            <View style={styles.stars}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} style={styles.star} disabled={busy} onPress={() => rate(star)} accessibilityLabel={`Rate ${star} of 5`}>
                  <Ionicons name="star" size={22} color="#1E2C26" />
                  <Text style={styles.slotText}>{star}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  kicker: { fontSize: 28, fontFamily: font.extrabold, color: '#1E2C26', marginBottom: 14 },
  ticket: { backgroundColor: '#fff', borderRadius: 24, padding: 24, alignItems: 'center' },
  service: { fontSize: 18, fontFamily: font.semibold, color: '#1E2C26', textAlign: 'center' },
  when: { marginTop: 8, fontFamily: font.bold, fontSize: 20, color: '#1E2C26', textAlign: 'center' },
  tear: { alignSelf: 'stretch', marginTop: 18, marginBottom: 16, borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#E4D8C8' },
  refLabel: { color: '#5E5952', fontFamily: font.medium, fontSize: 12, letterSpacing: 0.4 },
  ref: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: 2, marginTop: 4 },
  meta: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, textAlign: 'center' },
  amount: { fontSize: 22, fontFamily: font.bold, marginTop: 10, color: colors.copper },
  status: { marginTop: 12, backgroundColor: '#D5E6D8', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, overflow: 'hidden', fontFamily: font.medium, color: '#1E2C26', textTransform: 'capitalize' },
  payNote: { marginTop: 10, color: '#5E5952', fontFamily: font.regular, textAlign: 'center' },
  primary: { backgroundColor: '#1E2C26', borderRadius: 24, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center', marginTop: 12 },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { marginTop: 10, backgroundColor: '#fff', borderRadius: 24, paddingVertical: 14, alignItems: 'center' },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextActive: { color: '#F7F1E8' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: 8 },
  slotWrap: { width: '25%', padding: 4 },
  slot: { backgroundColor: '#fff', borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  slotOn: { backgroundColor: '#D5E6D8', borderWidth: 2, borderColor: '#1E2C26' },
  slotText: { fontFamily: font.medium, color: '#1E2C26' },
  disabled: { opacity: 0.4 },
  confirm: { marginTop: 16, backgroundColor: '#fff', borderRadius: 16, padding: 16 },
  keep: { marginTop: 10, minHeight: 48, borderRadius: 24, backgroundColor: '#D5E6D8', alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  stars: { flexDirection: 'row', gap: 8, marginTop: 12 },
  star: { flex: 1, backgroundColor: '#F7F1E8', borderRadius: 12, paddingVertical: 10, alignItems: 'center', gap: 2 },
});
