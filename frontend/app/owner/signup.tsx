import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import * as Location from 'expo-location';
import { api } from '../../lib/api';
import { saveSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

const CATEGORIES = ['Haircut', 'Beard', 'Color', 'Styling', 'Spa'];
const DURATIONS = ['30', '60', '90'];

type ServiceDraft = { name: string; category: string; price: string; duration: string };

const emptyService = (): ServiceDraft => ({ name: '', category: 'Haircut', price: '', duration: '30' });

export default function Signup() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [signupEnabled, setSignupEnabled] = useState(false);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [salonName, setSalonName] = useState('');
  const [tagline, setTagline] = useState('');
  const [address, setAddress] = useState('');
  const [area, setArea] = useState('');
  const [chairs, setChairs] = useState('5');
  const [openTime, setOpenTime] = useState('10:00');
  const [closeTime, setCloseTime] = useState('20:00');
  const [coords, setCoords] = useState({ lat: 23.185, lng: 72.618 });
  const [located, setLocated] = useState(false);
  const [services, setServices] = useState<ServiceDraft[]>([emptyService()]);
  useScreenHeader({ headerShown: false, title: 'List your salon', headerTitle: 'List your salon' });

  useEffect(() => {
    api<{ salon_signup_enabled: boolean; salon_invite_required: boolean }>('/api/config').then((res) => {
      setSignupEnabled(Boolean(res.ok && res.data?.salon_signup_enabled));
      setInviteRequired(Boolean(res.ok && res.data?.salon_invite_required));
    });
  }, []);

  const goBack = () => {
    setError('');
    if (step > 0) {
      setStep((value) => value - 1);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace('/owner/login');
  };

  const useMyLocation = async () => {
    setError('');
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      setError('Location is off. The pin stays in Gandhinagar.');
      return;
    }
    const position = await Location.getCurrentPositionAsync({});
    setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
    setLocated(true);
  };

  const next = () => {
    setError('');
    if (step === 0) {
      if (name.trim().length < 2) return setError('Enter your name');
      if (!email.includes('@')) return setError('Enter a valid email');
      if (password.length < 8) return setError('Password must be at least 8 characters');
      if (inviteRequired && inviteCode.trim().length < 16) return setError('Enter the invitation code from Spalon');
    }
    if (step === 1) {
      if (salonName.trim().length < 2 || tagline.trim().length < 2 || address.trim().length < 4 || area.trim().length < 2) {
        return setError('Add the salon name, tagline, address, and area');
      }
      const chairCount = Number(chairs);
      if (!Number.isInteger(chairCount) || chairCount < 1 || chairCount > 20) return setError('Chairs must be between 1 and 20');
      if (!/^\d{2}:\d{2}$/.test(openTime) || !/^\d{2}:\d{2}$/.test(closeTime) || closeTime <= openTime) {
        return setError('Hours must be HH:MM, and close after open');
      }
    }
    setStep((value) => Math.min(2, value + 1));
  };

  const updateService = (index: number, patch: Partial<ServiceDraft>) => {
    setServices((current) => current.map((service, item) => item === index ? { ...service, ...patch } : service));
  };

  const submit = async () => {
    setError('');
    if (!signupEnabled) return setError('Salon registration is currently invitation-only');
    const ready = services.filter((service) => service.name.trim());
    if (ready.length === 0) return setError('Add at least one service');
    for (const service of ready) {
      const price = Number(service.price);
      const duration = Number(service.duration);
      if (service.price.trim() === '' || !Number.isInteger(price) || price < 0) return setError('Each service needs a price in rupees');
      if (![30, 60, 90].includes(duration) && !(duration >= 15 && duration <= 240)) {
        return setError('Duration must be 30, 60, or 90 minutes');
      }
    }
    setBusy(true);
    try {
      let ownerToken = token;
      if (!ownerToken) {
        const signup = await api<{ token: string }>('/api/owner/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            password,
            ...(inviteRequired ? { invite_code: inviteCode.trim() } : {}),
          }),
        });
        if (!signup.ok || !signup.data?.token) {
          setError(signup.error);
          return;
        }
        ownerToken = signup.data.token;
        setToken(ownerToken);
        await saveSecret('owner_token', ownerToken);
      }
      const salon = await api('/api/owner/salon', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({
          name: salonName.trim(),
          tagline: tagline.trim(),
          address: address.trim(),
          area: area.trim(),
          lat: coords.lat,
          lng: coords.lng,
          chairs: Number(chairs),
          open_time: openTime,
          close_time: closeTime,
          services: ready.map((service, index) => ({
            id: `${service.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'service'}-${index + 1}`,
            name: service.name.trim(),
            category: service.category,
            price_inr: Number(service.price),
            duration_min: Number(service.duration),
          })),
        }),
      });
      if (!salon.ok) {
        setError(salon.error);
        return;
      }
      router.replace('/owner/desk');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScreenHeader compact kicker="SPALON · FOR SALONS" title="List your salon" onBack={goBack} fallback="/owner/login" markSize={28} />
      {!signupEnabled ? (
        <View style={{ padding: 16, paddingTop: 20 }}>
          <Banner message="Salon registration is currently invitation-only while we onboard pilot partners." />
          <TouchableOpacity onPress={() => router.replace('/owner/login')}>
            <Text style={styles.footer}>Back to salon sign in</Text>
          </TouchableOpacity>
        </View>
      ) : (
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32 }}>
        <Text style={styles.step}>Step {step + 1} of 3 · {['Your account', 'The salon', 'What you offer'][step]}</Text>
        <Banner message={error} />

        {step === 0 ? (
          <View>
            <TextInput style={styles.input} placeholder="Your name" placeholderTextColor="#8A837A" value={name} onChangeText={setName} />
            <TextInput style={styles.input} placeholder="Email" placeholderTextColor="#8A837A" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
            <TextInput style={styles.input} placeholder="Password (8+ characters)" placeholderTextColor="#8A837A" value={password} onChangeText={setPassword} secureTextEntry />
            {inviteRequired ? (
              <TextInput
                style={styles.input}
                placeholder="Salon invitation code"
                placeholderTextColor="#8A837A"
                value={inviteCode}
                onChangeText={setInviteCode}
                autoCapitalize="none"
                autoCorrect={false}
              />
            ) : null}
          </View>
        ) : null}

        {step === 1 ? (
          <View>
            <TextInput style={styles.input} placeholder="Salon name" placeholderTextColor="#8A837A" value={salonName} onChangeText={setSalonName} />
            <TextInput style={styles.input} placeholder="Tagline" placeholderTextColor="#8A837A" value={tagline} onChangeText={setTagline} />
            <TextInput style={styles.input} placeholder="Address" placeholderTextColor="#8A837A" value={address} onChangeText={setAddress} />
            <TextInput style={styles.input} placeholder="Area" placeholderTextColor="#8A837A" value={area} onChangeText={setArea} />
            <Text style={styles.label}>Chairs (1–20)</Text>
            <View style={styles.chairChips}>
              {[1, 2, 3, 4, 5].map((n) => {
                const on = Number(chairs) === n;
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
            <TextInput style={styles.input} placeholder="Or type 6–20" placeholderTextColor="#8A837A" value={chairs} onChangeText={setChairs} keyboardType="number-pad" accessibilityLabel="Chairs" />
            <View style={styles.row}>
              <View style={styles.half}>
                <Text style={styles.label}>Opens</Text>
                <TextInput style={styles.input} placeholder="10:00" placeholderTextColor="#8A837A" value={openTime} onChangeText={setOpenTime} />
              </View>
              <View style={styles.half}>
                <Text style={styles.label}>Closes</Text>
                <TextInput style={styles.input} placeholder="20:00" placeholderTextColor="#8A837A" value={closeTime} onChangeText={setCloseTime} />
              </View>
            </View>
            <Text style={styles.hint}>Each day can be different once the salon is listed.</Text>
            <TouchableOpacity style={styles.secondary} onPress={useMyLocation}>
              <Text style={styles.secondaryText}>{located ? 'Location saved' : 'Use my location'}</Text>
            </TouchableOpacity>
            <Text style={styles.hint}>{located ? 'Pin uses your current location.' : 'Pin is Gandhinagar until you share location.'}</Text>
          </View>
        ) : null}

        {step === 2 ? (
          <View>
            {services.map((service, index) => (
              <View key={index} style={styles.card}>
                <TextInput style={styles.input} placeholder="Service name" placeholderTextColor="#8A837A" value={service.name} onChangeText={(value) => updateService(index, { name: value })} />
                <TextInput style={styles.input} placeholder="Price in ₹" placeholderTextColor="#8A837A" value={service.price} onChangeText={(value) => updateService(index, { price: value.replace(/[^0-9]/g, '') })} keyboardType="number-pad" />
                <View style={styles.row}>
                  {CATEGORIES.map((category) => (
                    <TouchableOpacity key={category} style={[styles.chip, service.category === category && styles.chipOn]} onPress={() => updateService(index, { category })}>
                      <Text style={[styles.chipText, service.category === category && styles.chipTextOn]}>{category}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <View style={styles.row}>
                  {DURATIONS.map((duration) => (
                    <TouchableOpacity key={duration} style={[styles.chip, service.duration === duration && styles.chipOn]} onPress={() => updateService(index, { duration })}>
                      <Text style={[styles.chipText, service.duration === duration && styles.chipTextOn]}>{duration} min</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {services.length > 1 ? (
                  <TouchableOpacity onPress={() => setServices(services.filter((_, item) => item !== index))}>
                    <Text style={styles.link}>Remove</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
            <TouchableOpacity onPress={() => setServices([...services, emptyService()])}><Text style={styles.link}>Add another service</Text></TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.actions}>
          {step < 2 ? (
            <TouchableOpacity style={styles.btn} onPress={next}><Text style={styles.btnText}>Next</Text></TouchableOpacity>
          ) : (
            <TouchableOpacity style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={submit}>
              <Text style={styles.btnText}>{busy ? 'Saving…' : 'Publish salon'}</Text>
            </TouchableOpacity>
          )}
        </View>
        {step === 0 ? (
          <TouchableOpacity onPress={() => router.push('/owner/login')}><Text style={styles.footer}>Already listed? Sign in</Text></TouchableOpacity>
        ) : null}
      </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  step: { color: '#9A5724', marginBottom: 10, fontFamily: font.bold, fontSize: 11, letterSpacing: 0.6 },
  label: { fontFamily: font.medium, color: '#5E5952', fontSize: 13, marginBottom: 6 },
  input: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 10, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flex: 1, minWidth: 120 },
  card: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 16, padding: 12, marginBottom: 12 },
  chip: { backgroundColor: 'rgba(30, 44, 38, 0.06)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7, marginBottom: 8 },
  chipOn: { backgroundColor: 'rgba(30, 44, 38, 0.12)' },
  chipText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  chipTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  chairChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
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
  btn: { alignSelf: 'stretch', backgroundColor: '#1E2C26', borderRadius: 14, minHeight: 48, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold },
  secondary: { backgroundColor: 'rgba(30, 44, 38, 0.08)', borderRadius: 14, padding: 12, alignItems: 'center', marginBottom: 8 },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold },
  hint: { color: '#5E5952', fontFamily: font.regular, marginBottom: 8, fontSize: 13, lineHeight: 19 },
  actions: { marginTop: 8 },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginVertical: 8 },
  footer: { color: '#1E2C26', textAlign: 'center', marginTop: 20, fontFamily: font.medium },
  disabled: { opacity: 0.5 },
});
