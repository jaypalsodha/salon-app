import { Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { font } from '../lib/theme';

type BannerTone = 'error' | 'success';

export function Banner({ message, tone = 'error' }: { message: string; tone?: BannerTone }) {
  if (!message) return null;
  const success = tone === 'success';
  return (
    <View style={[styles.wrap, success && styles.wrapSuccess]}>
      <Ionicons
        name={success ? 'checkmark-circle-outline' : 'information-circle-outline'}
        size={18}
        color={success ? '#2F7D4A' : '#9C4034'}
      />
      <Text style={[styles.text, success && styles.textSuccess]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F8E9DF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EFD2C1',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  wrapSuccess: {
    backgroundColor: '#E7F3EA',
    borderColor: '#B9D9C1',
  },
  text: { flex: 1, color: '#8F4034', fontFamily: font.medium, lineHeight: 20 },
  textSuccess: { color: '#2F7D4A' },
});
