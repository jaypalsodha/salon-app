import { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import { api } from '../../lib/api';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';

type Step = 'email' | 'reset';

export default function OwnerForgotPassword() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [devCode, setDevCode] = useState('');
  const [busy, setBusy] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Forgot password', headerTitle: 'Forgot password' });

  const requestCode = async () => {
    setError('');
    setNotice('');
    setDevCode('');
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Enter the email you use to sign in');
      return;
    }
    setBusy(true);
    const res = await api<{ ok?: boolean; expires_in_sec?: number; dev_code?: string }>('/api/owner/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: trimmed }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Could not send a reset code');
      return;
    }
    setEmail(trimmed);
    setStep('reset');
    setNotice('If that email is on Spalon, a reset code is on the way. It expires in 15 minutes.');
    if (res.data?.dev_code) {
      setDevCode(res.data.dev_code);
      setCode(res.data.dev_code);
    }
  };

  const resetPassword = async () => {
    setError('');
    setNotice('');
    if (code.trim().length < 4) {
      setError('Enter the code from your email');
      return;
    }
    if (password.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    setBusy(true);
    const res = await api('/api/owner/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        code: code.trim(),
        new_password: password,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Could not reset password');
      return;
    }
    setNotice('Password updated. Sign in with your new password.');
    setTimeout(() => router.replace('/owner/login'), 900);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <ScreenHeader
            padded={false}
            compact
            kicker="SPALON · FOR SALONS"
            title="Forgot password"
            fallback="/owner/login"
            markSize={28}
          />
          <Text style={styles.lede}>
            {step === 'email'
              ? 'We email a short code to reset your salon owner password.'
              : 'Enter the code and choose a new password.'}
          </Text>
          <Banner message={error} />
          <Banner message={notice} tone="success" />

          {step === 'email' ? (
            <>
              <Text style={styles.field}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="you@salon.com"
                placeholderTextColor="#8A837A"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                accessibilityLabel="Email"
              />
              <TouchableOpacity
                style={[styles.btn, busy && styles.disabled]}
                disabled={busy}
                onPress={() => { void requestCode(); }}
                accessibilityRole="button"
                accessibilityLabel="Send reset code"
              >
                <Text style={styles.btnText}>{busy ? 'Sending…' : 'Send reset code'}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.field}>Email</Text>
              <Text style={styles.emailReadonly}>{email}</Text>
              {devCode ? (
                <Text style={styles.devHint}>Local code for testing: {devCode}</Text>
              ) : null}
              <Text style={styles.field}>Reset code</Text>
              <TextInput
                style={styles.input}
                placeholder="6-digit code"
                placeholderTextColor="#8A837A"
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Reset code"
                maxLength={12}
              />
              <Text style={styles.field}>New password</Text>
              <View style={styles.passwordRow}>
                <TextInput
                  style={styles.passwordInput}
                  placeholder="At least 8 characters"
                  placeholderTextColor="#8A837A"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="New password"
                />
                <TouchableOpacity
                  style={styles.eye}
                  onPress={() => setShowPassword((current) => !current)}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color="#5E5952" />
                </TouchableOpacity>
              </View>
              <View style={styles.actions}>
                <TouchableOpacity
                  style={styles.secondary}
                  disabled={busy}
                  onPress={() => { setStep('email'); setCode(''); setPassword(''); setDevCode(''); setError(''); setNotice(''); }}
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                >
                  <Text style={styles.secondaryText}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btnFlex, busy && styles.disabled]}
                  disabled={busy}
                  onPress={() => { void resetPassword(); }}
                  accessibilityRole="button"
                  accessibilityLabel="Save new password"
                >
                  <Text style={styles.btnText}>{busy ? 'Saving…' : 'Save new password'}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.resend}
                disabled={busy}
                onPress={() => { void requestCode(); }}
                accessibilityRole="button"
                accessibilityLabel="Send another code"
              >
                <Text style={styles.resendText}>Send another code</Text>
              </TouchableOpacity>
            </>
          )}

          <TouchableOpacity onPress={() => router.replace('/owner/login')} accessibilityRole="button">
            <Text style={styles.footerLink}>Back to sign in</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  body: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32, width: '100%', maxWidth: 520, alignSelf: 'center' },
  lede: { color: '#5E5952', fontFamily: font.regular, marginTop: 6, marginBottom: 6, lineHeight: 19, fontSize: 14 },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 6, fontSize: 14 },
  input: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, paddingHorizontal: 14, minHeight: 48, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  emailReadonly: { color: '#1E2C26', fontFamily: font.medium, fontSize: 16, marginBottom: 4 },
  devHint: { color: '#746E65', fontFamily: font.regular, fontSize: 13, marginBottom: 4 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, minHeight: 48 },
  passwordInput: { flex: 1, paddingHorizontal: 14, minHeight: 46, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  btn: { backgroundColor: '#1E2C26', borderRadius: 14, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  btnFlex: { flex: 1, backgroundColor: '#1E2C26', borderRadius: 14, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 16 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  secondary: { flex: 0.7, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: '#D0C6B6', backgroundColor: '#FFFEFB', alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 16 },
  resend: { alignSelf: 'center', marginTop: 14, minHeight: 40, justifyContent: 'center' },
  resendText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  footerLink: { textAlign: 'center', color: '#1E2C26', fontFamily: font.semibold, marginTop: 20 },
  disabled: { opacity: 0.5 },
});
