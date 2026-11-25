import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator, Linking, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useScreenHeader } from '../../lib/screenHeader';
import { api, bearer } from '../../lib/api';
import { directionsUrl } from '../../lib/maps';
import { colors, font } from '../../lib/theme';
import { BOOKING_DAYS_AHEAD, formatSlot, formatWhen, nextDays } from '../../lib/time';
import { Banner } from '../../components/Banner';
import { ChipRow } from '../../components/ChipRow';
import { LegalFooter } from '../../components/LegalFooter';
import { ScreenHeader } from '../../components/ScreenHeader';

const REVIEW_MAX = 280;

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
  const [pickedRating, setPickedRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const days = nextDays(BOOKING_DAYS_AHEAD + 1);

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

  const submitReview = async () => {
    if (pickedRating < 1) {
      setError('Pick a star rating from 1 to 5');
      return;
    }
    setBusy(true);
    setError('');
    const { headers } = await bearer('user_token');
    const comment = reviewComment.trim().slice(0, REVIEW_MAX);
    const res = await api(`/api/bookings/${id}/rate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        rating: pickedRating,
        ...(comment ? { comment } : {}),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPickedRating(0);
    setReviewComment('');
    await load();
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <ScreenHeader kicker="BOOKING" title="Booking" fallback="/bookings" />
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  if (!booking) {
    return (
      <SafeAreaView style={styles.container}>
        <ScreenHeader kicker="BOOKING" title="Booking" fallback="/bookings" />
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
  const mapsUrl = directionsUrl({
    name: booking.salon_name,
    address: booking.salon_address,
    lat: booking.salon_lat,
    lng: booking.salon_lng,
  });

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader kicker="BOOKING" title="Booking" fallback="/bookings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32 }}>
        <Banner message={error} />
        <Text style={styles.kicker}>{heading}</Text>
        <View style={styles.ticket}>
          <Text style={styles.service}>{booking.service_name_snapshot}</Text>
          <Text style={styles.when}>{formatWhen(booking.start_at)}</Text>
          {booking.salon_name ? <Text style={styles.meta}>{booking.salon_name}{booking.salon_area ? ` · ${booking.salon_area}` : ''}</Text> : null}
          {booking.salon_address ? <Text style={styles.meta}>{booking.salon_address}</Text> : null}
          {mapsUrl ? (
            <TouchableOpacity
              style={styles.directionsBtn}
              onPress={() => { void Linking.openURL(mapsUrl); }}
              accessibilityRole="button"
              accessibilityLabel={`Directions to ${booking.salon_name || 'salon'}`}
            >
              <Ionicons name="navigate-outline" size={16} color="#F7F1E8" />
              <Text style={styles.directionsText}>Directions</Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.tear} />
          <Text style={styles.refLabel}>Show this at the chair</Text>
          <Text style={styles.ref}>{booking.reference}</Text>
          <Text style={styles.amount}>₹{booking.price_snapshot}</Text>
          <Text style={styles.status}>{String(booking.status).replace('_', ' ')}</Text>
          <View style={styles.payBox}>
            <Text style={styles.payTitle}>{paymentLabel}</Text>
            {booking.payment_status === 'not_required' ? (
              <Text style={styles.payNote}>No online payment is required for this visit. Settle the amount at the salon.</Text>
            ) : booking.payment_status === 'pending' ? (
              <Text style={styles.payNote}>Finish payment within the hold window to keep this chair reserved.</Text>
            ) : booking.payment_status === 'refund_due' ? (
              <Text style={styles.payNote}>A refund is in manual review. Contact support with this booking reference if you need an update.</Text>
            ) : null}
          </View>
          {canChange ? <Text style={styles.meta}>Cancel or reschedule any time before the visit starts from this screen.</Text> : null}
          <Text style={styles.meta}>Spalon does not send SMS or email reminders yet. Save this booking reference.</Text>
          {booking.rating ? (
            <>
              <Text style={styles.meta}>You rated {booking.rating} / 5</Text>
              {booking.rating_comment ? <Text style={styles.meta}>{booking.rating_comment}</Text> : null}
            </>
          ) : null}
        </View>

        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/bookings')}>
          <Text style={styles.secondaryText}>All bookings</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/support')}>
          <Text style={styles.secondaryText}>Need help with this booking?</Text>
        </TouchableOpacity>

        {canChange && booking.status === 'confirmed' ? (
          <TouchableOpacity style={styles.secondary} onPress={() => { setRescheduling((open) => !open); setError(''); }}>
            <Text style={styles.secondaryText}>{rescheduling ? 'Close times' : 'Change time'}</Text>
          </TouchableOpacity>
        ) : null}

        {rescheduling ? (
          <View style={{ marginTop: 12 }}>
            <Text style={[styles.meta, styles.dateHint]}>Swipe to see dates up to 30 days ahead.</Text>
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
            <Text style={styles.meta}>Cancel this visit? You can cancel or reschedule any time before the visit starts.</Text>
            {booking.payment_status === 'paid' ? (
              <Text style={styles.meta}>Paid cancellations go to manual refund review. A refund is not automatic.</Text>
            ) : null}
            <TouchableOpacity style={styles.primary} disabled={busy} onPress={cancel}>
              <Text style={styles.primaryText}>Yes, cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.keep} onPress={() => setConfirmCancel(false)} accessibilityRole="button">
              <Text style={styles.secondaryText}>Keep it</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'done' && booking.rating == null ? (
          <View style={styles.reviewBox}>
            <View style={styles.reviewBoxHeader}>
              <View style={styles.reviewBoxIcon}>
                <Ionicons name="star" size={18} color="#C17A3A" />
              </View>
              <View style={styles.reviewBoxTitleCol}>
                <Text style={styles.reviewBoxTitle}>How was the visit?</Text>
                <Text style={styles.reviewBoxHint}>Stars required. Optional note shows on the salon page.</Text>
              </View>
            </View>
            <View style={styles.stars}>
              {[1, 2, 3, 4, 5].map((star) => {
                const on = pickedRating >= star;
                return (
                  <TouchableOpacity
                    key={star}
                    style={[styles.star, on && styles.starOn]}
                    disabled={busy}
                    onPress={() => { setPickedRating(star); setError(''); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: pickedRating === star }}
                    accessibilityLabel={`Rate ${star} of 5`}
                  >
                    <Ionicons name={on ? 'star' : 'star-outline'} size={22} color={on ? '#C17A3A' : '#1E2C26'} />
                    <Text style={styles.slotText}>{star}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.reviewLabel}>Your review (optional)</Text>
            <TextInput
              style={styles.reviewInput}
              value={reviewComment}
              onChangeText={(value) => setReviewComment(value.slice(0, REVIEW_MAX))}
              placeholder="What went well?"
              placeholderTextColor="#9A9288"
              multiline
              maxLength={REVIEW_MAX}
              editable={!busy}
              accessibilityLabel="Review comment"
            />
            <Text style={styles.counter}>{reviewComment.trim().length}/{REVIEW_MAX}</Text>
            <TouchableOpacity
              style={[styles.primary, (pickedRating < 1 || busy) && styles.disabled]}
              disabled={pickedRating < 1 || busy}
              onPress={submitReview}
              accessibilityRole="button"
              accessibilityLabel="Submit review"
            >
              <Text style={styles.primaryText}>{busy ? 'Saving…' : 'Submit review'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <LegalFooter />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  kicker: { fontSize: 29, fontFamily: font.extrabold, color: '#1E2C26', marginBottom: 16, letterSpacing: -0.8 },
  ticket: { backgroundColor: '#FFFEFB', borderRadius: 26, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E8E0D3', shadowColor: '#33291F', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  service: { fontSize: 19, fontFamily: font.bold, color: '#1E2C26', textAlign: 'center' },
  when: { marginTop: 8, fontFamily: font.extrabold, fontSize: 21, color: '#1E2C26', textAlign: 'center', letterSpacing: -0.3 },
  tear: { alignSelf: 'stretch', marginTop: 20, marginBottom: 18, borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#E4D8C8' },
  refLabel: { color: '#5E5952', fontFamily: font.medium, fontSize: 12, letterSpacing: 0.4 },
  ref: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: 2, marginTop: 4 },
  meta: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, textAlign: 'center' },
  directionsBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: '#1E2C26',
  },
  directionsText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 14 },
  dateHint: { textAlign: 'left', marginBottom: 8 },
  amount: { fontSize: 22, fontFamily: font.bold, marginTop: 10, color: colors.copper },
  status: { marginTop: 12, backgroundColor: '#D5E6D8', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, overflow: 'hidden', fontFamily: font.semibold, color: '#1E2C26', textTransform: 'capitalize' },
  payBox: { marginTop: 12, alignSelf: 'stretch', backgroundColor: '#F4E0C8', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  payTitle: { color: '#1E2C26', fontFamily: font.bold, textAlign: 'center', fontSize: 15 },
  payNote: { marginTop: 4, color: '#5E5952', fontFamily: font.regular, textAlign: 'center', lineHeight: 19 },
  primary: { backgroundColor: '#1E2C26', borderRadius: 18, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center', marginTop: 12 },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { marginTop: 10, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 18, paddingVertical: 14, alignItems: 'center' },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextActive: { color: '#F7F1E8' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: 8 },
  slotWrap: { width: '25%', padding: 4 },
  slot: { backgroundColor: '#FFFEFB', borderRadius: 14, paddingVertical: 11, alignItems: 'center', borderWidth: 1, borderColor: '#E8E0D3' },
  slotOn: { backgroundColor: '#D5E6D8', borderWidth: 2, borderColor: '#1E2C26' },
  slotText: { fontFamily: font.medium, color: '#1E2C26' },
  disabled: { opacity: 0.4 },
  confirm: { marginTop: 16, backgroundColor: '#FFFEFB', borderRadius: 20, borderWidth: 1, borderColor: '#E8E0D3', padding: 16 },
  keep: { marginTop: 10, minHeight: 48, borderRadius: 24, backgroundColor: '#D5E6D8', alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  reviewBox: {
    marginTop: 16,
    backgroundColor: '#F7F4EE',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    padding: 16,
  },
  reviewBoxHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 4 },
  reviewBoxIcon: {
    width: 40,
    height: 40,
    borderRadius: 16,
    backgroundColor: '#F4E0C8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewBoxTitleCol: { flex: 1, minWidth: 0, gap: 2 },
  reviewBoxTitle: { fontSize: 18, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: -0.3 },
  reviewBoxHint: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  stars: { flexDirection: 'row', gap: 8, marginTop: 12 },
  star: { flex: 1, backgroundColor: '#FFFEFB', borderRadius: 14, paddingVertical: 10, alignItems: 'center', gap: 2, borderWidth: 1, borderColor: '#E8E0D3' },
  starOn: { backgroundColor: '#F4E0C8', borderColor: '#C17A3A' },
  reviewLabel: { textAlign: 'left', marginTop: 14, marginBottom: 6, color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  reviewInput: {
    minHeight: 88,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#FFFEFB',
    color: '#1E2C26',
    fontFamily: font.regular,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  counter: { marginTop: 6, color: '#9A9288', fontFamily: font.medium, fontSize: 12, textAlign: 'right' },
});
