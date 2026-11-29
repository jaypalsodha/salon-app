import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Image, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import * as Location from 'expo-location';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { istDateString } from '../../lib/time';
import { Banner } from '../../components/Banner';
import { DAY_LABEL, DayHours, weekFrom } from '../../lib/hours';
import { OwnerDateTimeField } from '../../components/OwnerDateTimeField';
import { ScreenHeader } from '../../components/ScreenHeader';

const CATEGORIES = ['Haircut', 'Beard', 'Color', 'Styling', 'Spa'];
const DURATIONS = ['20', '30', '60', '90'];

type ServiceDraft = { id: string; name: string; category: string; price: string; duration: string };
type StaffLeave = { id: string; start_date: string; end_date: string };
type PersonDraft = { id: string; name: string; leaves: StaffLeave[] };
type OwnerReview = {
  id: string;
  rating: number;
  comment?: string | null;
  author_name?: string;
  service_name?: string | null;
  created_at?: string | null;
};
type SettingsTab = 'salon' | 'hours' | 'prices' | 'team' | 'queue' | 'reviews';

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'salon', label: 'Salon' },
  { id: 'hours', label: 'Hours' },
  { id: 'prices', label: 'Prices' },
  { id: 'team', label: 'Team' },
  { id: 'queue', label: 'Queue' },
  { id: 'reviews', label: 'Reviews' },
];

function formatOwnerReviewWhen(iso: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

function tabFromParam(value: string | string[] | undefined): SettingsTab | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const match = SETTINGS_TABS.find((item) => item.id === raw);
  return match ? match.id : null;
}

const GRACE_OPTIONS = [5, 10, 15, 20, 30];
const LEAVE_AHEAD_OPTIONS = [10, 15, 20, 30];

function personId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function leaveDateLabel(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(`${value}T12:00:00+05:30`));
}

