import { Stack } from 'expo-router';
import { useFonts, PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { callbackLocation, salonPath, sessionIdFromHash } from '../lib/googleReturn';

SplashScreen.preventAutoHideAsync();

function googleHandoffPending() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (!sessionIdFromHash(window.location.hash)) return false;
  return !window.location.pathname.startsWith('/auth/callback');
}

function salonIdFromLocation() {
  if (typeof window === 'undefined') return null;
  const fromPath = window.location.pathname.match(/^\/salon\/([A-Za-z0-9]{8,32})/);
  if (fromPath && salonPath(fromPath[1])) return fromPath[1];
  const fromQuery = new URLSearchParams(window.location.search).get('salon');
  return salonPath(fromQuery) ? fromQuery : null;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const [handoff, setHandoff] = useState(googleHandoffPending);

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync();
  }, [fontsLoaded]);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.title = 'Open Chair';
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const sendHomeToSalon = () => {
      if (!googleHandoffPending()) return;
      setHandoff(true);
      window.location.replace(callbackLocation(salonIdFromLocation(), window.location.hash));
    };
    sendHomeToSalon();
    window.addEventListener('hashchange', sendHomeToSalon);
    return () => window.removeEventListener('hashchange', sendHomeToSalon);
  }, []);

  if (!fontsLoaded) return null;
  if (handoff) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F7F1E8' }}>
        <ActivityIndicator color="#1E2C26" />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: '100%', overflow: 'hidden', backgroundColor: '#F7F1E8' }}>
      <Stack
        screenOptions={{
          headerShown: false,
          title: '',
          headerBackTitle: 'Back',
          headerBackButtonDisplayMode: 'minimal',
          headerStyle: { backgroundColor: '#F7F1E8' },
          headerTintColor: '#1E2C26',
          headerShadowVisible: false,
          contentStyle: { backgroundColor: '#F7F1E8' },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Discover' }} />
        <Stack.Screen name="salon/[id]" options={{ headerShown: false, title: 'Salon', headerTitle: 'Salon' }} />
        <Stack.Screen name="booking/[id]" options={{ headerShown: false, title: 'Booking', headerTitle: 'Booking', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="owner/login" options={{ headerShown: false, title: 'Salon desk' }} />
        <Stack.Screen name="owner/signup" options={{ headerShown: false, title: 'List your salon', headerTitle: 'List your salon', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="owner/dashboard" options={{ headerShown: false, title: 'Salon desk' }} />
        <Stack.Screen name="owner/salon" options={{ headerShown: false, title: 'Salon settings', headerTitle: 'Salon settings', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false, title: 'Sign in' }} />
      </Stack>
    </View>
  );
}
