import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import { api } from '../../lib/api';
import { saveSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

export default function OwnerLogin() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [salonSignupEnabled, setSalonSignupEnabled] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Salon owner sign in', headerTitle: 'Salon owner sign in' });

  useEffect(() => {
    api<{ salon_signup_enabled: boolean }>('/api/config').then((res) => {
      setSalonSignupEnabled(Boolean(res.ok && res.data?.salon_signup_enabled));
    });
  }, []);

  const signIn = async (nextEmail: string, nextPassword: string) => {
    setError('');
    setBusy(true);
    const res = await api<{ token: string; is_admin?: boolean }>('/api/owner/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: nextEmail.trim(), password: nextPassword }),
    });
    setBusy(false);
    if (!res.ok || !res.data?.token) {
      setError(res.error);
      return;
    }
    await saveSecret('owner_token', res.data.token);
    router.replace(res.data.is_admin ? '/owner/admin' : '/owner/desk');
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.body}>
        <ScreenHeader
          padded={false}
          compact
          kicker="SPALON · FOR SALONS"
          title="Welcome back"
          fallback="/?choose=1"
          markSize={28}
        />
        <Text style={styles.lede}>Sign in to run your salon day.</Text>
        <Banner message={error} />
        <Text style={styles.field}>Email</Text>
        <TextInput style={styles.input} placeholder="you@salon.com" placeholderTextColor="#8A837A" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" accessibilityLabel="Email" />
        <Text style={styles.field}>Password</Text>
        <View style={styles.passwordRow}>
          <TextInput
            style={styles.passwordInput}
            placeholder="Your password"
            placeholderTextColor="#8A837A"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Password"
          />
          <TouchableOpacity style={styles.eye} onPress={() => setShowPassword((current) => !current)} accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}>
            <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color="#5E5952" />
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={styles.forgot}
          onPress={() => router.push('/owner/forgot-password')}
          accessibilityRole="button"
          accessibilityLabel="Forgot password"
        >
          <Text style={styles.forgotText}>Forgot password?</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, busy && styles.disabled]}
          disabled={busy}
          onPress={() => signIn(email, password)}
          accessibilityRole="button"
          accessibilityLabel="Sign in"
        >
          <Text style={styles.btnText}>Sign in</Text>
        </TouchableOpacity>
        {salonSignupEnabled ? (
          <Text style={styles.footer}>
            New to Spalon?{' '}
            <Text style={styles.footerLink} onPress={() => router.push('/owner/signup')}>List your salon</Text>
          </Text>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  body: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, width: '100%', maxWidth: 520, alignSelf: 'center' },
  lede: { color: '#5E5952', fontFamily: font.regular, marginTop: 6, marginBottom: 6, lineHeight: 19, fontSize: 14 },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 6, fontSize: 14 },
  input: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, paddingHorizontal: 14, minHeight: 48, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, minHeight: 48 },
  passwordInput: { flex: 1, paddingHorizontal: 14, minHeight: 46, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  forgot: { alignSelf: 'flex-end', minHeight: 36, justifyContent: 'center', marginTop: 6 },
  forgotText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  btn: { backgroundColor: '#1E2C26', borderRadius: 14, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 16 },
  footer: { textAlign: 'center', color: '#5E5952', fontFamily: font.regular, marginTop: 14, fontSize: 14 },
  footerLink: { color: '#1E2C26', fontFamily: font.semibold },
  disabled: { opacity: 0.5 },
});
