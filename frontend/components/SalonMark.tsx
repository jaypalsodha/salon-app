import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../lib/theme';

type Props = { size?: number };

export function SalonMark({ size = 32 }: Props) {
  return (
    <View
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: size * 0.36 },
      ]}
      accessible={false}
    >
      <Ionicons name="sparkles-outline" size={size * 0.48} color={colors.copper} />
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.copperWash },
});
