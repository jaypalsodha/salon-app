import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, TextInput, Modal, ActivityIndicator, Keyboard, Platform, Linking, InputAccessoryView, Pressable, Share, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useCallback, useMemo, useRef, type ComponentRef } from 'react';
import { useScreenHeader } from '../../lib/screenHeader';
import * as WebBrowser from 'expo-web-browser';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../../lib/api';
import { googleStartUrl, rememberSalon } from '../../lib/googleReturn';
import { saveSecret } from '../../lib/session';
import { colors, font } from '../../lib/theme';
import { BOOKING_DAYS_AHEAD, istDateString, istDayParts, nextDays } from '../../lib/time';
import { dayKeyFromDate, isClosedOn, weekFrom, type DayKey } from '../../lib/hours';
import { asWaitBadge, joinWaitPill, shortWaitLabel, WAIT_BADGE_COLORS, type WaitInfo } from '../../lib/waitBadge';
import { useLocale } from '../../lib/i18n';
import { directionsUrl } from '../../lib/maps';
import { requestOtp, verifyOtp } from '../../lib/otpAuth';
import { Banner } from '../../components/Banner';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { ScreenHeader } from '../../components/ScreenHeader';

function slotClock(iso: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

const DAY_NAME: Record<DayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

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

function formatReviewWhen(iso: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

const REVIEW_PREVIEW_COUNT = 2;

export default function SalonDetail() {
  const { id } = useLocalSearchParams();
  const salonId = String(id || '');
  const router = useRouter();
  const { t } = useLocale();
  const [salon, setSalon] = useState<any>(null);
  const [reviews, setReviews] = useState<any[]>([]);
  const [reviewsMeta, setReviewsMeta] = useState<{ rating: number | null; review_count: number }>({ rating: null, review_count: 0 });
  const [reviewsExpanded, setReviewsExpanded] = useState(false);
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [selectedService, setSelectedService] = useState<any>(null);
  const [selectedDate, setSelectedDate] = useState(nextDays()[0].date);
  const [slots, setSlots] = useState<any[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<any>(null);
  const [showSheet, setShowSheet] = useState(false);
  const [showJoinSheet, setShowJoinSheet] = useState(false);
  const [visitMode, setVisitMode] = useState<'queue' | 'later'>('queue');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentMode, setPaymentMode] = useState<'at_salon' | 'online'>('at_salon');
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [guestBookingEnabled, setGuestBookingEnabled] = useState(false);
  const [otpAuthEnabled, setOtpAuthEnabled] = useState(false);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devCodeHint, setDevCodeHint] = useState('');
  const [error, setError] = useState('');
  const [sheetError, setSheetError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [saved, setSaved] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const timeY = useRef(0);
  const servicesY = useRef(0);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const days = nextDays(BOOKING_DAYS_AHEAD + 1);
  const phoneAccessoryId = 'strand-phone-done';
  useScreenHeader({
    headerShown: false,
    title: salon?.name || 'Salon',
    headerTitle: salon?.name || 'Salon',
  });

  useEffect(() => {
    setServiceQuery('');
  }, [salonId]);

  useEffect(() => {
    if (!showSheet && !showJoinSheet) return;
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
  }, [showSheet, showJoinSheet]);

  const loadSlots = useCallback(async (date: string) => {
    const res = await api<any[]>(`/api/salons/${salonId}/slots?date=${date}`);
    setSlots(res.ok && Array.isArray(res.data) ? res.data : []);
    if (!res.ok) setError(res.error);
  }, [salonId]);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const [salonRes, configRes, reviewsRes] = await Promise.all([
        api(`/api/salons/${salonId}`),
        api<{
          payments_enabled: boolean;
          guest_booking_enabled: boolean;
          otp_auth_enabled?: boolean;
          google_auth_enabled?: boolean;
        }>('/api/config'),
        api<{ rating: number | null; review_count: number; reviews: any[] }>(`/api/salons/${salonId}/reviews?limit=20`),
      ]);
      if (!active) return;
      setReviewsExpanded(false);
      setExpandedComments({});
      if (!salonRes.ok || !salonRes.data) {
        setError(salonRes.error || 'Could not load this salon');
        setSalon(null);
        setReviews([]);
        setReviewsMeta({ rating: null, review_count: 0 });
      } else {
        setSalon(salonRes.data);
        if (reviewsRes.ok && reviewsRes.data) {
          setReviews(Array.isArray(reviewsRes.data.reviews) ? reviewsRes.data.reviews : []);
          setReviewsMeta({
            rating: reviewsRes.data.rating ?? null,
            review_count: Number(reviewsRes.data.review_count || 0),
          });
        } else {
          setReviews([]);
          setReviewsMeta({
            rating: salonRes.data.rating ?? null,
            review_count: Number(salonRes.data.review_count || 0),
          });
        }
      }
      setPaymentsEnabled(Boolean(configRes.ok && configRes.data?.payments_enabled));
      setGuestBookingEnabled(Boolean(configRes.ok && configRes.data?.guest_booking_enabled));
      setOtpAuthEnabled(Boolean(configRes.ok && configRes.data?.otp_auth_enabled));
      setGoogleAuthEnabled(Boolean(configRes.ok && configRes.data?.google_auth_enabled));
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
    const waitInfo = (salon?.wait || null) as WaitInfo | null;
    if (waitInfo && waitInfo.accept_joins === false) setVisitMode('later');
    else if (waitInfo?.accept_joins) setVisitMode('queue');
  }, [salon?.id, salon?.wait?.accept_joins, salon?.wait?.live_status]);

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

  const ensureGuest = async () => {
    if (name.trim().length < 2) {
      setSheetError('Enter your name');
      return null;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setSheetError('Phone must be 10 digits starting with 6-9');
      return null;
    }
    const guest = await api<{ token: string }>('/api/auth/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), phone }),
    });
    if (!guest.ok || !guest.data?.token) {
      setSheetError(guest.error);
      return null;
    }
    await saveSecret('user_token', guest.data.token);
    await AsyncStorage.multiSet([['guest_name', name.trim()], ['guest_phone', phone]]);
    return guest.data.token;
  };

  const sendSheetOtp = async () => {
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
      const res = await requestOtp(phone, name.trim());
      if (!res.ok) {
        setSheetError(res.error || 'Could not send code');
        return;
      }
      setOtpSent(true);
      setDevCodeHint(res.data?.dev_code ? String(res.data.dev_code) : '');
      if (res.data?.dev_code) setOtpCode(res.data.dev_code);
    } finally {
      setBusy(false);
    }
  };

  const bookWithToken = async (token: string) => {
    if (!selectedService || !selectedSlot) {
      setSheetError('Choose a service and time');
      return;
    }
    const res = await api<any>('/api/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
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
    setOtpSent(false);
    setOtpCode('');
    setDevCodeHint('');
    if (res.data.payment_url) {
      await WebBrowser.openBrowserAsync(res.data.payment_url);
    }
    router.push(`/booking/${res.data.id}`);
  };

  const book = async () => {
    Keyboard.dismiss();
    setSheetError('');
    if (!selectedService || !selectedSlot) {
      setSheetError('Choose a service and time');
      return;
    }
    if (otpAuthEnabled && !otpSent) {
      await sendSheetOtp();
      return;
    }
    setBusy(true);
    try {
      if (otpAuthEnabled) {
        if (!/^\d{4,8}$/.test(otpCode.trim())) {
          setSheetError('Enter the SMS code');
          return;
        }
        const verified = await verifyOtp(phone, otpCode.trim(), name.trim());
        if (!verified.ok || !verified.data?.token) {
          setSheetError(verified.error || 'Could not verify code');
          return;
        }
        await bookWithToken(verified.data.token);
        return;
      }
      const token = await ensureGuest();
      if (!token) return;
      await bookWithToken(token);
    } finally {
      setBusy(false);
    }
  };

  const joinWithToken = async (token: string) => {
    if (!selectedService) {
      setSheetError('Choose a service');
      return;
    }
    const key = `join:${salonId}:${selectedService.id}:${Date.now()}`;
    const res = await api<any>('/api/queue/join', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': key,
      },
      body: JSON.stringify({
        salon_id: salonId,
        service_ids: [selectedService.id],
        customer_name: name.trim(),
        customer_phone: phone,
        idempotency_key: key,
      }),
    });
    if (!res.ok || !res.data?.id) {
      setSheetError(res.error || 'Could not join the queue');
      return;
    }
    await AsyncStorage.setItem('active_queue_entry_id', res.data.id);
    setShowJoinSheet(false);
    setSheetError('');
    setOtpSent(false);
    setOtpCode('');
    setDevCodeHint('');
    Keyboard.dismiss();
    router.replace(`/queue/${res.data.id}`);
  };

  const joinQueue = async () => {
    Keyboard.dismiss();
    setSheetError('');
    if (!selectedService) {
      setSheetError('Choose a service');
      return;
    }
    if (otpAuthEnabled && !otpSent) {
      await sendSheetOtp();
      return;
    }
    setBusy(true);
    try {
      if (otpAuthEnabled) {
        if (!/^\d{4,8}$/.test(otpCode.trim())) {
          setSheetError('Enter the SMS code');
          return;
        }
        const verified = await verifyOtp(phone, otpCode.trim(), name.trim());
        if (!verified.ok || !verified.data?.token) {
          setSheetError(verified.error || 'Could not verify code');
          return;
        }
        await joinWithToken(verified.data.token);
        return;
      }
      const token = await ensureGuest();
      if (!token) return;
      await joinWithToken(token);
    } finally {
      setBusy(false);
    }
  };

  const openJoinSheet = () => {
    setSheetError('');
    setOtpSent(false);
    setOtpCode('');
    setDevCodeHint('');
    setShowJoinSheet(true);
  };

  const openBookSheet = () => {
    setSheetError('');
    setOtpSent(false);
    setOtpCode('');
    setDevCodeHint('');
    setShowSheet(true);
  };

  const serviceNeedle = serviceQuery.trim().toLowerCase();
  const visibleServices = useMemo(() => {
    const list: any[] = Array.isArray(salon?.services) ? salon.services : [];
    if (!serviceNeedle) return list;
    return list.filter((service) => {
      const hay = [
        String(service.name || ''),
        String(service.category || ''),
      ].join(' ').toLowerCase();
      return hay.includes(serviceNeedle);
    });
  }, [salon?.services, serviceNeedle]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <Stack.Screen options={{ headerShown: false, title: 'Salon' }} />
        <ScreenHeader title="Salon" fallback="/discover" />
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  if (!salon) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <Stack.Screen options={{ headerShown: false, title: 'Salon' }} />
        <ScreenHeader title="Salon" fallback="/discover" />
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
  const holidayDays = week.filter((day) => day.closed).map((day) => DAY_NAME[day.day]);
  const todayRow = week.find((row) => row.day === dayKeyFromDate(istDateString(new Date())));
  const openHours = todayRow && !todayRow.closed
    ? `Today · ${clockLabel(todayRow.open_time).replace(':00', '')}–${clockLabel(todayRow.close_time).replace(':00', '')}`
    : '';
  const freeChairs = Number(salon.chairs_free_now) || 0;
  const wait = (salon.wait || null) as WaitInfo | null;
  const waitBadge = asWaitBadge(wait?.badge);
  const waitColors = WAIT_BADGE_COLORS[waitBadge];
  const canBook = guestBookingEnabled || otpAuthEnabled;
  const acceptJoins = Boolean(wait?.accept_joins) && canBook;
  const chairLine = wait
    ? shortWaitLabel(wait)
    : !todayRow || todayRow.closed
      ? t('wait.closed')
      : salon.is_open_now
        ? `Open now · ${freeChairs} ${freeChairs === 1 ? 'chair' : 'chairs'} free`
        : t('wait.closed');
  const allServices: any[] = Array.isArray(salon.services) ? salon.services : [];
  const showServiceSearch = allServices.length >= 8;
  const salonCategories: string[] = [...new Set<string>(
    allServices
      .map((service: any) => String(service.category || '').trim())
      .filter(Boolean),
  )].slice(0, 3);
  const mapUrl = directionsUrl(salon);
  const effectiveMode = acceptJoins ? visitMode : 'later';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Stack.Screen options={{ headerShown: false, title: salon.name || 'Salon' }} />
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 16 }}
      >
        <View>
          <Image source={{ uri: salon.photo_url }} style={styles.photo} />
          <TouchableOpacity
            style={styles.back}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/discover'))}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons name="chevron-back" size={22} color="#F7F1E8" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.heart} onPress={toggleSaved} accessibilityRole="button" accessibilityLabel={saved ? 'Saved salon' : 'Save salon'}>
            <Ionicons name={saved ? 'heart' : 'heart-outline'} size={20} color="#F7F1E8" />
          </TouchableOpacity>
        </View>
        <View style={styles.content}>
          <View style={styles.salonInfoCard}>
            <View style={styles.nameRow}>
              <View style={styles.nameCol}>
                <Text style={styles.name} numberOfLines={2}>{salon.name}</Text>
                {salon.tagline ? <Text style={styles.tagline} numberOfLines={2}>{salon.tagline}</Text> : null}
              </View>
              <View style={styles.nameActions}>
                <View style={styles.ratingPill}>
                  <Ionicons name="star" size={13} color="#C17A3A" />
                  <Text style={styles.ratingText}>
                    {(reviewsMeta.rating ?? salon.rating)
                      ? Number(reviewsMeta.rating ?? salon.rating).toFixed(1)
                      : t('salon.reviewsNew')}
                  </Text>
                </View>
                <TouchableOpacity style={styles.share} onPress={shareSalon} accessibilityRole="button" accessibilityLabel="Share salon" hitSlop={6}>
                  <Ionicons name="share-outline" size={16} color="#5E5952" />
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.facts}>
              <Text style={styles.serviceCount}>{t('salon.servicesCount', { n: salon.services?.length || 0 })}</Text>
              {salonCategories.map((category) => <Text key={category} style={styles.fact}>{category}</Text>)}
            </View>

            <View style={styles.infoDivider} />
            <View style={styles.availabilityInfo}>
              <View style={styles.statusRow}>
                <View style={[styles.statusDot, { backgroundColor: waitColors.fg }, (!wait?.accept_joins && waitBadge === 'grey') && styles.statusDotOff]} />
                <Text style={styles.statusText}>{chairLine}</Text>
              </View>
              {wait ? (
                <View style={[styles.waitPill, { backgroundColor: waitColors.bg, borderColor: waitColors.border }]}>
                  <Text style={[styles.waitPillText, { color: waitColors.fg }]}>
                    {joinWaitPill(wait)}
                  </Text>
                </View>
              ) : null}
              {openHours ? <Text style={styles.hoursLine}>{openHours}</Text> : null}
              {holidayDays.length > 0 ? (
                <View style={styles.holidayLine}>
                  <Ionicons name="calendar-outline" size={13} color={colors.copper} />
                  <Text style={styles.holidayText}>
                    Weekly off · {holidayDays.join(', ')}
                  </Text>
                </View>
              ) : null}
            </View>

            {salon.address || mapUrl ? (
              <>
                <View style={styles.infoDivider} />
                <View style={styles.locationRow}>
                  {salon.address ? (
                    <View style={styles.addressRow}>
                      <Ionicons name="location-outline" size={16} color={colors.copper} />
                      <Text style={styles.address} numberOfLines={2}>{salon.address}</Text>
                    </View>
                  ) : null}
                  {mapUrl ? (
                    <TouchableOpacity
                      style={styles.directions}
                      onPress={() => Linking.openURL(mapUrl)}
                      accessibilityRole="button"
                      accessibilityLabel={salon.name ? `Get directions to ${salon.name}` : 'Get directions'}
                    >
                      <Ionicons name="navigate-outline" size={15} color="#5E5952" />
                      <Text style={styles.directionsText}>Map</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </>
            ) : null}
            <View style={styles.langRow}>
              <LanguageSwitcher />
            </View>
          </View>

          <Banner message={error} />
          {!canBook ? (
            <Text style={styles.bookingNotice}>{t('salon.bookingNeedsSignIn')}</Text>
          ) : null}

          {canBook ? (
            <View style={styles.bookBlock}>
              <Text style={styles.stepLabel}>{t('salon.stepVisit')}</Text>
              <View style={styles.modeRow}>
                <TouchableOpacity
                  style={[styles.modeChip, effectiveMode === 'queue' && styles.modeChipOn, !acceptJoins && styles.disabled]}
                  disabled={!acceptJoins}
                  onPress={() => setVisitMode('queue')}
                  accessibilityRole="button"
                  accessibilityState={{ selected: effectiveMode === 'queue', disabled: !acceptJoins }}
                  accessibilityLabel={`${t('salon.stepVisit')}: ${t('salon.joinQueue')}`}
                >
                  <Ionicons name="people-outline" size={15} color={effectiveMode === 'queue' ? '#1E2C26' : '#8A837A'} />
                  <Text style={[styles.modeChipText, effectiveMode === 'queue' && styles.modeChipTextOn]}>{t('salon.joinQueue')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modeChip, effectiveMode === 'later' && styles.modeChipOn]}
                  onPress={() => setVisitMode('later')}
                  accessibilityRole="button"
                  accessibilityState={{ selected: effectiveMode === 'later' }}
                  accessibilityLabel={`${t('salon.stepVisit')}: ${t('salon.bookLater')}`}
                >
                  <Ionicons name="calendar-outline" size={15} color={effectiveMode === 'later' ? '#1E2C26' : '#8A837A'} />
                  <Text style={[styles.modeChipText, effectiveMode === 'later' && styles.modeChipTextOn]}>{t('salon.bookLater')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          <View onLayout={(event) => { servicesY.current = event.nativeEvent.layout.y; }}>
            <Text style={styles.heading}>{t('salon.selectService')}</Text>
            {showServiceSearch ? (
              <View style={styles.serviceSearchWrap}>
                <Ionicons name="search" size={16} color="#8A837A" />
                <TextInput
                  style={styles.serviceSearch}
                  value={serviceQuery}
                  onChangeText={setServiceQuery}
                  placeholder={t('salon.searchServices')}
                  placeholderTextColor="#8A837A"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  accessibilityLabel={t('salon.searchServices')}
                />
                {serviceQuery ? (
                  <TouchableOpacity
                    onPress={() => setServiceQuery('')}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('salon.clearServiceSearch')}
                  >
                    <Ionicons name="close" size={16} color="#5E5952" />
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {visibleServices.map((service: any) => {
              const on = selectedService?.id === service.id;
              return (
                <TouchableOpacity
                  key={service.id}
                  style={[styles.service, on && styles.serviceOn]}
                  onPress={() => {
                    setSelectedService(service);
                    setSelectedSlot(null);
                    if (effectiveMode === 'later') {
                      setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(servicesY.current + timeY.current - 12, 0), animated: true }), 60);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${service.name}, ${service.duration_min} minutes, ₹${service.price_inr}`}
                >
                  <View style={styles.serviceCopy}>
                    <Text style={styles.serviceName} numberOfLines={1}>{service.name}</Text>
                    <Text style={styles.meta}>{service.category} · {service.duration_min} min</Text>
                  </View>
                  <Text style={styles.price}>₹{service.price_inr}</Text>
                  {on ? <Ionicons name="checkmark-circle" size={20} color="#1E2C26" /> : <View style={styles.serviceRadio} />}
                </TouchableOpacity>
              );
            })}
            {showServiceSearch && serviceNeedle && visibleServices.length === 0 ? (
              <Text style={styles.serviceSearchEmpty}>{t('salon.noServiceMatch')}</Text>
            ) : null}
          </View>

          {effectiveMode === 'queue' ? (
            <Text style={styles.prompt}>
              {selectedService
                ? t('salon.readyJoin', { name: selectedService.name })
                : t('salon.chooseThenJoin')}
            </Text>
          ) : !selectedService ? <Text style={styles.prompt}>{t('salon.chooseServicePrompt')}</Text> : (
            <View onLayout={(event) => { timeY.current = event.nativeEvent.layout.y; }}>
          <Text style={[styles.heading, styles.dateHeading]}>{t('salon.pickDate')}</Text>
          <Text style={styles.dateHint}>Swipe to see dates up to 30 days ahead</Text>
          <View style={styles.dayScroll}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled contentContainerStyle={styles.dayContent}>
              {days.map((day, index) => {
                const parts = istDayParts(day.date);
                const on = selectedDate === day.date;
                const holiday = isClosedOn(week, day.date);
                return (
                  <TouchableOpacity
                    key={day.date}
                    style={[styles.dayCard, holiday && styles.holidayDayCard, on && styles.dayCardOn]}
                    onPress={() => { setSelectedDate(day.date); setSelectedSlot(null); }}
                    accessibilityRole="button"
                    accessibilityLabel={`${parts.weekday}, ${parts.day} ${parts.month}${holiday ? ', weekly holiday' : ''}`}
                  >
                    <Text style={[styles.dayTop, on && styles.dayTextOn]}>{index === 0 ? 'Today' : parts.weekday}</Text>
                    <Text style={[styles.dayBottom, on && styles.dayTextOn]}>{parts.day} {parts.month}</Text>
                    {holiday ? <Text style={[styles.dayHoliday, on && styles.dayHolidayOn]}>Holiday</Text> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
          <Text style={styles.heading}>{t('salon.availableSlots')}</Text>

          {closedDay ? (
            <View style={styles.closedDayNotice} accessibilityRole="alert">
              <View style={styles.closedDayIcon}>
                <Ionicons name="calendar-clear-outline" size={19} color={colors.copper} />
              </View>
              <View style={styles.closedDayCopy}>
                <Text style={styles.closedDayTitle}>Closed on this date</Text>
                <Text style={styles.closedDayText}>No appointment times are available. Choose another day.</Text>
              </View>
            </View>
          ) : null}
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
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled }}
                        accessibilityLabel={`${slotClock(slot.start_at)}, ${slot.label}`}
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
          <View style={styles.reviewsCard}>
            <View style={styles.reviewsHeader}>
              <View style={styles.reviewsTitleCol}>
                <Text style={styles.reviewsHeading}>{t('salon.reviewsTitle')}</Text>
                {reviewsMeta.review_count > 0 ? (
                  <Text style={styles.reviewsSummary}>
                    {reviewsMeta.review_count === 1
                      ? t('salon.reviewsCountOne')
                      : t('salon.reviewsCount', { n: reviewsMeta.review_count })}
                  </Text>
                ) : (
                  <Text style={styles.reviewsEmpty}>{t('salon.reviewsEmpty')}</Text>
                )}
              </View>
              {reviewsMeta.review_count > 0 ? (
                <View style={styles.reviewsScoreBadge} accessibilityLabel={t('salon.reviewsSummary', {
                  rating: Number(reviewsMeta.rating || 0).toFixed(1),
                  n: reviewsMeta.review_count,
                })}>
                  <Ionicons name="star" size={16} color="#C17A3A" />
                  <Text style={styles.reviewsScoreValue}>
                    {Number(reviewsMeta.rating || 0).toFixed(1)}
                  </Text>
                </View>
              ) : (
                <View style={styles.reviewsScoreQuiet}>
                  <Ionicons name="star-outline" size={16} color="#9A9288" />
                </View>
              )}
            </View>

            {reviewsMeta.review_count === 0 ? (
              <View style={styles.reviewsEmptyBox}>
                <Ionicons name="chatbubble-ellipses-outline" size={22} color="#9A5724" />
                <Text style={styles.reviewsEmptyHint}>{t('salon.reviewsEmptyHint')}</Text>
              </View>
            ) : null}

            {(reviewsExpanded ? reviews : reviews.slice(0, REVIEW_PREVIEW_COUNT)).map((review) => {
              const author = String(review.author_name || t('salon.reviewsGuest')).trim() || t('salon.reviewsGuest');
              const initial = author.charAt(0).toUpperCase();
              const rating = Number(review.rating || 0);
              const comment = String(review.comment || '').trim();
              const commentLong = comment.length > 110;
              const commentOpen = Boolean(expandedComments[review.id]);
              const meta = [review.service_name, review.created_at ? formatReviewWhen(review.created_at) : '']
                .filter(Boolean)
                .join(' · ');
              return (
                <View key={review.id} style={styles.reviewItem}>
                  <View style={styles.reviewIdentity}>
                    <View style={styles.reviewAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                      <Text style={styles.reviewAvatarText}>{initial}</Text>
                    </View>
                    <View style={styles.reviewIdentityText}>
                      <Text style={styles.reviewAuthor} numberOfLines={1}>{author}</Text>
                      {meta ? <Text style={styles.reviewMeta} numberOfLines={1}>{meta}</Text> : null}
                    </View>
                    <View style={styles.reviewStars} accessibilityLabel={`${rating} of 5`}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Ionicons
                          key={star}
                          name={star <= rating ? 'star' : 'star-outline'}
                          size={12}
                          color="#C17A3A"
                        />
                      ))}
                    </View>
                  </View>
                  {comment ? (
                    <>
                      <Text
                        style={styles.reviewComment}
                        numberOfLines={commentLong && !commentOpen ? 2 : undefined}
                      >
                        {comment}
                      </Text>
                      {commentLong ? (
                        <TouchableOpacity
                          onPress={() => setExpandedComments((prev) => ({ ...prev, [review.id]: !commentOpen }))}
                          accessibilityRole="button"
                          accessibilityLabel={commentOpen ? t('salon.reviewsCommentLess') : t('salon.reviewsCommentMore')}
                          hitSlop={8}
                        >
                          <Text style={styles.reviewCommentToggle}>
                            {commentOpen ? t('salon.reviewsCommentLess') : t('salon.reviewsCommentMore')}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </>
                  ) : (
                    <Text style={styles.reviewNoComment}>{t('salon.reviewsStarsOnly')}</Text>
                  )}
                </View>
              );
            })}

            {reviews.length > REVIEW_PREVIEW_COUNT ? (
              <TouchableOpacity
                style={styles.reviewsExpandBtn}
                onPress={() => setReviewsExpanded((open) => !open)}
                accessibilityRole="button"
                accessibilityState={{ expanded: reviewsExpanded }}
                accessibilityLabel={
                  reviewsExpanded
                    ? t('salon.reviewsShowLess')
                    : t('salon.reviewsShowMore', { n: reviews.length - REVIEW_PREVIEW_COUNT })
                }
              >
                <Text style={styles.reviewsExpandText}>
                  {reviewsExpanded
                    ? t('salon.reviewsShowLess')
                    : t('salon.reviewsShowMore', { n: reviews.length - REVIEW_PREVIEW_COUNT })}
                </Text>
                <Ionicons
                  name={reviewsExpanded ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color="#1E2C26"
                />
              </TouchableOpacity>
            ) : null}
          </View>

        </View>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <View style={styles.barCopy}>
          <Text style={styles.barTitle} numberOfLines={1}>{selectedService ? selectedService.name : t('salon.chooseService')}</Text>
          <Text style={styles.barSub} numberOfLines={1}>
            {effectiveMode === 'queue'
              ? (acceptJoins ? (selectedService ? t('salon.readyBar') : t('salon.thenJoin')) : t('salon.pausedBar'))
              : (selectedSlot ? barWhen(selectedSlot.start_at) : selectedService ? t('salon.chooseTime') : t('salon.thenPickTime'))}
          </Text>
        </View>
        {(() => {
          const queueReady = Boolean(selectedService && acceptJoins);
          const bookReady = Boolean(selectedService && selectedSlot && canBook);
          const needsService = !selectedService;
          const needsTime = effectiveMode === 'later' && selectedService && !selectedSlot;
          const ctaLabel = !canBook
            ? t('salon.comingSoon')
            : effectiveMode === 'queue'
              ? (needsService ? t('salon.ctaChooseService') : (!acceptJoins ? t('salon.pausedBar') : t('salon.joinCta')))
              : (needsService
                ? t('salon.ctaChooseService')
                : needsTime
                  ? t('salon.ctaPickTime')
                  : t('salon.bookPrice', { price: selectedService.price_inr }));
          const canSubmit = effectiveMode === 'queue' ? queueReady : bookReady;
          const onCta = () => {
            if (!canBook) return;
            if (needsService) {
              scrollRef.current?.scrollTo({ y: Math.max(servicesY.current - 24, 0), animated: true });
              return;
            }
            if (effectiveMode === 'later' && needsTime) {
              scrollRef.current?.scrollTo({ y: Math.max(servicesY.current + timeY.current - 12, 0), animated: true });
              return;
            }
            if (effectiveMode === 'queue') openJoinSheet();
            else openBookSheet();
          };
          const a11yLabel = canSubmit && selectedService
            ? `${ctaLabel} · ${selectedService.name}`
            : ctaLabel;
          return (
            <TouchableOpacity
              style={[styles.bookPill, (!canSubmit && !needsService && !needsTime) && styles.disabled]}
              disabled={!canBook || (effectiveMode === 'queue' && !acceptJoins && !needsService)}
              onPress={onCta}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canBook || (effectiveMode === 'queue' && !acceptJoins && !needsService) }}
              accessibilityLabel={a11yLabel}
            >
              <Text style={styles.btnText}>{ctaLabel}</Text>
            </TouchableOpacity>
          );
        })()}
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
              <View style={styles.promiseBox}>
                <Text style={styles.promiseTitle}>{paymentsEnabled ? 'Choose how to pay' : t('salon.payAtSalon')}</Text>
                <Text style={styles.payNote}>
                  {paymentsEnabled
                    ? 'Online pay holds the chair for 20 minutes. Pay at salon means you settle when you arrive.'
                    : otpAuthEnabled
                      ? t('salon.payNoteBookOtp')
                      : 'Payment is due at the salon when you arrive. No online payment is collected for this booking.'}
                </Text>
                <Text style={styles.payNote}>
                  After booking you get a reference to show at the chair. Spalon does not send SMS or email reminders yet.
                </Text>
                <Text style={styles.payNote}>
                  Cancel or reschedule any time before the visit starts. Paid cancellations go to manual refund review; refunds are not automatic.
                </Text>
              </View>
              {Platform.OS === 'web' && googleAuthEnabled && !otpAuthEnabled ? (
                <TouchableOpacity style={styles.googleBtn} onPress={continueWithGoogle} accessibilityRole="button" accessibilityLabel="Continue with Google">
                  <Text style={styles.googleText}>Continue with Google</Text>
                </TouchableOpacity>
              ) : null}
              <Banner message={sheetError} />
              <Text style={styles.fieldLabel}>{t('salon.yourName')}</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Aarav Sharma"
                placeholderTextColor="#8A837A"
                value={name}
                onChangeText={setName}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => phoneRef.current?.focus()}
                accessibilityLabel={t('salon.yourName')}
              />
              <Text style={styles.fieldLabel}>{t('salon.phone')}</Text>
              <TextInput
                ref={phoneRef}
                style={styles.input}
                placeholder="10-digit mobile number"
                placeholderTextColor="#8A837A"
                value={phone}
                onChangeText={(value) => { setPhone(value); setOtpSent(false); setDevCodeHint(''); }}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={10}
                inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
                accessibilityLabel={t('salon.phone')}
              />
              {otpAuthEnabled && otpSent ? (
                <>
                  <Text style={styles.fieldLabel}>{t('salon.smsCode')}</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="6-digit code"
                    placeholderTextColor="#8A837A"
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={8}
                    accessibilityLabel={t('salon.smsCode')}
                  />
                  {devCodeHint ? <Text style={styles.devHint}>{t('salon.localCode', { code: devCodeHint })}</Text> : null}
                  <TouchableOpacity onPress={sendSheetOtp} disabled={busy} accessibilityRole="button" accessibilityLabel={t('salon.resend')}>
                    <Text style={styles.link}>{t('salon.resend')}</Text>
                  </TouchableOpacity>
                </>
              ) : null}
              {paymentsEnabled ? (
                <View style={styles.payRow}>
                  {(['at_salon', 'online'] as const).map((mode) => (
                    <TouchableOpacity
                      key={mode}
                      style={[styles.chip, paymentMode === mode && styles.chipActive]}
                      onPress={() => setPaymentMode(mode)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: paymentMode === mode }}
                      accessibilityLabel={mode === 'at_salon' ? 'Pay at salon' : 'Pay online'}
                    >
                      <Text style={[styles.chipText, paymentMode === mode && styles.chipTextActive]}>{mode === 'at_salon' ? 'Pay at salon' : 'Pay online'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              <TouchableOpacity
                style={[styles.btn, styles.sheetBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={book}
                accessibilityRole="button"
                accessibilityLabel={otpAuthEnabled && !otpSent ? t('salon.sendCode') : t('salon.verifyBook')}
              >
                <Text style={styles.btnText}>
                  {busy
                    ? (otpAuthEnabled && !otpSent ? t('salon.sending') : t('salon.booking'))
                    : otpAuthEnabled && !otpSent
                      ? t('salon.sendCode')
                      : otpAuthEnabled
                        ? t('salon.verifyBook')
                        : 'Confirm booking'}
                </Text>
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

      <Modal visible={showJoinSheet} transparent animationType="slide" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => { Keyboard.dismiss(); setShowJoinSheet(false); }}>
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) Keyboard.dismiss();
              else setShowJoinSheet(false);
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
                <Text style={styles.sheetTitle}>{t('salon.joinSheetTitle')}</Text>
                <TouchableOpacity style={styles.sheetX} onPress={() => { Keyboard.dismiss(); setShowJoinSheet(false); }} accessibilityRole="button" accessibilityLabel="Close">
                  <Ionicons name="close" size={22} color="#1E2C26" />
                </TouchableOpacity>
              </View>
              <View style={styles.summary}>
                {[
                  { label: 'Salon', value: salon.name },
                  { label: 'Service', value: selectedService ? `${selectedService.name} · ${selectedService.duration_min} min` : '' },
                  { label: 'Wait', value: wait ? shortWaitLabel(wait) : '' },
                  { label: 'Amount', value: selectedService ? `₹${selectedService.price_inr}` : '' },
                ].filter((row) => row.value).map((row) => (
                  <View key={row.label} style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{row.label}</Text>
                    <Text style={[styles.summaryValue, row.label === 'Amount' && styles.summaryMoney]}>{row.value}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.promiseBox}>
                <Text style={styles.promiseTitle}>{t('salon.payAtSalon')}</Text>
                <Text style={styles.payNote}>
                  {otpAuthEnabled ? t('salon.payNoteOtp') : t('salon.payNote')}
                </Text>
              </View>
              <Banner message={sheetError} />
              <Text style={styles.fieldLabel}>{t('salon.yourName')}</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Aarav Sharma"
                placeholderTextColor="#8A837A"
                value={name}
                onChangeText={setName}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => phoneRef.current?.focus()}
                accessibilityLabel={t('salon.yourName')}
              />
              <Text style={styles.fieldLabel}>{t('salon.phone')}</Text>
              <TextInput
                ref={phoneRef}
                style={styles.input}
                placeholder="10-digit mobile number"
                placeholderTextColor="#8A837A"
                value={phone}
                onChangeText={(value) => { setPhone(value); setOtpSent(false); setDevCodeHint(''); }}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={10}
                inputAccessoryViewID={Platform.OS === 'ios' ? phoneAccessoryId : undefined}
                accessibilityLabel={t('salon.phone')}
              />
              {otpAuthEnabled && otpSent ? (
                <>
                  <Text style={styles.fieldLabel}>{t('salon.smsCode')}</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="6-digit code"
                    placeholderTextColor="#8A837A"
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={8}
                    accessibilityLabel={t('salon.smsCode')}
                  />
                  {devCodeHint ? <Text style={styles.devHint}>{t('salon.localCode', { code: devCodeHint })}</Text> : null}
                  <TouchableOpacity onPress={sendSheetOtp} disabled={busy} accessibilityRole="button" accessibilityLabel={t('salon.resend')}>
                    <Text style={styles.link}>{t('salon.resend')}</Text>
                  </TouchableOpacity>
                </>
              ) : null}
              <TouchableOpacity
                style={[styles.btn, styles.sheetBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={joinQueue}
                accessibilityRole="button"
                accessibilityLabel={otpAuthEnabled && !otpSent ? t('salon.sendCode') : t('salon.verifyJoin')}
              >
                <Text style={styles.btnText}>
                  {busy
                    ? (otpAuthEnabled && !otpSent ? t('salon.sending') : t('salon.joining'))
                    : otpAuthEnabled && !otpSent
                      ? t('salon.sendCode')
                      : otpAuthEnabled
                        ? t('salon.verifyJoin')
                        : t('salon.joinCta')}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  photo: { width: '100%', height: 180, backgroundColor: '#D5E6D8' },
  back: { position: 'absolute', top: 12, left: 12, backgroundColor: 'rgba(30,44,38,0.72)', borderRadius: 18, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', top: 12, right: 12, backgroundColor: 'rgba(30,44,38,0.72)', borderRadius: 18, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, backgroundColor: '#FFFEFB', borderTopLeftRadius: 22, borderTopRightRadius: 22, marginTop: -18 },
  salonInfoCard: {
    backgroundColor: '#F7F4EE',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 18,
    padding: 12,
  },
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  nameCol: { flex: 1, minWidth: 0 },
  name: { fontSize: 22, fontFamily: font.bold, color: '#1E2C26', lineHeight: 28, letterSpacing: -0.4 },
  nameActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0, paddingTop: 2 },
  share: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#F4E0C8',
    borderRadius: 12,
    paddingHorizontal: 8,
    minHeight: 34,
  },
  ratingText: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 13 },
  reviewsCard: {
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
    marginTop: 20,
    backgroundColor: '#F7F4EE',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    padding: 12,
    gap: 10,
  },
  reviewsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    width: '100%',
  },
  reviewsTitleCol: { flex: 1, minWidth: 0, gap: 2 },
  reviewsHeading: { fontSize: 18, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: -0.3 },
  reviewsSummary: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  reviewsEmpty: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  reviewsScoreBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F4E0C8',
    borderRadius: 16,
    paddingHorizontal: 12,
    minHeight: 40,
    flexShrink: 0,
  },
  reviewsScoreValue: { fontFamily: font.extrabold, color: '#1E2C26', fontSize: 16, letterSpacing: -0.2 },
  reviewsScoreQuiet: {
    width: 40,
    height: 40,
    borderRadius: 16,
    backgroundColor: '#F3EADF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewsEmptyBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  reviewsEmptyHint: { flex: 1, color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 19 },
  reviewItem: {
    backgroundColor: '#FFFEFB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  reviewIdentity: { flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' },
  reviewAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#D5E6D8',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  reviewAvatarText: { fontFamily: font.bold, color: '#1E2C26', fontSize: 14 },
  reviewIdentityText: { flex: 1, minWidth: 0, gap: 1 },
  reviewAuthor: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  reviewMeta: { color: '#9A9288', fontFamily: font.medium, fontSize: 12 },
  reviewStars: { flexDirection: 'row', gap: 1, flexShrink: 0 },
  reviewComment: {
    color: '#1E2C26',
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    width: '100%',
    flexShrink: 1,
  },
  reviewCommentToggle: { color: '#9A5724', fontFamily: font.semibold, fontSize: 13, marginTop: 2 },
  reviewNoComment: { color: '#9A9288', fontFamily: font.medium, fontSize: 12, fontStyle: 'italic' },
  reviewsExpandBtn: {
    marginTop: 2,
    minHeight: 44,
    borderRadius: 16,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#E8E0D3',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  reviewsExpandText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  tagline: { color: '#5E5952', marginTop: 2, fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  bookingNotice: { color: '#5E5952', fontFamily: font.medium, lineHeight: 20, marginTop: 10 },
  bookBlock: { marginTop: 16 },
  stepLabel: { color: '#8A837A', fontFamily: font.semibold, fontSize: 12, marginBottom: 8 },
  modeRow: {
    flexDirection: 'row',
    gap: 2,
    padding: 2,
    borderRadius: 12,
    backgroundColor: 'rgba(30, 44, 38, 0.06)',
  },
  modeChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  modeChipOn: { backgroundColor: '#FFFEFB' },
  modeChipText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  modeChipTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  waitPill: { alignSelf: 'flex-start', marginTop: 8, marginLeft: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 5 },
  waitPillText: { fontFamily: font.semibold, fontSize: 12 },
  langRow: { marginTop: 10, alignItems: 'flex-start' },
  infoDivider: { height: StyleSheet.hairlineWidth, backgroundColor: '#E8E0D3', marginVertical: 10 },
  availabilityInfo: { marginTop: 0 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2F7D4A' },
  statusDotOff: { backgroundColor: '#8A837A' },
  statusText: { flex: 1, color: '#1E2C26', fontFamily: font.medium, fontSize: 14, lineHeight: 20 },
  hoursLine: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, marginTop: 3, marginLeft: 16 },
  holidayLine: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4, marginLeft: 16 },
  holidayText: { color: '#7A4A25', fontFamily: font.semibold, fontSize: 12 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addressRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  address: { flex: 1, color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  meta: { color: '#5E5952', marginTop: 2, fontFamily: font.regular, fontSize: 12 },
  directions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
  },
  directionsText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 12 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 },
  serviceCount: { color: '#8A837A', fontFamily: font.medium, fontSize: 12, paddingHorizontal: 2 },
  fact: { color: '#5E5952', fontFamily: font.medium, fontSize: 12, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden', backgroundColor: 'rgba(30,44,38,0.06)' },
  price: { fontFamily: font.bold, color: colors.copper, fontSize: 15, marginLeft: 4 },
  googleBtn: { marginTop: 12, alignSelf: 'flex-start', borderWidth: 1.5, borderColor: '#1E2C26', borderRadius: 24, paddingVertical: 10, paddingHorizontal: 16 },
  googleText: { color: '#1E2C26', fontFamily: font.semibold },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  section: { fontSize: 18, fontFamily: font.bold, marginTop: 22, marginBottom: 8, color: '#1E2C26', letterSpacing: -0.2 },
  heading: { fontSize: 16, fontFamily: font.bold, marginTop: 18, marginBottom: 10, color: '#1E2C26', letterSpacing: -0.2 },
  serviceSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 12,
    paddingHorizontal: 11,
    minHeight: 40,
    marginBottom: 10,
  },
  serviceSearch: {
    flex: 1,
    minWidth: 0,
    fontFamily: font.regular,
    color: '#1E2C26',
    fontSize: 14,
    paddingVertical: 0,
  },
  serviceSearchEmpty: {
    color: '#5E5952',
    fontFamily: font.regular,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 8,
  },
  dateHeading: { marginBottom: 4 },
  dateHint: { color: '#777168', fontFamily: font.medium, fontSize: 12, marginBottom: 10 },
  dayScroll: { width: '100%', maxWidth: '100%', overflow: 'hidden', height: 72 },
  dayContent: { paddingRight: 4 },
  dayCard: { width: 68, height: 66, borderRadius: 14, backgroundColor: 'rgba(30,44,38,0.06)', alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  holidayDayCard: { backgroundColor: colors.copperWash, borderColor: '#D8A474', borderWidth: StyleSheet.hairlineWidth },
  dayCardOn: { backgroundColor: '#1E2C26' },
  dayTop: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 12, textAlign: 'center' },
  dayBottom: { fontFamily: font.medium, color: '#5E5952', fontSize: 11, marginTop: 2, textAlign: 'center' },
  dayHoliday: { color: '#7A4A25', fontFamily: font.bold, fontSize: 10, marginTop: 1 },
  dayHolidayOn: { color: '#F4E0C8' },
  dayTextOn: { color: '#F7F1E8' },
  closedDayNotice: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.copperWash, borderWidth: StyleSheet.hairlineWidth, borderColor: '#E8CDAE', borderRadius: 16, padding: 12, marginTop: 4 },
  closedDayIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: '#FFFEFB', alignItems: 'center', justifyContent: 'center' },
  closedDayCopy: { flex: 1, minWidth: 0 },
  closedDayTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 14 },
  closedDayText: { color: '#5E5952', fontFamily: font.medium, fontSize: 12, lineHeight: 17, marginTop: 3 },
  prompt: { color: '#5E5952', marginTop: 12, marginBottom: 4, fontFamily: font.regular, fontSize: 13, lineHeight: 19 },
  service: {
    backgroundColor: '#FFFEFB',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  serviceOn: { backgroundColor: 'rgba(30, 44, 38, 0.08)', borderColor: '#1E2C26' },
  serviceCopy: { flex: 1, minWidth: 0 },
  serviceName: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 15 },
  serviceRadio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#C9C1B4',
  },
  category: { color: '#5E5952', fontFamily: font.medium },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextActive: { color: '#F7F1E8' },
  period: { fontFamily: font.semibold, marginTop: 14, marginBottom: 8, color: '#8A837A', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  slotWrap: { width: '33.33%', padding: 4 },
  slot: { backgroundColor: 'rgba(30,44,38,0.06)', borderRadius: 14, minHeight: 64, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  slotSelected: { backgroundColor: '#1E2C26' },
  slotTime: { fontFamily: font.bold, color: '#1E2C26', fontSize: 13 },
  slotLabel: { fontSize: 11, color: '#5E5952', fontFamily: font.medium, marginTop: 2 },
  slotTextOn: { color: '#F7F1E8' },
  disabled: { opacity: 0.4 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: '#FFFEFB',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: '#E8E0D3',
  },
  barCopy: { flex: 1, minWidth: 0 },
  barTitle: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 15 },
  barSub: { fontFamily: font.regular, color: '#5E5952', fontSize: 12, marginTop: 2 },
  bookPill: {
    flexShrink: 0,
    backgroundColor: '#1E2C26',
    paddingHorizontal: 16,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '48%',
  },
  btn: { flexShrink: 0, backgroundColor: '#1E2C26', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 18, alignItems: 'center' },
  sheetBtn: { alignSelf: 'stretch', marginTop: 8, minHeight: 52, borderRadius: 28, justifyContent: 'center' },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 14 },
  sheetBg: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheetBackdrop: { flex: 1 },
  sheet: { backgroundColor: '#FFFEFB', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 18 },
  sheetScroll: { flexGrow: 0, flexShrink: 0 },
  accessory: { backgroundColor: '#EBE3D6', borderTopWidth: 1, borderTopColor: '#E4D8C8', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-end' },
  accessoryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  sheetTitle: { flex: 1, fontSize: 22, fontFamily: font.bold, color: '#1E2C26' },
  sheetX: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { backgroundColor: '#F3EADF', borderRadius: 18, paddingVertical: 6, paddingHorizontal: 14, marginBottom: 12 },
  summaryRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, paddingVertical: 10 },
  summaryLabel: { color: '#5E5952', fontFamily: font.medium, fontSize: 14 },
  summaryValue: { flex: 1, textAlign: 'right', color: '#1E2C26', fontFamily: font.semibold, fontSize: 14, lineHeight: 20 },
  summaryMoney: { color: colors.copper },
  promiseBox: { backgroundColor: '#F4E0C8', borderRadius: 16, padding: 12, marginBottom: 12 },
  promiseTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15, marginBottom: 4 },
  payNote: { color: '#5E5952', fontFamily: font.regular, marginBottom: 8, lineHeight: 20 },
  fieldLabel: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15, marginBottom: 8, marginTop: 8 },
  input: { backgroundColor: '#F3EADF', borderRadius: 16, paddingHorizontal: 16, minHeight: 52, marginBottom: 12, fontFamily: font.regular, color: '#1E2C26', fontSize: 16, borderWidth: 1, borderColor: '#E8E0D3' },
  payRow: { flexDirection: 'row', marginBottom: 12 },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginBottom: 10 },
  devHint: { color: '#9A5724', fontFamily: font.medium, fontSize: 13, marginBottom: 8 },
});
