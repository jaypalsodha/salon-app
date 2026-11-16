import { Text, View, StyleSheet } from 'react-native';
import { font } from '../lib/theme';

export function Banner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: '#F8E6D4',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  text: { color: '#9C4034', fontFamily: font.medium, lineHeight: 20 },
});