function clockLabel(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function openHoursMatch(days: DayHours[]) {
  const openDays = days.filter((day) => !day.closed);
  return openDays.length < 2 || openDays.every((day) => (
    day.open_time === openDays[0].open_time && day.close_time === openDays[0].close_time
  ));
}

const emptyService = (): ServiceDraft => ({ id: '', name: '', category: 'Haircut', price: '', duration: '30' });

export default function SalonEditor() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [tab, setTab] = useState<SettingsTab>(() => tabFromParam(params.tab) || 'salon');
  const [salonName, setSalonName] = useState('');
  const [tagline, setTagline] = useState('');
  const [address, setAddress] = useState('');
  const [area, setArea] = useState('');
  const [chairs, setChairs] = useState('5');
  const [week, setWeek] = useState<DayHours[]>(weekFrom());
  const [sameHours, setSameHours] = useState(true);
  const [coords, setCoords] = useState({ lat: 23.185, lng: 72.618 });
  const [photoUrl, setPhotoUrl] = useState('');
  const [services, setServices] = useState<ServiceDraft[]>([emptyService()]);
  const [people, setPeople] = useState<PersonDraft[]>([]);
  const [personDraft, setPersonDraft] = useState('');
  const [addingPerson, setAddingPerson] = useState(false);
  const [leaveFor, setLeaveFor] = useState<string | null>(null);
  const [leaveStart, setLeaveStart] = useState('');
  const [leaveEnd, setLeaveEnd] = useState('');
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [hasSalon, setHasSalon] = useState(false);
  const [reviewStatus, setReviewStatus] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [graceMin, setGraceMin] = useState(10);
  const [leaveAheadMin, setLeaveAheadMin] = useState(20);
  const [defaultServiceId, setDefaultServiceId] = useState('');
  const [ownerReviews, setOwnerReviews] = useState<OwnerReview[]>([]);
  const [ownerReviewMeta, setOwnerReviewMeta] = useState<{ rating: number | null; review_count: number }>({
    rating: null,
    review_count: 0,
  });
  const [reviewsLoading, setReviewsLoading] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Salon settings', headerTitle: 'Salon settings' });
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/owner/desk');
  };

  useEffect(() => {
    const next = tabFromParam(params.tab);
    if (next) setTab(next);
  }, [params.tab]);
  const chairCount = Math.max(1, Number(chairs) || 1);
  const firstOpenDay = week.find((day) => !day.closed);
  const openDays = week.filter((day) => !day.closed);
  const serviceCount = services.filter((service) => service.name.trim()).length;
  const leaveCount = people.reduce((count, person) => count + person.leaves.length, 0);
  const hoursHint = firstOpenDay
    ? `${openDays.length} open · ${sameHours ? `${clockLabel(firstOpenDay.open_time)}–${clockLabel(firstOpenDay.close_time)}` : 'mixed'}`
    : 'Set open days';
  const pricesHint = serviceCount ? `${serviceCount}` : 'Add';
  const teamHint = people.length ? `${people.length}` : 'Solo';

  const openTab = (next: SettingsTab) => {
    setTab(next);
    setError('');
    setConfirmClose(false);
    if (next !== 'team') {
      setAddingPerson(false);
      setLeaveFor(null);
      setLeaveStart('');
      setLeaveEnd('');
    }
  };

  const load = useCallback(async () => {
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const me = await api<{ salon?: any }>('/api/owner/me', { headers });
    if (me.status === 401) {
      router.replace('/owner/login');
      return;
    }
    if (!me.ok) {
      setError(me.error);
      setLoading(false);
      return;
    }
    const salon = me.data?.salon;
    if (salon?.name) {
      setHasSalon(true);
      setReviewStatus(salon.review_status || '');
      setReviewNote(salon.review_note || '');
      setSalonName(salon.name || '');
      setTagline(salon.tagline || '');
      setAddress(salon.address || '');
      setArea(salon.area || '');
      setChairs(String(salon.chairs || 1));
      const hours = weekFrom(salon.open_time || '10:00', salon.close_time || '20:00', salon.hours);
      setWeek(hours);
      setSameHours(openHoursMatch(hours));
      setCoords({ lat: Number(salon.lat) || 23.185, lng: Number(salon.lng) || 72.618 });
      setPhotoUrl(salon.photo_url || '');
      const drafts = Array.isArray(salon.services) && salon.services.length
        ? salon.services.map((service: any) => ({
          id: String(service.id || ''),
          name: String(service.name || ''),
          category: String(service.category || 'Haircut'),
          price: String(service.price_inr ?? ''),
          duration: String(service.duration_min ?? '30'),
        }))
        : [emptyService()];
      setServices(drafts);
      const team = Array.isArray(salon.staff)
        ? salon.staff
          .filter((person: any) => person && person.id && person.name)
          .map((person: any) => ({
            id: String(person.id),
            name: String(person.name),
            leaves: Array.isArray(person.leaves)
              ? person.leaves
                .filter((leave: any) => leave && leave.id && leave.start_date && leave.end_date)
                .map((leave: any) => ({
                  id: String(leave.id),
                  start_date: String(leave.start_date),
                  end_date: String(leave.end_date),
                }))
              : [],
          }))
        : [];
      setPeople(team);
      const serviceIds = drafts.map((service: ServiceDraft) => service.id).filter(Boolean);
      const savedDefault = String(salon.default_service_id || '');
      setDefaultServiceId(
        savedDefault && serviceIds.includes(savedDefault)
          ? savedDefault
          : (serviceIds[0] || ''),
      );
      const grace = Number(salon.grace_no_show_min);
      setGraceMin(Number.isFinite(grace) && grace >= 1 ? grace : 10);
      const leave = Number(salon.leave_ahead_min);
      setLeaveAheadMin(Number.isFinite(leave) && leave >= 5 ? leave : 20);
      setOwnerReviewMeta({
        rating: salon.rating == null ? null : Number(salon.rating),
        review_count: Number(salon.review_count || 0),
      });
    } else {
      setHasSalon(false);
      setOwnerReviews([]);
      setOwnerReviewMeta({ rating: null, review_count: 0 });
    }
    setLoading(false);
  }, [router]);

  const loadReviews = useCallback(async () => {
    if (!hasSalon) return;
    setReviewsLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api<{ rating: number | null; review_count: number; reviews: OwnerReview[] }>(
      '/api/owner/reviews?limit=50',
      { headers },
    );
    if (res.status === 401) {
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error || 'Could not load reviews');
      setReviewsLoading(false);
      return;
    }
    setOwnerReviews(Array.isArray(res.data.reviews) ? res.data.reviews : []);
    setOwnerReviewMeta({
      rating: res.data.rating ?? null,
      review_count: Number(res.data.review_count || 0),
    });
    setReviewsLoading(false);
  }, [hasSalon, router]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  useFocusEffect(useCallback(() => {
    if (tab === 'reviews') void loadReviews();
  }, [tab, loadReviews]));

  const useMyLocation = async () => {
    setError('');
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      setError('Location is off. The pin stays where it is.');
      return;
    }
    const position = await Location.getCurrentPositionAsync({});
    setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
  };

  const updateService = (index: number, patch: Partial<ServiceDraft>) => {
    setServices((current) => current.map((service, item) => item === index ? { ...service, ...patch } : service));
  };

  const updateDayTime = (dayKey: DayHours['day'], field: 'open_time' | 'close_time', value: string) => {
    setWeek((current) => current.map((row) => (
      !row.closed && (sameHours || row.day === dayKey) ? { ...row, [field]: value } : row
    )));
  };

  const toggleSameHours = () => {
    const enabled = !sameHours;
    if (enabled) {
      setWeek((current) => {
        const firstOpenDay = current.find((day) => !day.closed);
        return current.map((day) => (
          !day.closed && firstOpenDay
            ? { ...day, open_time: firstOpenDay.open_time, close_time: firstOpenDay.close_time }
            : day
        ));
      });
    }
    setSameHours(enabled);
  };

  const toggleDayClosed = (dayKey: DayHours['day']) => {
    setWeek((current) => {
      const firstOpenDay = current.find((day) => !day.closed);
      return current.map((day) => {
        if (day.day !== dayKey) return day;
        if (day.closed && sameHours && firstOpenDay) {
          return {
            ...day,
            closed: false,
            open_time: firstOpenDay.open_time,
            close_time: firstOpenDay.close_time,
          };
        }
        return { ...day, closed: !day.closed };
      });
    });
  };

  const persistTeam = async (team: PersonDraft[]) => {
    const { headers } = await bearer('owner_token');
    const staffRes = await api('/api/owner/staff', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ staff: team }),
    });
    if (!staffRes.ok) {
      setError(staffRes.error);
      setNotice('');
    }
    return staffRes.ok;
  };

  const addPerson = async () => {
    const name = personDraft.trim().replace(/\s+/g, ' ');
    if (name.length < 2) {
      setError('Enter the person\'s name');
      setNotice('');
      return;
    }
    if (people.some((person) => person.name.toLowerCase() === name.toLowerCase())) {
      setError('That name is already on the team');
      setNotice('');
      return;
    }
    if (people.length >= 8) {
      setError('A salon can list up to 8 people');
      setNotice('');
      return;
    }
    const next = [...people, { id: personId(), name, leaves: [] }];
    setError('');
    setPeople(next);
    setPersonDraft('');
    setAddingPerson(false);
    if (await persistTeam(next)) setNotice('Team updated');
  };

  const addLeave = async (person: PersonDraft) => {
    const start = leaveStart.trim();
    const end = leaveEnd.trim();
    const validDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
    };
    if (!validDate(start) || !validDate(end)) {
      setError('Enter leave dates using YYYY-MM-DD format');
      return;
    }
    if (end < start) {
      setError('The leave end date must be on or after the start date');
      return;
    }
    if (person.leaves.some((leave) => start <= leave.end_date && end >= leave.start_date)) {
      setError('This leave overlaps another leave period for this team member');
      return;
    }
    const next = people.map((item) => item.id === person.id
      ? { ...item, leaves: [...item.leaves, { id: personId(), start_date: start, end_date: end }] }
      : item);
    setLeaveBusy(true);
    const saved = await persistTeam(next);
    setLeaveBusy(false);
    if (saved) {
      setPeople(next);
      setLeaveFor(null);
      setLeaveStart('');
      setLeaveEnd('');
      setError('');
      setNotice('Leave saved');
    }
  };

  const removeLeave = async (personIdToUpdate: string, leaveId: string) => {
    const next = people.map((person) => person.id === personIdToUpdate
      ? { ...person, leaves: person.leaves.filter((leave) => leave.id !== leaveId) }
      : person);
    setLeaveBusy(true);
    const saved = await persistTeam(next);
    setLeaveBusy(false);
    if (saved) {
      setPeople(next);
      setError('');
      setNotice('Leave removed');
    }
  };

  const removePerson = async (id: string) => {
    const next = people.filter((person) => person.id !== id);
    setPeople(next);
    setError('');
    if (await persistTeam(next)) setNotice('Team updated');
  };

  const save = async () => {
    setError('');
    setNotice('');
    if (salonName.trim().length < 2 || address.trim().length < 4 || area.trim().length < 2) {
      setError('Add the salon name, address, and area');
      return;
    }
    const chairCount = Number(chairs);
    if (!Number.isInteger(chairCount) || chairCount < 1 || chairCount > 20) {
      setError('Chairs must be between 1 and 20');
      return;
    }
    if (week.every((day) => day.closed)) {
      setError('Open at least one day');
      return;
    }
    for (const day of week) {
      if (day.closed) continue;
      if (!/^\d{2}:\d{2}$/.test(day.open_time) || !/^\d{2}:\d{2}$/.test(day.close_time) || day.close_time <= day.open_time) {
        setError(`${DAY_LABEL[day.day]} needs a close time after the open time`);
        return;
      }
    }
    const ready = services.filter((service) => service.name.trim());
    if (ready.length === 0) {
      setError('Add at least one service');
      return;
    }
    for (const service of ready) {
      const price = Number(service.price);
      const duration = Number(service.duration);
      if (service.price.trim() === '' || !Number.isInteger(price) || price < 0) {
        setError('Each service needs a price in rupees');
        return;
      }
      if (duration < 15 || duration > 240) {
        setError('Duration must be between 15 and 240 minutes');
        return;
      }
    }
    if (!Number.isInteger(graceMin) || graceMin < 1 || graceMin > 120) {
      setError('Grace must be between 1 and 120 minutes');
      return;
    }
    if (!Number.isInteger(leaveAheadMin) || leaveAheadMin < 5 || leaveAheadMin > 120) {
      setError('Leave-now must be between 5 and 120 minutes');
      return;
    }
    const mappedServices = ready.map((service, index) => ({
      id: service.id || `${service.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'service'}-${index + 1}`,
      name: service.name.trim(),
      category: service.category,
      price_inr: Number(service.price),
      duration_min: Number(service.duration),
    }));
    const defaultId = mappedServices.some((service) => service.id === defaultServiceId)
      ? defaultServiceId
      : mappedServices[0]?.id;
    let team = people.map((person) => ({ ...person, name: person.name.trim() }));
    const pending = personDraft.trim().replace(/\s+/g, ' ');
    if (pending) {
      if (pending.length < 2) {
        setError('Enter the person\'s name');
        return;
      }
      if (team.some((person) => person.name.toLowerCase() === pending.toLowerCase())) {
        setError('That name is already on the team');
        return;
      }
      if (team.length >= 8) {
        setError('A salon can list up to 8 people');
        return;
      }
      team = [...team, { id: personId(), name: pending, leaves: [] }];
    }
    if (team.some((person) => person.name.length < 2)) {
      setError('Each person needs a name');
      return;
    }
    setBusy(true);
    const { headers } = await bearer('owner_token');
    const res = await api('/api/owner/salon', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: salonName.trim(),
        tagline: tagline.trim(),
        address: address.trim(),
        area: area.trim(),
        lat: coords.lat,
        lng: coords.lng,
        chairs: chairCount,
        open_time: week.find((day) => !day.closed)?.open_time || '10:00',
        close_time: week.find((day) => !day.closed)?.close_time || '20:00',
        hours: week,
        photo_url: photoUrl || null,
        services: mappedServices,
        grace_no_show_min: graceMin,
        leave_ahead_min: leaveAheadMin,
        default_service_id: defaultId || null,
      }),
    });
    if (!res.ok) {
      setBusy(false);
      setError(res.error);
      return;
    }
    const staffRes = await api('/api/owner/staff', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ staff: team }),
    });
    setBusy(false);
    if (!staffRes.ok) {
      setError(staffRes.error);
      return;
    }
    const wasNew = !hasSalon;
    setHasSalon(true);
    setNotice(wasNew ? 'Salon published' : 'Changes saved');
    // First publish returns to the desk; later edits stay here so the success banner is visible.
    if (wasNew) {
      setTimeout(() => {
        if (router.canGoBack()) router.back();
        else router.replace('/owner/desk');
      }, 650);
    }
  };

  const choosePhoto = async () => {
    setError('');
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Allow photo access to set the salon picture');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [16, 9],
      quality: 0.5,
      base64: true,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const mime = asset.mimeType || 'image/jpeg';
    const dataUrl = asset.base64
      ? `data:${mime};base64,${asset.base64}`
      : asset.uri;
    if (dataUrl.startsWith('data:') && dataUrl.length > 900000) {
      setError('That photo is too large. Try another.');
      return;
    }
    setPhotoUrl(dataUrl);
  };

  const closeSalon = async () => {
    setBusy(true);
    const { headers } = await bearer('owner_token');
    const res = await api('/api/owner/account', { method: 'DELETE', headers });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await clearSecret('owner_token');
    router.replace('/owner/login');
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <ScreenHeader title="Salon settings" onBack={goBack} fallback="/owner/desk" markSize={28} compact />
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  const namedServices = services.filter((service) => service.name.trim());
  const queueDefaultId = namedServices.some((service) => (service.id || '') === defaultServiceId)
    ? defaultServiceId
    : (namedServices[0]?.id || '');
  const reviewsHint = ownerReviewMeta.review_count
    ? `${ownerReviewMeta.rating != null ? Number(ownerReviewMeta.rating).toFixed(1) : '—'} · ${ownerReviewMeta.review_count}`
    : 'No reviews yet';
  const tabHint = tab === 'salon'
    ? 'Name, place, chairs, and photo'
    : tab === 'hours'
      ? hoursHint
      : tab === 'prices'
        ? (serviceCount ? `${serviceCount} ${serviceCount === 1 ? 'price' : 'prices'}` : 'Add at least one service')
        : tab === 'queue'
          ? `Grace ${graceMin} min · Leave ${leaveAheadMin} min`
          : tab === 'reviews'
            ? reviewsHint
            : (people.length ? `${people.length} ${people.length === 1 ? 'stylist' : 'stylists'}${leaveCount ? ` · ${leaveCount} leave` : ''}` : 'Optional · working alone is fine');

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={styles.editor} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.chrome}>
          <ScreenHeader
            padded={false}
            kicker="SETTINGS"
            title="Salon settings"
            subtitle={tabHint}
            onBack={goBack}
            fallback="/owner/desk"
            markSize={28}
            compact
          />
          <View style={styles.tabBar}>
            {SETTINGS_TABS.map((item) => {
              const on = tab === item.id;
              const badge = item.id === 'hours'
                ? (openDays.length ? String(openDays.length) : '')
                : item.id === 'prices'
                  ? pricesHint === 'Add' ? '' : pricesHint
                  : item.id === 'team'
                    ? (people.length ? teamHint : '')
                    : item.id === 'queue'
                      ? String(graceMin)
                      : item.id === 'reviews'
                        ? (ownerReviewMeta.review_count ? String(ownerReviewMeta.review_count) : '')
                        : '';
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.tab, on && styles.tabOn]}
                  onPress={() => openTab(item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={item.label}
                >
                  <Text style={[styles.tabText, on && styles.tabTextOn]}>{item.label}</Text>
                  {badge ? <Text style={[styles.tabBadge, on && styles.tabBadgeOn]}>{badge}</Text> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          {hasSalon && reviewStatus === 'rejected' ? (
            <View style={styles.reviewNote}>
              <Text style={styles.reviewNoteTitle}>Changes requested before listing</Text>
              <Text style={styles.hint}>{reviewNote || 'Update the details, then save to send the listing back for approval.'}</Text>
            </View>
          ) : null}

          {tab === 'salon' ? (
            <View style={styles.panel}>
              <Text style={styles.field}>Salon name</Text>
              <TextInput style={styles.input} placeholder="Salon name" placeholderTextColor="#8A837A" value={salonName} onChangeText={setSalonName} />
              <Text style={styles.field}>Short line (optional)</Text>
              <TextInput style={styles.input} placeholder="For example: Cuts & color" placeholderTextColor="#8A837A" value={tagline} onChangeText={setTagline} />
              <Text style={styles.field}>Address</Text>
              <TextInput style={styles.input} placeholder="Full address" placeholderTextColor="#8A837A" value={address} onChangeText={setAddress} />
              <Text style={styles.field}>Area</Text>
              <TextInput style={styles.input} placeholder="Area" placeholderTextColor="#8A837A" value={area} onChangeText={setArea} />
              <Text style={styles.hint}>Stand in the salon and pin the map so customers see the right distance.</Text>
              <TouchableOpacity style={styles.pin} onPress={useMyLocation} accessibilityRole="button">
                <Ionicons name="locate-outline" size={18} color="#1E2C26" />
                <Text style={styles.pinText}>Use my current location</Text>
              </TouchableOpacity>
              <Text style={styles.field}>Chairs (how many at once)</Text>
              <Text style={styles.hint}>Most salons use 1–5. Use + if you need more (up to 20).</Text>
              <View style={styles.chairChips}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const on = chairCount === n;
                  return (
                    <TouchableOpacity
                      key={n}
                      style={[styles.chairChip, on && styles.chairChipOn]}
                      onPress={() => setChairs(String(n))}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${n} chairs`}
                    >
                      <Text style={[styles.chairChipText, on && styles.chairChipTextOn]}>{n}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.stepper}>
                <TouchableOpacity style={styles.step} onPress={() => setChairs(String(Math.max(1, chairCount - 1)))} accessibilityRole="button" accessibilityLabel="Fewer chairs">
                  <Text style={styles.stepMark}>−</Text>
                </TouchableOpacity>
                <Text style={styles.stepValue}>{chairCount}</Text>
                <TouchableOpacity style={styles.step} onPress={() => setChairs(String(Math.min(20, chairCount + 1)))} accessibilityRole="button" accessibilityLabel="More chairs">
                  <Text style={styles.stepMark}>+</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.field}>Photo (optional)</Text>
              {photoUrl ? <Image source={{ uri: photoUrl }} style={styles.photo} /> : null}
              <TouchableOpacity style={styles.secondary} onPress={choosePhoto}>
                <Text style={styles.secondaryText}>{photoUrl ? 'Change photo' : 'Choose a photo'}</Text>
              </TouchableOpacity>
              <View style={styles.closeBox}>
                {confirmClose ? (
                  <View>
                    <Text style={styles.closeCopy}>This hides the salon and cancels upcoming visits.</Text>
                    <View style={styles.closeActions}>
                      <TouchableOpacity style={styles.closeKeep} onPress={() => setConfirmClose(false)}>
                        <Text style={styles.closeKeepText}>Keep it</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.closeConfirm, busy && styles.disabled]} disabled={busy} onPress={closeSalon}>
                        <Text style={styles.btnText}>{busy ? 'Closing…' : 'Yes, close'}</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity onPress={() => setConfirmClose(true)}><Text style={styles.danger}>Close salon account</Text></TouchableOpacity>
                )}
              </View>
            </View>
          ) : null}

          {tab === 'hours' ? (
            <View style={styles.panel}>
              <Text style={styles.hint}>Mark weekly holidays. Customers cannot book those days.</Text>
              <TouchableOpacity
                style={[styles.sameHoursToggle, sameHours && styles.sameHoursToggleOn]}
                onPress={toggleSameHours}
                accessibilityRole="button"
                accessibilityState={{ selected: sameHours }}
              >
                <Ionicons name={sameHours ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={sameHours ? '#1E2C26' : '#777168'} />
                <Text style={styles.sameHoursText}>Same hours every open day</Text>
              </TouchableOpacity>
              {sameHours && firstOpenDay ? (
                <View style={styles.dayRow}>
                  <Text style={styles.dayName}>Open</Text>
                  <OwnerDateTimeField
                    mode="time"
                    value={firstOpenDay.open_time}
                    onChange={(value) => updateDayTime(firstOpenDay.day, 'open_time', value)}
                    placeholder="Opening time"
                    style={styles.timeInput}
                  />
                  <Text style={styles.dash}>–</Text>
                  <OwnerDateTimeField
                    mode="time"
                    value={firstOpenDay.close_time}
                    onChange={(value) => updateDayTime(firstOpenDay.day, 'close_time', value)}
                    placeholder="Closing time"
                    style={styles.timeInput}
                  />
                </View>
              ) : null}
              {week.map((day) => (
                <View key={day.day} style={styles.dayRow}>
                  <Text style={styles.dayName}>{DAY_LABEL[day.day]}</Text>
                  <TouchableOpacity
                    style={[styles.dayToggle, !day.closed && styles.dayToggleOn]}
                    onPress={() => toggleDayClosed(day.day)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.dayToggleText, !day.closed && styles.dayToggleTextOn]}>{day.closed ? 'Holiday' : 'Open'}</Text>
                  </TouchableOpacity>
                  {day.closed || sameHours ? null : (
                    <>
                      <OwnerDateTimeField
                        mode="time"
                        value={day.open_time}
                        onChange={(value) => updateDayTime(day.day, 'open_time', value)}
                        placeholder={`${DAY_LABEL[day.day]} opening time`}
                        style={styles.timeInput}
                      />
                      <Text style={styles.dash}>–</Text>
                      <OwnerDateTimeField
                        mode="time"
                        value={day.close_time}
                        onChange={(value) => updateDayTime(day.day, 'close_time', value)}
                        placeholder={`${DAY_LABEL[day.day]} closing time`}
                        style={styles.timeInput}
                      />
                    </>
                  )}
                </View>
              ))}
            </View>
          ) : null}

          {tab === 'prices' ? (
            <View style={styles.panel}>
              {services.map((service, index) => {
                const durations = DURATIONS.includes(service.duration) ? DURATIONS : [service.duration, ...DURATIONS];
                const categories = CATEGORIES.includes(service.category) ? CATEGORIES : [service.category, ...CATEGORIES];
                return (
                  <View key={`${service.id || 'new'}-${index}`} style={styles.card}>
                    <View style={styles.serviceHead}>
                      <TextInput style={[styles.input, styles.serviceName]} placeholder="Service name" placeholderTextColor="#8A837A" value={service.name} onChangeText={(value) => updateService(index, { name: value })} />
                      {services.length > 1 ? (
                        <TouchableOpacity style={styles.trash} onPress={() => setServices(services.filter((_, item) => item !== index))} accessibilityRole="button" accessibilityLabel={`Remove ${service.name || 'service'}`}>
                          <Ionicons name="trash-outline" size={18} color="#9C4034" />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    <TextInput style={styles.input} placeholder="Price in ₹" placeholderTextColor="#8A837A" value={service.price} onChangeText={(value) => updateService(index, { price: value.replace(/[^0-9]/g, '') })} keyboardType="number-pad" />
                    <View style={styles.row}>
                      {categories.map((category) => (
                        <TouchableOpacity key={category} style={[styles.chip, service.category === category && styles.chipOn]} onPress={() => updateService(index, { category })}>
                          <Text style={[styles.chipText, service.category === category && styles.chipTextOn]}>{category}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={styles.row}>
                      {durations.map((duration) => (
                        <TouchableOpacity key={duration} style={[styles.chip, service.duration === duration && styles.chipOn]} onPress={() => updateService(index, { duration })}>
                          <Text style={[styles.chipText, service.duration === duration && styles.chipTextOn]}>{duration} min</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                );
              })}
              <TouchableOpacity onPress={() => setServices([...services, emptyService()])}><Text style={styles.link}>Add another service</Text></TouchableOpacity>
            </View>
          ) : null}

          {tab === 'team' ? (
            <View style={styles.panel}>
              {people.length === 0 && !addingPerson ? (
                <View style={styles.soloBox}>
                  <Text style={styles.soloTitle}>Working alone?</Text>
                  <Text style={styles.hint}>Skip Team. Add stylists only if more than one person serves customers.</Text>
                </View>
              ) : (
                <Text style={styles.hint}>Add stylists and leave days. Booked visits stay; Today flags them.</Text>
              )}
              {people.map((person) => (
                <View key={person.id} style={styles.personCard}>
                  <View style={styles.personRow}>
                    <Text style={styles.personName}>{person.name}</Text>
                    <TouchableOpacity
                      style={styles.trash}
                      onPress={() => removePerson(person.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${person.name}`}
                    >
                      <Ionicons name="trash-outline" size={18} color="#9C4034" />
                    </TouchableOpacity>
                  </View>
                  {person.leaves.map((leave) => (
                    <View key={leave.id} style={styles.leaveItem}>
                      <View style={styles.leaveIcon}>
                        <Ionicons name="calendar-outline" size={16} color="#1E2C26" />
                      </View>
                      <Text style={styles.leaveItemText}>{leaveDateLabel(leave.start_date)} – {leaveDateLabel(leave.end_date)}</Text>
                      <TouchableOpacity
                        style={styles.removeLeave}
                        disabled={leaveBusy}
                        onPress={() => removeLeave(person.id, leave.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove leave for ${person.name}`}
                      >
                        <Ionicons name="close-circle-outline" size={20} color="#9C4034" />
                      </TouchableOpacity>
                    </View>
                  ))}
                  {leaveFor === person.id ? (
                    <View style={styles.leaveForm}>
                      <Text style={styles.leaveFormTitle}>Days off</Text>
                      <Text style={styles.leaveHint}>Pick first and last day. Booked visits stay; Today will flag them.</Text>
                      <View style={styles.leaveDates}>
                        <View style={styles.leaveDateField}>
                          <Text style={styles.leaveLabel}>From</Text>
                          <OwnerDateTimeField
                            mode="date"
                            value={leaveStart}
                            onChange={setLeaveStart}
                            placeholder="Choose start date"
                            minimumDate={istDateString(new Date())}
                            style={[styles.input, styles.leaveInput]}
                          />
                        </View>
                        <View style={styles.leaveDateField}>
                          <Text style={styles.leaveLabel}>Through</Text>
                          <OwnerDateTimeField
                            mode="date"
                            value={leaveEnd}
                            onChange={setLeaveEnd}
                            placeholder="Choose end date"
                            minimumDate={leaveStart || istDateString(new Date())}
                            style={[styles.input, styles.leaveInput]}
                          />
                        </View>
                      </View>
                      <View style={styles.leaveActions}>
                        <TouchableOpacity
                          style={styles.leaveCancel}
                          onPress={() => { setLeaveFor(null); setLeaveStart(''); setLeaveEnd(''); setError(''); }}
                          accessibilityRole="button"
                        >
                          <Text style={styles.leaveCancelText}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.leaveSave, leaveBusy && styles.disabled]}
                          disabled={leaveBusy}
                          onPress={() => addLeave(person)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.leaveSaveText}>{leaveBusy ? 'Saving…' : 'Save leave'}</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.leaveAction}
                      onPress={() => { setLeaveFor(person.id); setLeaveStart(''); setLeaveEnd(''); setError(''); }}
                      accessibilityRole="button"
                      accessibilityLabel={`Schedule leave for ${person.name}`}
                    >
                      <Ionicons name="calendar-outline" size={16} color="#1E2C26" />
                      <Text style={styles.leaveActionText}>Schedule leave</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
              {addingPerson ? (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Name, for example Riya"
                    placeholderTextColor="#8A837A"
                    value={personDraft}
                    onChangeText={setPersonDraft}
                    autoCorrect={false}
                    autoCapitalize="words"
                  />
                  <View style={styles.formActions}>
                    <TouchableOpacity
                      style={styles.leaveCancel}
                      onPress={() => { setAddingPerson(false); setPersonDraft(''); setError(''); }}
                    >
                      <Text style={styles.leaveCancelText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.leaveSave} onPress={addPerson} accessibilityRole="button">
                      <Text style={styles.leaveSaveText}>Add</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <TouchableOpacity style={styles.addTeam} onPress={() => { setAddingPerson(true); setError(''); }} accessibilityRole="button">
                  <Ionicons name="person-add-outline" size={18} color="#1E2C26" />
                  <Text style={styles.addTeamText}>{people.length ? 'Add another stylist' : 'Add a stylist'}</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : null}

          {tab === 'queue' ? (
            <View style={styles.panel}>
              <Text style={styles.soloTitle}>Live queue timing</Text>
              <Text style={styles.hint}>
                Controls how long guests can wait after their turn, when the app says “leave now,” and which service walk-ins start with.
              </Text>

              <Text style={styles.field}>Grace after turn is ready</Text>
              <Text style={styles.hint}>
                If the next guest has not started within this time, Today marks them Didn’t come.
              </Text>
              <View style={styles.chairChips}>
                {GRACE_OPTIONS.map((mins) => {
                  const on = graceMin === mins;
                  return (
                    <TouchableOpacity
                      key={`grace-${mins}`}
                      style={[styles.chairChip, on && styles.chairChipOn]}
                      onPress={() => setGraceMin(mins)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Grace ${mins} minutes`}
                    >
                      <Text style={[styles.chairChipText, on && styles.chairChipTextOn]}>{mins} min</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.field}>Leave-now lead time</Text>
              <Text style={styles.hint}>
                When the next guest’s wait is within this many minutes, tracking shows Head out soon.
              </Text>
              <View style={styles.chairChips}>
                {LEAVE_AHEAD_OPTIONS.map((mins) => {
                  const on = leaveAheadMin === mins;
                  return (
                    <TouchableOpacity
                      key={`leave-${mins}`}
                      style={[styles.chairChip, on && styles.chairChipOn]}
                      onPress={() => setLeaveAheadMin(mins)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Leave now ${mins} minutes ahead`}
                    >
                      <Text style={[styles.chairChipText, on && styles.chairChipTextOn]}>{mins} min</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.field}>Default walk-in service</Text>
              <Text style={styles.hint}>
                Prefills Walk-in on Today. You can still pick another service each time.
              </Text>
              {namedServices.length ? (
                <View style={styles.servicePickList}>
                  {namedServices.map((service, index) => {
                    const id = service.id || `draft-${index}`;
                    const selected = Boolean(service.id) && service.id === queueDefaultId;
                    return (
                      <TouchableOpacity
                        key={id}
                        style={[styles.servicePick, selected && styles.servicePickOn]}
                        onPress={() => {
                          if (service.id) {
                            setDefaultServiceId(service.id);
                            setError('');
                            return;
                          }
                          setError('Save prices once so this service gets an id, then choose it here');
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`Default service ${service.name.trim()}`}
                      >
                        <Ionicons
                          name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                          size={18}
                          color={selected ? '#1E2C26' : '#777168'}
                        />
                        <View style={styles.servicePickCopy}>
                          <Text style={styles.servicePickName}>{service.name.trim()}</Text>
                          <Text style={styles.servicePickMeta}>
                            {service.category} · ₹{service.price || '—'} · {service.duration || '—'} min
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : (
                <Text style={styles.hint}>Add a service under Prices first.</Text>
              )}
            </View>
          ) : null}

          {tab === 'reviews' ? (
            <View style={styles.panel}>
              <View style={styles.ownerReviewsHeader}>
                <View style={styles.ownerReviewsTitleCol}>
                  <Text style={styles.soloTitle}>Customer reviews</Text>
                  <Text style={[styles.hint, styles.ownerReviewsLead]}>
                    {ownerReviewMeta.review_count
                      ? 'What guests wrote after finished visits. Customers see the same notes on your public page.'
                      : 'Reviews appear here after a guest finishes a visit and leaves stars.'}
                  </Text>
                </View>
                {ownerReviewMeta.review_count > 0 ? (
                  <View style={styles.ownerScoreBadge}>
                    <Ionicons name="star" size={16} color="#C17A3A" />
                    <Text style={styles.ownerScoreValue}>
                      {ownerReviewMeta.rating != null ? Number(ownerReviewMeta.rating).toFixed(1) : '—'}
                    </Text>
                  </View>
                ) : null}
              </View>

              {reviewsLoading ? (
                <ActivityIndicator color="#1E2C26" style={{ marginVertical: 16 }} />
              ) : null}

              {!reviewsLoading && ownerReviews.length === 0 ? (
                <View style={styles.ownerReviewsEmpty}>
                  <Ionicons name="chatbubble-ellipses-outline" size={22} color="#9A5724" />
                  <Text style={[styles.hint, styles.ownerReviewsEmptyCopy]}>
                    No reviews yet. Keep finishing visits — guests rate from Bookings after Done.
                  </Text>
                </View>
              ) : null}

              {ownerReviews.map((review) => {
                const author = String(review.author_name || 'Guest').trim() || 'Guest';
                const initial = author.charAt(0).toUpperCase();
                const rating = Number(review.rating || 0);
                const meta = [review.service_name, review.created_at ? formatOwnerReviewWhen(review.created_at) : '']
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <View key={review.id} style={styles.ownerReviewItem}>
                    <View style={styles.ownerReviewIdentity}>
                      <View style={styles.ownerReviewAvatar}>
                        <Text style={styles.ownerReviewAvatarText}>{initial}</Text>
                      </View>
                      <View style={styles.ownerReviewIdentityText}>
                        <Text style={styles.ownerReviewAuthor} numberOfLines={1}>{author}</Text>
                        {meta ? <Text style={styles.ownerReviewMeta} numberOfLines={1}>{meta}</Text> : null}
                      </View>
                      <View style={styles.ownerReviewStars} accessibilityLabel={`${rating} of 5`}>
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
                    {review.comment ? (
                      <Text style={styles.ownerReviewComment} selectable>
                        {review.comment}
                      </Text>
                    ) : (
                      <Text style={styles.ownerReviewNoComment}>Rated with stars only</Text>
                    )}
                  </View>
                );
              })}
            </View>
          ) : null}
        </ScrollView>

        {tab === 'reviews' ? (
          <View style={styles.saveFooter}>
            <Banner message={error} />
          </View>
        ) : (
          <View style={styles.saveFooter}>
            <Banner message={error} />
            <Banner message={notice} tone="success" />
            <TouchableOpacity style={[styles.btn, styles.stickyBtn, busy && styles.disabled]} disabled={busy} onPress={save} accessibilityRole="button">
              <Text style={styles.btnText}>{busy ? 'Saving…' : hasSalon ? 'Save changes' : 'Publish salon'}</Text>
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  editor: { flex: 1 },
  chrome: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E8E0D3', backgroundColor: '#F7F1E8', gap: 8 },
  scrollBody: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 28 },
  panel: {
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 16,
    padding: 12,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  saveFooter: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, backgroundColor: '#F7F1E8', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E8E0D3' },
  tabBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    backgroundColor: 'rgba(30, 44, 38, 0.06)',
    borderRadius: 12,
    padding: 2,
    width: '100%',
    maxWidth: '100%',
  },
  tab: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 0,
    minHeight: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  tabOn: { backgroundColor: '#FFFEFB' },
  tabText: { color: '#8A837A', fontFamily: font.medium, fontSize: 12, textAlign: 'center' },
  tabTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  tabBadge: { marginTop: 1, color: '#8A837A', fontFamily: font.medium, fontSize: 10, textAlign: 'center' },
  tabBadgeOn: { color: '#5E5952' },
  ownerReviewsHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 4, width: '100%' },
  ownerReviewsTitleCol: { flex: 1, minWidth: 0 },
  ownerReviewsLead: { marginBottom: 0, flexShrink: 1 },
  ownerReviewsEmptyCopy: { flex: 1, minWidth: 0, marginBottom: 0 },
  ownerScoreBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F4E0C8',
    borderRadius: 16,
    paddingHorizontal: 12,
    minHeight: 40,
    flexShrink: 0,
  },
  ownerScoreValue: { fontFamily: font.extrabold, color: '#1E2C26', fontSize: 16 },
  ownerReviewsEmpty: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F7F4EE',
    borderRadius: 14,
    padding: 12,
    marginTop: 4,
    width: '100%',
  },
  ownerReviewItem: {
    marginTop: 10,
    backgroundColor: '#F7F4EE',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  ownerReviewIdentity: { flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' },
  ownerReviewAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#D5E6D8',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ownerReviewAvatarText: { fontFamily: font.bold, color: '#1E2C26', fontSize: 14 },
  ownerReviewIdentityText: { flex: 1, minWidth: 0, gap: 1 },
  ownerReviewAuthor: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  ownerReviewMeta: { color: '#9A9288', fontFamily: font.medium, fontSize: 12 },
  ownerReviewStars: { flexDirection: 'row', gap: 1, flexShrink: 0 },
  ownerReviewComment: {
    color: '#1E2C26',
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    width: '100%',
    flexShrink: 1,
  },
  ownerReviewNoComment: { color: '#9A9288', fontFamily: font.medium, fontSize: 12, fontStyle: 'italic' },
  servicePickList: { gap: 8 },
  servicePick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    backgroundColor: '#F7F4EE',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  servicePickOn: { backgroundColor: '#D5E6D8', borderColor: '#B8CFBA' },
  servicePickCopy: { flex: 1, minWidth: 0 },
  servicePickName: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  servicePickMeta: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, marginTop: 2 },
  field: { fontFamily: font.bold, color: '#1E2C26', marginBottom: 6, marginTop: 6, fontSize: 14 },
  hint: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19, marginBottom: 10, fontSize: 13 },
  soloBox: { backgroundColor: '#F7F4EE', borderRadius: 12, padding: 12, marginBottom: 10 },
  soloTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15, marginBottom: 4 },
  reviewNote: { backgroundColor: '#F4E0C8', borderWidth: 1, borderColor: '#D4B896', borderRadius: 16, padding: 12, marginBottom: 12 },
  reviewNoteTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15, marginBottom: 5 },
  pin: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: '#D0C6B6', backgroundColor: '#F7F4EE', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 12 },
  pinText: { color: '#1E2C26', fontFamily: font.semibold },
  chairChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chairChip: {
    minWidth: 44,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chairChipOn: { backgroundColor: 'rgba(30, 44, 38, 0.1)', borderColor: '#D0C6B6' },
  chairChipText: { color: '#8A837A', fontFamily: font.semibold, fontSize: 15 },
  chairChipTextOn: { color: '#1E2C26', fontFamily: font.bold },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 8 },
  step: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(30, 44, 38, 0.08)', alignItems: 'center', justifyContent: 'center' },
  stepMark: { fontSize: 22, color: '#1E2C26', fontFamily: font.medium },
  stepValue: { minWidth: 24, textAlign: 'center', fontSize: 20, fontFamily: font.bold, color: '#1E2C26' },
  sameHoursToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, alignSelf: 'flex-start', paddingHorizontal: 10, borderRadius: 12, backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', marginBottom: 8 },
  sameHoursToggleOn: { backgroundColor: '#D5E6D8', borderColor: '#B8CFBA' },
  sameHoursText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  serviceHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  serviceName: { flex: 1, marginBottom: 10 },
  trash: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  personCard: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, padding: 12, marginBottom: 10 },
  personRow: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingLeft: 4 },
  personName: { flex: 1, fontFamily: font.semibold, color: '#1E2C26', fontSize: 16 },
  leaveItem: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, backgroundColor: '#FFFEFB', borderRadius: 12, paddingHorizontal: 10, marginTop: 8 },
  leaveIcon: { width: 28, height: 28, borderRadius: 10, backgroundColor: '#D5E6D8', alignItems: 'center', justifyContent: 'center' },
  leaveItemText: { flex: 1, color: '#1E2C26', fontFamily: font.medium, fontSize: 13 },
  removeLeave: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  leaveAction: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 40, paddingHorizontal: 6, marginTop: 4 },
  leaveActionText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  leaveForm: { backgroundColor: '#FFFEFB', borderRadius: 14, padding: 12, marginTop: 8 },
  leaveFormTitle: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  leaveHint: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, lineHeight: 17, marginTop: 4, marginBottom: 8 },
  leaveDates: { flexDirection: 'row', gap: 8 },
  leaveDateField: { flex: 1, minWidth: 0 },
  leaveLabel: { color: '#1E2C26', fontFamily: font.medium, fontSize: 12, marginBottom: 4 },
  leaveInput: { minHeight: 44, fontSize: 14, paddingHorizontal: 10 },
  leaveActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  formActions: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  leaveCancel: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', alignItems: 'center', justifyContent: 'center' },
  leaveCancelText: { color: '#1E2C26', fontFamily: font.semibold },
  leaveSave: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: '#1E2C26', alignItems: 'center', justifyContent: 'center' },
  leaveSaveText: { color: '#F7F1E8', fontFamily: font.semibold },
  addTeam: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, backgroundColor: '#F7F4EE', marginBottom: 8 },
  addTeamText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  photo: { width: '100%', height: 180, borderRadius: 16, marginBottom: 10, backgroundColor: '#D5E6D8' },
  input: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, paddingHorizontal: 14, minHeight: 48, marginBottom: 10, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, padding: 12, marginBottom: 10 },
  chip: { backgroundColor: 'rgba(30, 44, 38, 0.06)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7, marginBottom: 8 },
  chipOn: { backgroundColor: 'rgba(30, 44, 38, 0.12)' },
  chipText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  chipTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  btn: { backgroundColor: '#1E2C26', borderRadius: 14, minHeight: 48, paddingHorizontal: 22, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  stickyBtn: { marginTop: 0 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: 'rgba(30, 44, 38, 0.08)', borderRadius: 14, padding: 12, alignItems: 'center', marginBottom: 8 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginVertical: 8 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  dayName: { width: 36, fontFamily: font.semibold, color: '#1E2C26' },
  dayToggle: { minWidth: 76, minHeight: 34, borderRadius: 12, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(30, 44, 38, 0.06)', borderWidth: 1, borderColor: 'transparent' },
  dayToggleOn: { backgroundColor: '#FFFEFB', borderColor: '#D0C6B6' },
  dayToggleText: { color: '#8A837A', fontFamily: font.medium },
  dayToggleTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  timeInput: { width: 72, backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8, textAlign: 'center', fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  dash: { color: '#5E5952', fontFamily: font.medium },
  disabled: { opacity: 0.5 },
  closeBox: { marginTop: 20, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#D0C6B6' },
  closeCopy: { color: '#5E5952', fontFamily: font.regular, lineHeight: 20, marginBottom: 10 },
  closeActions: { flexDirection: 'row', gap: 10 },
  closeKeep: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: '#F7F4EE', borderWidth: 1, borderColor: '#D0C6B6', alignItems: 'center', justifyContent: 'center' },
  closeKeepText: { color: '#1E2C26', fontFamily: font.semibold },
  closeConfirm: { flex: 1.2, minHeight: 44, borderRadius: 12, backgroundColor: '#9C4034', alignItems: 'center', justifyContent: 'center' },
  danger: { color: '#9C4034', fontFamily: font.semibold, marginVertical: 8 },
});
