import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import en from './en';
import hi from './hi';
import gu from './gu';
import type { Dict, Locale, Vars } from './types';

export type { Locale, Vars } from './types';

const STORAGE_KEY = 'spalon_locale';
const catalogs: Record<Locale, Dict> = { en, hi, gu };
const LOCALES: Locale[] = ['en', 'hi', 'gu'];

let locale: Locale = 'en';
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function interpolate(template: string, vars?: Vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = vars[key];
    return value == null ? `{${key}}` : String(value);
  });
}

export function getLocale(): Locale {
  return locale;
}

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'hi' || value === 'gu';
}

export function t(key: string, vars?: Vars): string {
  const active = catalogs[locale] || en;
  const template = active[key] ?? en[key] ?? key;
  return interpolate(template, vars);
}

export async function hydrateLocale() {
  if (hydrated) return locale;
  hydrated = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (isLocale(raw) && raw !== locale) {
      locale = raw;
      emit();
    }
  } catch {
    // Keep default en.
  }
  return locale;
}

export async function setLocale(next: Locale) {
  if (!LOCALES.includes(next)) return locale;
  if (next === locale) {
    await AsyncStorage.setItem(STORAGE_KEY, next);
    return locale;
  }
  locale = next;
  emit();
  try {
    await AsyncStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Locale still updates in-memory for this session.
  }
  return locale;
}

/** Subscribe to locale changes so live-queue screens re-render on switch. */
export function useLocale() {
  const current = useSyncExternalStore(subscribe, getLocale, getLocale);
  useEffect(() => {
    void hydrateLocale();
  }, []);
  return { locale: current, setLocale, t, locales: LOCALES };
}
