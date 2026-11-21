import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from '../../../lib/theme';

export default function OwnerDeskLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#1E2C26',
        tabBarInactiveTintColor: '#8A837A',
        tabBarStyle: {
          backgroundColor: '#F7F1E8',
          borderTopColor: '#E8E0D3',
          borderTopWidth: 1,
          height: 68 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          lineHeight: 16,
          height: 16,
          flexShrink: 0,
          fontFamily: font.semibold,
        },
        tabBarItemStyle: { flex: 1 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color }) => (
            <Ionicons name="cut-outline" size={24} color={typeof color === 'string' ? color : '#1E2C26'} />
          ),
        }}
      />
      <Tabs.Screen
        name="day-close"
        options={{
          title: 'Money',
          tabBarIcon: ({ color }) => (
            <Ionicons name="wallet-outline" size={24} color={typeof color === 'string' ? color : '#1E2C26'} />
          ),
        }}
      />
    </Tabs>
  );
}
