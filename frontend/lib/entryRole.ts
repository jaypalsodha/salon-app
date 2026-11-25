import AsyncStorage from '@react-native-async-storage/async-storage';

export type EntryRole = 'customer' | 'owner';

const STORAGE_KEY = 'spalon_entry_role';

export async function getEntryRole(): Promise<EntryRole | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw === 'customer' || raw === 'owner') return raw;
  } catch {
    // Keep chooser as fallback.
  }
  return null;
}

export async function setEntryRole(role: EntryRole) {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, role);
  } catch {
    // In-memory navigation still works this session.
  }
}

export async function clearEntryRole() {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
}
