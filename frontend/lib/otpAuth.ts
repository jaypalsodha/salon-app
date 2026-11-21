import { api } from './api';
import { saveSecret } from './session';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type OtpRequestResult = {
  ok: boolean;
  expires_in_sec?: number;
  dev_code?: string;
};

export async function requestOtp(phone: string, name?: string) {
  return api<OtpRequestResult>('/api/auth/otp/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, name: name?.trim() || undefined }),
  });
}

export async function verifyOtp(phone: string, code: string, name: string) {
  const res = await api<{ token: string; user_id?: string }>('/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code: code.trim(), name: name.trim() }),
  });
  if (res.ok && res.data?.token) {
    await saveSecret('user_token', res.data.token);
    await AsyncStorage.multiSet([['guest_name', name.trim()], ['guest_phone', phone]]);
  }
  return res;
}
