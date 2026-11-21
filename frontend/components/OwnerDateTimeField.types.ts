import type { StyleProp, ViewStyle } from 'react-native';

export type OwnerDateTimeFieldProps = {
  mode: 'date' | 'time';
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  minimumDate?: string;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
};
