import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, TextInput, Modal, ActivityIndicator, Keyboard, Platform, Linking, InputAccessoryView, Pressable, Share, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useCallback, useRef, type ComponentRef } from 'react';
import { useScreenHeader } from '../../lib/screenHeader';
import * as WebBrowser from 'expo-web-browser';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../../lib/api';
import { googleStartUrl, rememberSalon } from '../../lib/googleReturn';
import { saveSecret } from '../../lib/session';
import { colors, font } from '../../lib/theme';
import { istDateString, istDayParts, nextDays } from '../../lib/time';
import { dayKeyFromDate, isClosedOn, weekFrom } from '../../lib/hours';
import { Banner } from '../../components/Banner';
import { PageHeader } from '../../components/PageHeader';

function slotClock(iso: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

function clockLabel(hhmm: string) {
  const [hour, minute] = hhmm.split(':').map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return hhmm;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h = hour % 12 || 12;
  return `${h}:${String(minute).padStart(2, '0')}\u00A0${suffix}`;
}

function barWhen(iso: string) {
  const day = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));
  return `${day} · ${slotClock(iso)}`;
}

function visitWhen(iso: string) {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
  return `${day} at ${slotClock(iso)}`;
}

function directionsUrl(salon: { name?: string; address?: string; lat?: number; lng?: number }) {
  const lat = Number(salon.lat);
  const lng = Number(salon.lng);
  const place = [salon.name, salon.address].filter(Boolean).join(', ');
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const label = encodeURIComponent(salon.name || 'Salon');
    if (Platform.OS === 'ios') return `http://maps.apple.com/?daddr=${lat},${lng}&q=${label}`;
    if (Platform.OS === 'android') return `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  if (place) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
  return '';
}

export default function SalonDetail() {
  const { id } = useLocalSearchParams();
  const salonId = String(id || '');
  const router = useRouter();
  const [salon, setSalon] = useState<any>(null);
  const [selectedService, setSelectedService] = useState<any>(null);
  const [selectedDate, setSelectedDate] = useState(nextDays()[0].date);
  const [slots, setSlots] = useState<any[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<any>(null);
  const [showSheet, setShowSheet] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentMode, setPaymentMode] = useState<'at_salon' | 'online'>('at_salon');
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [error, setError] = useState('');
  const [sheetError, setSheetError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [saved, setSaved] = useState(false);
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const timeY = useRef(0);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const days = nextDays();
  const phoneAccessoryId = 'strand-phone-done';
  useScreenHeader({
    headerShown: false,
    title: salon?.name || 'Salon',
    headerTitle: salon?.name || 'Salon',
  });

  useEffect(() => {
    if (!showSheet) return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
      setKeyboardHeight(0);
    };
  }, [showSheet]);

  const loadSlots = useCallback(async (date: string) => {
    const res = await api<any[]>(`/api/salons/${salonId}/slots?date=${date}`);
    setSlots(res.ok && Array.isArray(res.data) ? res.data : []);
    if (!res.ok) setError(res.error);
  }, [salonId]);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const [salonRes, configRes] = await Promise.all([
        api(`/api/salons/${salonId}`),
        api<{ payments_enabled: boolean }>('/api/config'),
      ]);
      if (!active) return;
      if (!salonRes.ok || !salonRes.data) {
        setError(salonRes.error || 'Could not load this salon');
        setSalon(null);
      } else {
        setSalon(salonRes.data);
      }
      setPaymentsEnabled(Boolean(configRes.ok && configRes.data?.payments_enabled));
      setLoading(false);
    })();
    return () => { active = false; };
  }, [salonId]);

  useEffect(() => {
    if (salonId) loadSlots(selectedDate);
  }, [selectedDate, salonId, loadSlots]);

  useEffect(() => {
    AsyncStorage.getItem('guest_name').then((value) => { if (value) setName(value); });
    AsyncStorage.getItem('guest_phone').then((value) => { if (value) setPhone(value); });
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('saved_salons').then((raw) => {
      if (!active || !raw) return;
      try {
        const ids = JSON.parse(raw);
        if (Array.isArray(ids)) setSaved(ids.includes(salonId));
      } catch {
        setSaved(false);
      }
    });
    return () => { active = false; };
  }, [salonId]);

  const toggleSaved = async () => {
    const raw = await AsyncStorage.getItem('saved_salons');
    let ids: string[] = [];
    try {
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) ids = parsed.filter((item) => typeof item === 'string');
    } catch {
      ids = [];
    }
    const next = ids.includes(salonId) ? ids.filter((item) => item !== salonId) : [...ids, salonId];
    await AsyncStorage.setItem('saved_salons', JSON.stringify(next));
    setSaved(next.includes(salonId));
  };

  const shareSalon = async () => {
    if (!salon) return;
    const message = [salon.name, salon.area].filter(Boolean).join(' · ');
    const page = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : '';
    try {
      await Share.share({ message: page ? `${message}\n${page}` : message });
    } catch {
      // The share sheet was closed.
    }
  };

  const continueWithGoogle = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !salonId) return;
    rememberSalon(salonId);
    window.location.assign(googleStartUrl(window.location.origin, salonId));
  };

  const book = async () => {
    Keyboard.dismiss();
    setSheetError('');
    if (name.trim().length < 2) {
      setSheetError('Enter your name');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setSheetError('Phone must be 10 digits starting with 6-9');
      return;
    }
    setBusy(true);
    try {
      const guest = await api<{ token: string }>('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), phone }),
      });
      if (!guest.ok || !guest.data?.token) {
        setSheetError(guest.error);
        return;
      }
      await saveSecret('user_token', guest.data.token);
      await AsyncStorage.multiSet([['guest_name', name.trim()], ['guest_phone', phone]]);
      const res = await api<any>('/api/bookings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guest.data.token}`,
        },
        body: JSON.stringify({
          salon_id: salonId,
          service_id: selectedService.id,
          start_at: selectedSlot.start_at,
          customer_name: name.trim(),
          customer_phone: phone,
          payment_mode: paymentsEnabled ? paymentMode : 'at_salon',
        }),
      });
      if (res.status === 409) {
        setShowSheet(false);
        setSelectedSlot(null);
        setError(res.error);
        await loadSlots(selectedDate);
        return;
      }
      if (!res.ok || !res.data?.id) {
        setSheetError(res.error);
        return;
      }
      setShowSheet(false);
      if (res.data.payment_url) {
        await WebBrowser.openBrowserAsync(res.data.payment_url);
      }
      router.push(`/booking/${res.data.id}`);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <Stack.Screen options={{ headerShown: false, title: 'Salon' }} />
        <PageHeader title="Salon" fallback="/" />
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  if (!salon) {
    return (
      <SafeAreaView style={styles.container}>
        <Stack.Screen options={{ headerShown: false, title: 'Salon' }} />
        <PageHeader title="Salon" fallback="/" />
        <View style={{ paddingHorizontal: 20 }}>
          <Banner message={error || 'Could not load this salon'} />
        </View>
      </SafeAreaView>
    );
  }

  const grouped = {
    morning: slots.filter((slot) => slot.period === 'morning'),
    afternoon: slots.filter((slot) => slot.period === 'afternoon'),
    evening: slots.filter((slot) => slot.period === 'evening'),
  };
  const week = weekFrom(salon.open_time, salon.close_time, salon.hours);
  const closedDay = isClosedOn(week, selectedDate);
  const todayRow = week.find((row) => row.day === dayKeyFromDate(istDateString(new Date())));
  const openHours = todayRow && !todayRow.closed ? `${clockLabel(todayRow.open_time)}–${clockLabel(todayRow.close_time)}` : '';
  const chairLine = !todayRow || todayRow.closed
    ? 'Closed today'
    : salon.is_open_now
      ? `${salon.chairs_free_now} of ${salon.chairs_total} chairs free`
      : 'Closed now';

  return (
    <SafeAreaView style={styles.container}>
      <Stack.Screen options={{ headerShown: false, title: salon.name || 'Salon' }} />
      <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
        <View>
          <Image source={{ uri: salon.photo_url }} style={styles.photo} />
          <TouchableOpacity style={styles.back} onPress={() => router.back()} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color="#F7F1E8" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.heart} onPress={toggleSaved} accessibilityRole="button" accessibilityLabel={saved ? 'Saved salon' : 'Save salon'}>
            <Ionicons name={saved ? 'heart' : 'heart-outline'} size={20} color="#F7F1E8" />
          </TouchableOpacity>
        </View>
        <View style={styles.content}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={2}>{salon.name}</Text>
            <TouchableOpacity style={styles.share} onPress={shareSalon} accessibilityRole="button" accessibilityLabel="Share salon">
              <Ionicons name="share-outline" size={18} color="#1E2C26" />
            </TouchableOpacity>
            <View style={styles.ratingPill}>
              <Ionicons name="star" size={14} color="#C17A3A" />
              <Text style={styles.ratingText}>{salon.rating ? Number(salon.rating).toFixed(1) : 'New'}</Text>
            </View>
          </View>
          {salon.tagline ? <Text style={styles.tagline}>{salon.tagline}</Text> : null}
          <View style={styles.statusBlock}>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, !salon.is_open_now && styles.statusDotOff]} />
              <Text style={styles.statusText}>{chairLine}</Text>
            </View>
            {openHours ? <Text style={styles.hoursLine}>Open {openHours}</Text> : null}
          </View>
          {salon.address || directionsUrl(salon) ? (
            <View style={styles.placeRow}>
              {salon.address ? <Text style={styles.address}>{salon.address}</Text> : <View style={{ flex: 1 }} />}
              {directionsUrl(salon) ? (
                <TouchableOpacity
                  style={styles.directions}
                  onPress={() => Linking.openURL(directionsUrl(salon))}
                  accessibilityRole="button"
                  accessibilityLabel={salon.name ? `Directions to ${salon.name}` : 'Directions'}
                >
                  <Ionicons name="navigate" size={16} color="#1E2C26" />
                  <Text style={styles.directionsText}>Directions</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
          <Banner message={error} />

          <Text style={styles.heading}>Select a service</Text>
          {(salon.services || []).map((service: any) => {
            const on = selectedService?.id === service.id;
            return (
              <TouchableOpacity key={service.id} style={[styles.service, on && styles.serviceOn]} onPress={() => {
                setSelectedService(service);
                setSelectedSlot(null);
                setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(220 + timeY.current - 12, 0), animated: true }), 60);
              }}>
                <View style={styles.serviceCopy}>
                  <Text style={styles.serviceName} numberOfLines={1}>{service.name}</Text>
                  <Text style={styles.meta}>{service.category} · {service.duration_min} min</Text>
                </View>
                <Text style={styles.price}>₹{service.price_inr}</Text>
                {on ? <Ionicons name="checkmark-circle" size={22} color="#1E2C26" /> : null}
              </TouchableOpacity>
            );
          })}

          {!selectedService ? <Text style={styles.prompt}>Choose a service to see open times.</Text> : (
            <View onLayout={(event) => { timeY.current = event.nativeEvent.layout.y; }}>
          <Text style={styles.heading}>Pick a date</Text>
          <View style={styles.dayScroll}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled contentContainerStyle={styles.dayContent}>
              {days.map((day, index) => {
                const parts = istDayParts(day.date);
                const on = selectedDate === day.date;
                return (
                  <TouchableOpacity key={day.date} style={[styles.dayCard, on && styles.dayCardOn]} onPress={() => { setSelectedDate(day.date); setSelectedSlot(null); }}>
                    <Text style={[styles.dayTop, on && styles.dayTextOn]}>{index === 0 ? 'Today' : parts.weekday}</Text>
                    <Text style={[styles.dayBottom, on && styles.dayTextOn]}>{parts.day} {parts.month}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
          <Text style={styles.heading}>Available slots</Text>

          {closedDay ? <Text style={styles.meta}>Closed this day.</Text> : null}
          {!closedDay ? (['morning', 'afternoon', 'evening'] as const).map((period) => grouped[period].length > 0 && (
            <View key={period}>
              <Text style={styles.period}>{period.charAt(0).toUpperCase() + period.slice(1)}</Text>
              <View style={styles.grid}>
                {grouped[period].map((slot) => {
                  const disabled = slot.state === 'full' || slot.state === 'past';
                  const selected = selectedSlot?.start_at === slot.start_at;
                  return (
                    <View key={slot.start_at} style={styles.slotWrap}>
                      <TouchableOpacity
                        style={[styles.slot, disabled && styles.disabled, selected && styles.slotSelected]}
                        disabled={disabled}
                        onPress={() => setSelectedSlot(slot)}
                      >
                        <Text style={[styles.slotTime, selected && styles.slotTextOn]}>{slotClock(slot.start_at)}</Text>
                        <Text style={[styles.slotLabel, selected && styles.slotTextOn]}>{slot.label}</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            </View>
          )) : null}
          {!closedDay && slots.length > 0 && !slots.some((slot) => slot.state === 'available' || slot.state === 'few_left') ? (
            <Text style={styles.meta}>No open times left this day. Pick another date.</Text>
          ) : null}
            </View>
          )}
        </View>
      </ScrollView>

      <View style={styles.bar}>
        <View style={styles.barCopy}>
          <Text style={styles.barTitle} numberOfLines={1}>{selectedService ? selectedService.name : 'Choose a service'}</Text>
          <Text style={styles.barSub} numberOfLines={1}>{selectedSlot ? barWhen(selectedSlot.start_at) : selectedService ? 'Choose a time' : 'Then pick a time'}</Text>
        </View>
        <TouchableOpacity style={[styles.bookPill, !(selectedService && selectedSlot) && styles.disabled]} disabled={!(selectedService && selectedSlot)} onPress={() => { setSheetError(''); setShowSheet(true); }} accessibilityRole="button">
          <Text style={styles.btnText}>{selectedService && selectedSlot ? `Book · ₹${selectedService.price_inr}` : 'Book'}</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={showSheet} transparent animationType="slide" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => { Keyboard.dismiss(); setShowSheet(false); }}>
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) Keyboard.dismiss();
              else setShowSheet(false);
            }}
          />
          <View style={[styles.sheet, { marginBottom: keyboardHeight, paddingBottom: keyboardHeight > 0 ? 12 : 12 + insets.bottom }]}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              bounces={false}
              style={[styles.sheetScroll, { maxHeight: windowHeight - keyboardHeight - 24 }]}
            >
              <View style={styles.sheetHead}>
                <Text style={styles.sheetTitle}>Confirm your booking</Text>
                <TouchableOpacity style={styles.sheetX} onPress={() => { Keyboard.dismiss(); setShowSheet(false); }} accessibilityRole="button" accessibilityLabel="Close">
                  <Ionicons name="close" size={22} color="#1E2C26" />
                </TouchableOpacity>
              </View>
              <View style={styles.summary}>
                {[
                  { label: 'Salon', value: salon.name },
                  { label: 'Service', value: selectedService ? `${selectedService.name} · ${selectedService.duration_min} min` : '' },
                  { label: 'When', value: selectedSlot ? visitWhen(selectedSlot.start_at) : '' },
                  { label: 'Amount', value: selectedService ? `₹${selectedService.price_inr}` : '' },
                ].filter((row) => row.value).map((row) => (
                  <View key={row.label} style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{row.label}</Text>
                    <Text style={[styles.summaryValue, row.label === 'Amount' && styles.summaryMoney]}>{row.value}</Text>
                  </View>
                ))}
              </View>
              {paymentsEnabled ? null : <Text style={styles.payNote}>Pay at the salon when you arrive.</Text>}
              {Platform.OS === 'web' ? (
                <TouchableOpacity style={styles.googleBtn} onPress={continueWithGoogle}>
                  <Text style={styles.googleText}>Continue with Google</Text>
                </TouchableOpacity>
              ) : null}
              <Banner message={sheetError} />
              <Text style={styles.fieldLabel}>Your name</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Aarav Sharma"
                placeholderTextColor="#8A837A"
                value={name}
                onChangeText={setName}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => phoneRef.current?.focus()}
              />
              <Text style={styles.fieldLabel}>Phone number</Text>
              <TextInput
                ref={phoneRef}
                style={styles.input}
                placeholder="10-digit mobile number"
                placeholderTextColor="#8A837A"
                value={phone}
                onChangeText={setPhone}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={10}
                inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
              />
              {paymentsEnabled ? (
                <View style={styles.payRow}>
                  {(['at_salon', 'online'] as const).map((mode) => (
                    <TouchableOpacity key={mode} style={[styles.chip, paymentMode === mode && styles.chipActive]} onPress={() => setPaymentMode(mode)}>
                      <Text style={[styles.chipText, paymentMode === mode && styles.chipTextActive]}>{mode === 'at_salon' ? 'Pay at salon' : 'Pay online'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              <TouchableOpacity style={[styles.btn, styles.sheetBtn, busy && styles.disabled]} disabled={busy} onPress={book}>
                <Text style={styles.btnText}>{busy ? 'Booking…' : 'Confirm booking'}</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
        {Platform.OS === 'ios' ? (
          <InputAccessoryView nativeID={phoneAccessoryId}>
            <View style={styles.accessory}>
              <TouchableOpacity onPress={Keyboard.dismiss} hitSlop={8}>
                <Text style={styles.accessoryText}>Done</Text>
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
  photo: { width: '100%', height: 220, backgroundColor: '#D5E6D8' },
  back: { position: 'absolute', top: 12, left: 12, backgroundColor: 'rgba(30,44,38,0.72)', borderRadius: 22, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', top: 12, right: 12, backgroundColor: 'rgba(30,44,38,0.72)', borderRadius: 22, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 20, paddingTop: 20 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, fontSize: 28, fontFamily: font.bold, color: '#1E2C26', lineHeight: 34 },
  share: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EBE3D6', alignItems: 'center', justifyContent: 'center' },
  ratingPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#D5E6D8', borderRadius: 16, paddingHorizontal: 10, minHeight: 36 },
  ratingText: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 14 },
  tagline: { color: '#5E5952', marginTop: 6, fontFamily: font.regular, fontSize: 15 },
  statusBlock: { marginTop: 16 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2F7D4A' },
  statusDotOff: { backgroundColor: '#8A837A' },
  statusText: { flex: 1, color: '#1E2C26', fontFamily: font.medium, fontSize: 15, lineHeight: 20 },
  hoursLine: { color: '#5E5952', fontFamily: font.regular, fontSize: 14, marginTop: 4, marginLeft: 16 },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  address: { flex: 1, color: '#5E5952', fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  meta: { color: '#5E5952', marginTop: 2, fontFamily: font.regular },
  directions: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  directionsText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  fact: { backgroundColor: '#fff', color: '#1E2C26', fontFamily: font.medium, fontSize: 13, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, overflow: 'hidden' },
  steps: { flexDirection: 'row', marginTop: 16, gap: 8 },
  step: { flex: 1, minWidth: 0 },
  stepDot: { height: 4, borderRadius: 2, backgroundColor: '#E4D8C8', marginBottom: 6 },
  stepDotOn: { backgroundColor: '#1E2C26' },
  stepLabel: { color: '#8A837A', fontFamily: font.medium, fontSize: 12 },
  stepLabelOn: { color: '#1E2C26', fontFamily: font.semibold },
  price: { fontFamily: font.bold, color: colors.copper, fontSize: 16, marginLeft: 8 },
  googleBtn: { marginTop: 12, alignSelf: 'flex-start', borderWidth: 1.5, borderColor: '#1E2C26', borderRadius: 24, paddingVertical: 10, paddingHorizontal: 16 },
  googleText: { color: '#1E2C26', fontFamily: font.semibold },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  section: { fontSize: 18, fontFamily: font.semibold, marginTop: 18, marginBottom: 8, color: '#1E2C26' },
  heading: { fontSize: 22, fontFamily: font.bold, marginTop: 28, marginBottom: 14, color: '#1E2C26' },
  dayScroll: { width: '100%', maxWidth: '100%', overflow: 'hidden', height: 78 },
  dayContent: { paddingRight: 4 },
  dayCard: { width: 74, height: 72, borderRadius: 18, backgroundColor: '#EBE3D6', alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  dayCardOn: { backgroundColor: '#1E2C26' },
  dayTop: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 13, textAlign: 'center' },
  dayBottom: { fontFamily: font.medium, color: '#5E5952', fontSize: 12, marginTop: 2, textAlign: 'center' },
  dayTextOn: { color: '#F7F1E8' },
  prompt: { color: '#5E5952', marginTop: 16, fontFamily: font.regular, lineHeight: 20 },
  service: { backgroundColor: '#fff', paddingVertical: 18, paddingHorizontal: 16, borderRadius: 18, marginBottom: 12, borderWidth: 1.5, borderColor: 'transparent', flexDirection: 'row', alignItems: 'center', gap: 12 },
  serviceOn: { backgroundColor: '#D5E6D8', borderColor: '#1E2C26' },
  serviceCopy: { flex: 1, minWidth: 0 },
  serviceName: { fontFamily: font.bold, color: '#1E2C26', fontSize: 16 },
  category: { color: '#5E5952', fontFamily: font.medium },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextActive: { color: '#F7F1E8' },
  period: { fontFamily: font.semibold, marginTop: 22, marginBottom: 10, color: '#5E5952', fontSize: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 },
  slotWrap: { width: '33.33%', padding: 6 },
  slot: { backgroundColor: '#EBE3D6', borderRadius: 16, minHeight: 72, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  slotSelected: { backgroundColor: '#1E2C26' },
  slotTime: { fontFamily: font.bold, color: '#1E2C26', fontSize: 14 },
  slotLabel: { fontSize: 12, color: '#5E5952', fontFamily: font.medium, marginTop: 2 },
  slotTextOn: { color: '#F7F1E8' },
  disabled: { opacity: 0.4 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#E4D8C8' },
  barCopy: { flex: 1, minWidth: 0 },
  barTitle: { fontFamily: font.bold, color: '#1E2C26', fontSize: 16 },
  barSub: { fontFamily: font.regular, color: '#5E5952', fontSize: 13, marginTop: 2 },
  bookPill: { flexShrink: 0, backgroundColor: '#1E2C26', paddingHorizontal: 18, minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  btn: { flexShrink: 0, backgroundColor: '#1E2C26', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 24, alignItems: 'center' },
  sheetBtn: { alignSelf: 'stretch', marginTop: 8, minHeight: 52, borderRadius: 28, justifyContent: 'center' },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold },
  sheetBg: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheetBackdrop: { flex: 1 },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 18 },
  sheetScroll: { flexGrow: 0, flexShrink: 0 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  sheetTitle: { flex: 1, fontSize: 22, fontFamily: font.bold, color: '#1E2C26' },
  sheetX: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { backgroundColor: '#F7F1E8', borderRadius: 16, paddingVertical: 6, paddingHorizontal: 14, marginBottom: 12 },
  summaryRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, paddingVertical: 10 },
  summaryLabel: { color: '#5E5952', fontFamily: font.medium, fontSize: 14 },
  summaryValue: { flex: 1, textAlign: 'right', color: '#1E2C26', fontFamily: font.semibold, fontSize: 14, lineHeight: 20 },
  summaryMoney: { color: colors.copper },
  payNote: { color: '#5E5952', fontFamily: font.regular, marginBottom: 14, lineHeight: 20 },
  fieldLabel: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15, marginBottom: 8, marginTop: 8 },
  input: { backgroundColor: '#EBE3D6', borderRadius: 16, paddingHorizontal: 16, minHeight: 52, marginBottom: 12, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  payRow: { flexDirection: 'row', marginBottom: 12 },
  link: { color: '#1E2C26', fontFamily: font.semibold },
});
