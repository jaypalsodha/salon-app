import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import * as Location from 'expo-location';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { DAY_LABEL, DayHours, weekFrom } from '../../lib/hours';

const CATEGORIES = ['Haircut', 'Beard', 'Color', 'Styling', 'Spa'];
const DURATIONS = ['20', '30', '60', '90'];

type ServiceDraft = { id: string; name: string; category: string; price: string; duration: string };
type PersonDraft = { id: string; name: string };

function personId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const emptyService = (): ServiceDraft => ({ id: '', name: '', category: 'Haircut', price: '', duration: '30' });

export default function SalonEditor() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [salonName, setSalonName] = useState('');
  const [tagline, setTagline] = useState('');
  const [address, setAddress] = useState('');
  const [area, setArea] = useState('');
  const [chairs, setChairs] = useState('3');
  const [week, setWeek] = useState<DayHours[]>(weekFrom());
  const [coords, setCoords] = useState({ lat: 12.9716, lng: 77.5946 });
  const [photoUrl, setPhotoUrl] = useState('');
  const [services, setServices] = useState<ServiceDraft[]>([emptyService()]);
  const [people, setPeople] = useState<PersonDraft[]>([]);
  const [personDraft, setPersonDraft] = useState('');
  const [addingPerson, setAddingPerson] = useState(false);
  const [hasSalon, setHasSalon] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Salon settings', headerTitle: 'Salon settings' });
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/owner/dashboard');
  };
  const chairCount = Math.max(1, Number(chairs) || 1);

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
      setSalonName(salon.name || '');
      setTagline(salon.tagline || '');
      setAddress(salon.address || '');
      setArea(salon.area || '');
      setChairs(String(salon.chairs || 1));
      setWeek(weekFrom(salon.open_time || '10:00', salon.close_time || '20:00', salon.hours));
      setCoords({ lat: Number(salon.lat) || 12.9716, lng: Number(salon.lng) || 77.5946 });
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
          .map((person: any) => ({ id: String(person.id), name: String(person.name) }))
        : [];
      setPeople(team);
    }
    setLoading(false);
  }, [router]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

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

  const persistTeam = async (team: PersonDraft[]) => {
    const { headers } = await bearer('owner_token');
    const staffRes = await api('/api/owner/staff', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ staff: team.map((person) => ({ id: person.id, name: person.name })) }),
    });
    if (!staffRes.ok) setError(staffRes.error);
    return staffRes.ok;
  };

  const addPerson = async () => {
    const name = personDraft.trim().replace(/\s+/g, ' ');
    if (name.length < 2) {
      setError('Enter the person\'s name');
      return;
    }
    if (people.some((person) => person.name.toLowerCase() === name.toLowerCase())) {
      setError('That name is already on the team');
      return;
    }
    if (people.length >= 8) {
      setError('A salon can list up to 8 people');
      return;
    }
    const next = [...people, { id: personId(), name }];
    setError('');
    setPeople(next);
    setPersonDraft('');
    setAddingPerson(false);
    await persistTeam(next);
  };

  const removePerson = async (id: string) => {
    const next = people.filter((person) => person.id !== id);
    setPeople(next);
    setError('');
    await persistTeam(next);
  };

  const save = async () => {
    setError('');
    if (salonName.trim().length < 2 || tagline.trim().length < 2 || address.trim().length < 4 || area.trim().length < 2) {
      setError('Add the salon name, tagline, address, and area');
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
    let team = people.map((person) => ({ id: person.id, name: person.name.trim() }));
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
      team = [...team, { id: personId(), name: pending }];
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
        services: ready.map((service, index) => ({
          id: service.id || `${service.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'service'}-${index + 1}`,
          name: service.name.trim(),
          category: service.category,
          price_inr: Number(service.price),
          duration_min: Number(service.duration),
        })),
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
    if (router.canGoBack()) router.back();
    else router.replace('/owner/dashboard');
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
      <SafeAreaView style={styles.container}>
        <View style={styles.pad}>
          <TouchableOpacity style={styles.round} onPress={goBack} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color="#1E2C26" />
          </TouchableOpacity>
        </View>
        <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <TouchableOpacity style={styles.round} onPress={goBack} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={22} color="#1E2C26" />
        </TouchableOpacity>
        <Text style={styles.title}>Salon settings</Text>
        <Text style={styles.lede}>Chairs, hours, prices, and the people who serve customers update instantly.</Text>
        <Banner message={error} />
        {photoUrl ? <Image source={{ uri: photoUrl }} style={styles.photo} /> : null}
        <TouchableOpacity style={styles.secondary} onPress={choosePhoto}>
          <Text style={styles.secondaryText}>{photoUrl ? 'Change photo' : 'Choose a photo'}</Text>
        </TouchableOpacity>
        <Text style={styles.field}>Salon name</Text>
        <TextInput style={styles.input} placeholder="Salon name" placeholderTextColor="#8A837A" value={salonName} onChangeText={setSalonName} />
        <Text style={styles.field}>Short tagline (optional)</Text>
        <TextInput style={styles.input} placeholder="Tagline" placeholderTextColor="#8A837A" value={tagline} onChangeText={setTagline} />
        <Text style={styles.field}>Full address</Text>
        <TextInput style={styles.input} placeholder="Address" placeholderTextColor="#8A837A" value={address} onChangeText={setAddress} />
        <Text style={styles.field}>Area</Text>
        <TextInput style={styles.input} placeholder="Area" placeholderTextColor="#8A837A" value={area} onChangeText={setArea} />
        <Text style={styles.field}>Location on map</Text>
        <Text style={styles.hint}>Stand inside your salon and tap below so customers see the right distance.</Text>
        <TouchableOpacity style={styles.pin} onPress={useMyLocation} accessibilityRole="button">
          <Ionicons name="checkmark-circle" size={18} color="#1E2C26" />
          <Text style={styles.pinText}>Location pinned — tap to update</Text>
        </TouchableOpacity>
        <Text style={styles.field}>Chairs (customers you can serve at once)</Text>
        <View style={styles.stepper}>
          <TouchableOpacity style={styles.step} onPress={() => setChairs(String(Math.max(1, chairCount - 1)))} accessibilityRole="button" accessibilityLabel="Fewer chairs">
            <Text style={styles.stepMark}>−</Text>
          </TouchableOpacity>
          <Text style={styles.stepValue}>{chairCount}</Text>
          <TouchableOpacity style={styles.step} onPress={() => setChairs(String(Math.min(12, chairCount + 1)))} accessibilityRole="button" accessibilityLabel="More chairs">
            <Text style={styles.stepMark}>+</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.section}>Hours</Text>
        {week.map((day) => (
          <View key={day.day} style={styles.dayRow}>
            <Text style={styles.dayName}>{DAY_LABEL[day.day]}</Text>
            <TouchableOpacity
              style={[styles.dayToggle, !day.closed && styles.dayToggleOn]}
              onPress={() => setWeek((current) => current.map((row) => row.day === day.day ? { ...row, closed: !row.closed } : row))}
              accessibilityLabel={`${DAY_LABEL[day.day]} hours`}
            >
              <Text style={[styles.dayToggleText, !day.closed && styles.dayToggleTextOn]}>{day.closed ? 'Closed' : 'Open'}</Text>
            </TouchableOpacity>
            {day.closed ? null : (
              <>
                <TextInput
                  style={styles.timeInput}
                  value={day.open_time}
                  onChangeText={(value) => setWeek((current) => current.map((row) => row.day === day.day ? { ...row, open_time: value } : row))}
                  placeholder="10:00"
                  placeholderTextColor="#8A837A"
                  maxLength={5}
                  autoCorrect={false}
                />
                <Text style={styles.dash}>–</Text>
                <TextInput
                  style={styles.timeInput}
                  value={day.close_time}
                  onChangeText={(value) => setWeek((current) => current.map((row) => row.day === day.day ? { ...row, close_time: value } : row))}
                  placeholder="20:00"
                  placeholderTextColor="#8A837A"
                  maxLength={5}
                  autoCorrect={false}
                />
              </>
            )}
          </View>
        ))}
        <TouchableOpacity onPress={() => setWeek((current) => current.map((row) => ({ ...current[0], day: row.day })))}>
          <Text style={styles.link}>Copy Monday to every day</Text>
        </TouchableOpacity>
        <Text style={styles.hoursNote}>A closed day takes no new bookings.</Text>

        <Text style={styles.section}>Team (optional)</Text>
        <Text style={styles.hint}>Add the people who serve customers so each can track the visits they handle.</Text>
        {people.map((person) => (
          <View key={person.id} style={styles.personRow}>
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
            <TouchableOpacity style={styles.addTeam} onPress={addPerson} accessibilityRole="button">
              <Ionicons name="person-add-outline" size={18} color="#1E2C26" />
              <Text style={styles.addTeamText}>Add</Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity style={styles.addTeam} onPress={() => { setAddingPerson(true); setError(''); }} accessibilityRole="button">
            <Ionicons name="person-add-outline" size={18} color="#1E2C26" />
            <Text style={styles.addTeamText}>Add team member</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.section}>Services & prices</Text>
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
        <TouchableOpacity style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={save}>
          <Text style={styles.btnText}>{busy ? 'Saving…' : hasSalon ? 'Save changes' : 'Publish salon'}</Text>
        </TouchableOpacity>

        <View style={styles.closeBox}>
          {confirmClose ? (
            <View>
              <Text style={styles.closeCopy}>This hides the salon and cancels upcoming visits.</Text>
              <TouchableOpacity style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={closeSalon}>
                <Text style={styles.btnText}>Yes, close the salon</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setConfirmClose(false)}><Text style={styles.link}>Keep it</Text></TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity onPress={() => setConfirmClose(true)}><Text style={styles.danger}>Close this salon</Text></TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  pad: { paddingHorizontal: 20, paddingTop: 8 },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26', marginTop: 16 },
  lede: { color: '#5E5952', fontFamily: font.regular, lineHeight: 20, marginTop: 6, marginBottom: 12 },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginBottom: 8, marginTop: 6 },
  hint: { color: '#5E5952', fontFamily: font.regular, lineHeight: 20, marginBottom: 10 },
  pin: { minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: '#E4D8C8', backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 14 },
  pinText: { color: '#1E2C26', fontFamily: font.semibold },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 8 },
  step: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EBE3D6', alignItems: 'center', justifyContent: 'center' },
  stepMark: { fontSize: 22, color: '#1E2C26', fontFamily: font.medium },
  stepValue: { minWidth: 24, textAlign: 'center', fontSize: 20, fontFamily: font.bold, color: '#1E2C26' },
  serviceHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  serviceName: { flex: 1, marginBottom: 10 },
  trash: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  personRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, paddingLeft: 16, minHeight: 52, marginBottom: 8 },
  personName: { flex: 1, fontFamily: font.semibold, color: '#1E2C26', fontSize: 16 },
  addTeam: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, borderWidth: 1.5, borderColor: '#E0D4C4', borderRadius: 16, backgroundColor: '#fff', marginBottom: 8 },
  addTeamText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  photo: { width: '100%', height: 160, borderRadius: 16, marginBottom: 10, backgroundColor: '#D5E6D8' },
  section: { fontSize: 18, fontFamily: font.semibold, color: '#1E2C26', marginTop: 8, marginBottom: 8 },
  input: { backgroundColor: '#EBE3D6', borderRadius: 16, paddingHorizontal: 16, minHeight: 52, marginBottom: 10, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flex: 1, minWidth: 120 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 12, marginBottom: 12 },
  chip: { backgroundColor: '#D5E6D8', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 8 },
  chipOn: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextOn: { color: '#F7F1E8' },
  btn: { backgroundColor: '#1E2C26', borderRadius: 24, paddingHorizontal: 22, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: '#D5E6D8', borderRadius: 24, padding: 12, alignItems: 'center', marginBottom: 8 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginVertical: 8 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  dayName: { width: 36, fontFamily: font.semibold, color: '#1E2C26' },
  dayToggle: { minWidth: 76, minHeight: 36, borderRadius: 18, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#D5E6D8' },
  dayToggleOn: { backgroundColor: '#1E2C26' },
  dayToggleText: { color: '#1E2C26', fontFamily: font.semibold },
  dayToggleTextOn: { color: '#F7F1E8' },
  timeInput: { width: 72, backgroundColor: '#fff', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8, textAlign: 'center', fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  dash: { color: '#5E5952', fontFamily: font.medium },
  hoursNote: { color: '#5E5952', fontFamily: font.regular, marginBottom: 8 },
  disabled: { opacity: 0.5 },
  closeBox: { marginTop: 28, paddingTop: 16, borderTopWidth: 1, borderTopColor: '#E4D8C8' },
  closeCopy: { color: '#5E5952', fontFamily: font.regular, lineHeight: 20 },
  danger: { color: '#9C4034', fontFamily: font.semibold, marginVertical: 8 },
});
