import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator, TextInput, Keyboard, Platform, InputAccessoryView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, bearer } from '../../lib/api';
import { clearSecret, saveSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { formatSlot, formatWhen } from '../../lib/time';
import { Banner } from '../../components/Banner';

export default function Bookings() {
  const router = useRouter();
  const [bookings, setBookings] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const phoneAccessoryId = 'strand-bookings-phone-done';

  useEffect(() => {
    AsyncStorage.getItem('guest_name').then((value) => { if (value) setName(value); });
    AsyncStorage.getItem('guest_phone').then((value) => { if (value) setPhone(value); });
  }, []);

  const load = useCallback(async () => {
    const { token, headers } = await bearer('user_token');
    setSignedIn(Boolean(token));
    if (!token) {
      setBookings([]);
      setError('');
      setLoading(false);
      return;
    }
    const res = await api<any[]>('/api/bookings/mine', { headers });
    if (!res.ok) {
      setError(res.error);
      setBookings([]);
    } else {
      setError('');
      setBookings(Array.isArray(res.data) ? res.data : []);
    }
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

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
    setBusy(true);
    const guest = await api<{ token: string }>('/api/auth/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), phone }),
    });
    if (!guest.ok || !guest.data?.token) {
      setError(guest.error);
      setBusy(false);
      return;
    }
    await saveSecret('user_token', guest.data.token);
    await AsyncStorage.multiSet([['guest_name', name.trim()], ['guest_phone', phone]]);
    setBusy(false);
    await load();
  };

  const useAnotherNumber = async () => {
    await clearSecret('user_token');
    setBookings([]);
    setSignedIn(false);
    setError('');
  };

  const shown = bookings.filter((booking) => {
    const upcoming = new Date(booking.start_at).getTime() > Date.now() && (booking.status === 'confirmed' || booking.status === 'pending_payment');
    return tab === 'upcoming' ? upcoming : !upcoming;
  });

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        <Text style={styles.title}>My bookings</Text>
        <View style={styles.segment}>
          {(['upcoming', 'past'] as const).map((key) => (
            <TouchableOpacity key={key} style={[styles.segmentBtn, tab === key && styles.segmentOn]} onPress={() => setTab(key)} accessibilityRole="button">
              <Text style={[styles.segmentText, tab === key && styles.segmentTextOn]}>{key === 'upcoming' ? 'Upcoming' : 'Past'}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Banner message={error} />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 24 }} /> : null}
        {!loading && !signedIn ? (
          <View>
            <View style={styles.emptyWrap}>
              <Ionicons name="person-circle-outline" size={56} color="#8A837A" />
              <Text style={styles.emptyTitle}>See your bookings</Text>
              <Text style={styles.empty}>Use the same name and mobile number you booked with.</Text>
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
            />
            <Text style={styles.field}>Mobile number</Text>
            <TextInput
              ref={phoneRef}
              style={styles.input}
              placeholder="10-digit number"
              placeholderTextColor="#8A837A"
              value={phone}
              onChangeText={setPhone}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={10}
              inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
            />
            <TouchableOpacity style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={findBookings}>
              <Text style={styles.btnText}>{busy ? 'Looking…' : 'Show my bookings'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {!loading && signedIn && shown.length === 0 && !error ? (
          <View style={styles.emptyWrap}>
            <Ionicons name={tab === 'upcoming' ? 'calendar-outline' : 'time-outline'} size={48} color="#8A837A" />
            <Text style={styles.emptyTitle}>{tab === 'upcoming' ? 'No upcoming bookings' : 'No past bookings'}</Text>
            <Text style={styles.empty}>{tab === 'upcoming' ? 'New bookings will appear here.' : 'Finished visits show up here.'}</Text>
            {tab === 'upcoming' ? (
              <TouchableOpacity style={styles.btn} onPress={() => router.push('/')}>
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
            <Text style={[styles.pill, (booking.status === 'cancelled' || booking.status === 'no_show') && styles.pillBad]} numberOfLines={1}>
              {booking.status === 'confirmed' ? 'Coming' : booking.status === 'done' ? 'Finished' : booking.status === 'no_show' ? 'No-show' : booking.status === 'cancelled' ? 'Cancelled' : String(booking.status).replace(/_/g, ' ')}
            </Text>
          </TouchableOpacity>
        ))}
        {!loading && signedIn ? (
          <TouchableOpacity onPress={useAnotherNumber}><Text style={styles.link}>Use another number</Text></TouchableOpacity>
        ) : null}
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
  title: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26' },
  segment: { flexDirection: 'row', backgroundColor: '#EBE3D6', borderRadius: 28, padding: 4, marginTop: 16 },
  segmentBtn: { flex: 1, minHeight: 40, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#1E2C26' },
  segmentText: { color: '#1E2C26', fontFamily: font.semibold },
  segmentTextOn: { color: '#F7F1E8' },
  emptyWrap: { alignItems: 'center', paddingTop: 48, paddingHorizontal: 12 },
  emptyTitle: { fontFamily: font.bold, fontSize: 20, color: '#1E2C26', marginTop: 14, textAlign: 'center' },
  empty: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, lineHeight: 20, textAlign: 'center' },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 16, marginBottom: 8 },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 14, marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  whenCol: { width: 72 },
  clock: { fontFamily: font.bold, color: '#1E2C26', fontSize: 13 },
  body: { flex: 1, minWidth: 0 },
  ref: { fontFamily: font.medium, color: '#8A837A', letterSpacing: 0.6, marginTop: 4, fontSize: 12 },
  pill: { flexShrink: 0, backgroundColor: '#D5E6D8', color: '#1E2C26', overflow: 'hidden', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, fontFamily: font.semibold, fontSize: 12 },
  pillBad: { backgroundColor: '#9C4034', color: '#F7F1E8' },
  service: { fontFamily: font.bold, color: '#1E2C26' },
  meta: { color: '#5E5952', marginTop: 2, fontFamily: font.regular, fontSize: 13 },
  btn: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', marginTop: 18, backgroundColor: '#1E2C26', borderRadius: 28, minHeight: 52 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 16 },
  input: { backgroundColor: '#EBE3D6', borderRadius: 16, paddingHorizontal: 16, minHeight: 52, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginTop: 14 },
  disabled: { opacity: 0.5 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
});
