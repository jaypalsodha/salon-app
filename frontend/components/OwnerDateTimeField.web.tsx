import { createElement, type ChangeEvent, type CSSProperties } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { font } from '../lib/theme';
import type { OwnerDateTimeFieldProps } from './OwnerDateTimeField.types';

export function OwnerDateTimeField({ mode, value, onChange, placeholder, minimumDate, compact }: OwnerDateTimeFieldProps) {
  if (compact && mode === 'date') {
    const dateLabel = value
      ? new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(`${value}T12:00:00+05:30`))
      : placeholder;
    const buttonStyle: CSSProperties = {
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      width: 'auto',
      flex: 1,
      minWidth: 0,
      minHeight: 42,
      boxSizing: 'border-box',
      padding: 0,
      border: 'none',
      backgroundColor: 'transparent',
      color: '#1E2C26',
      fontSize: 17,
      fontFamily: font.semibold,
      textAlign: 'left',
      cursor: 'pointer',
    };
    const inputStyle: CSSProperties = {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      opacity: 0,
      cursor: 'pointer',
      zIndex: 1,
    };
    return createElement('label', { style: buttonStyle }, [
      createElement('span', {
        key: 'date-label',
        style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, dateLabel),
      createElement(Ionicons, { key: 'calendar-icon', name: 'calendar-outline', size: 20, color: '#1E2C26' }),
      createElement('input', {
        key: 'date-input',
        type: 'date',
        value,
        min: minimumDate,
        'aria-label': placeholder,
        onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.currentTarget.value),
        style: inputStyle,
      }),
    ]);
  }

  const style: CSSProperties = {
    width: mode === 'time' ? 72 : '100%',
    minHeight: 44,
    boxSizing: 'border-box',
    padding: '8px 10px',
    border: '1px solid #E8E0D3',
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    color: '#1E2C26',
    fontSize: 14,
    fontFamily: 'inherit',
    marginBottom: mode === 'date' ? 12 : 0,
  };
  return createElement('input', {
    type: mode,
    value,
    min: mode === 'date' ? minimumDate : undefined,
    'aria-label': placeholder,
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.currentTarget.value),
    style,
  });
}
