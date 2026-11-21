import { useState } from 'react';
import { Platform, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { font } from '../lib/theme';
import { istDateString } from '../lib/time';
import type { OwnerDateTimeFieldProps } from './OwnerDateTimeField.types';

function pickerDate(mode: OwnerDateTimeFieldProps['mode'], value: string) {
  if (mode === 'date' && value) {
    return new Date(`${value}T12:00:00+05:30`);
  }
  if (mode === 'time' && value) {
    return new Date(`${istDateString(new Date())}T${value}:00+05:30`);
  }
  return new Date();
}

function pickerValue(mode: OwnerDateTimeFieldProps['mode'], value: Date) {
  if (mode === 'date') return istDateString(value);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value);
  const hour = parts.find((part) => part.type === 'hour')?.value || '00';
  const minute = parts.find((part) => part.type === 'minute')?.value || '00';
  return `${hour}:${minute}`;
}

function pickerLabel(mode: OwnerDateTimeFieldProps['mode'], value: string, placeholder: string, compact = false) {
  if (!value) return placeholder;
  if (mode === 'date') {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: compact ? 'long' : 'short',
      day: 'numeric',
      month: compact ? 'long' : 'short',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(`${value}T12:00:00+05:30`));
  }
  const [rawHour, minute] = value.split(':').map(Number);
  const suffix = rawHour >= 12 ? 'PM' : 'AM';
  return `${rawHour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

export function OwnerDateTimeField({ mode, value, onChange, placeholder, minimumDate, compact, style }: OwnerDateTimeFieldProps) {
  const [showPicker, setShowPicker] = useState(false);
  const label = pickerLabel(mode, value, placeholder, compact);
  return (
    <>
      <TouchableOpacity
        style={style}
        onPress={() => setShowPicker(true)}
        accessibilityRole="button"
        accessibilityLabel={value ? `${placeholder}, ${label}` : placeholder}
      >
        <Text
          numberOfLines={compact ? 1 : undefined}
          style={{
            flex: compact ? 1 : undefined,
            color: value ? '#1E2C26' : '#8A837A',
            fontFamily: compact ? font.bold : font.regular,
            fontSize: compact ? 17 : 14,
          }}
        >
          {label}
        </Text>
        {compact && mode === 'date' ? <Ionicons name="calendar-outline" size={20} color="#1E2C26" /> : null}
      </TouchableOpacity>
      {showPicker ? (
        <DateTimePicker
          value={pickerDate(mode, value)}
          mode={mode}
          display={Platform.OS === 'ios' ? 'compact' : 'default'}
          timeZoneName="Asia/Kolkata"
          minimumDate={mode === 'date' && minimumDate ? pickerDate('date', minimumDate) : undefined}
          onChange={(event, selected) => {
            setShowPicker(false);
            if (selected && event.type !== 'dismissed') onChange(pickerValue(mode, selected));
          }}
        />
      ) : null}
    </>
  );
}
