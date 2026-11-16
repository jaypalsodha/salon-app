import { readSecret } from './session';

export const API = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000';

export type ApiResult<T = any> = {
  ok: boolean;
  status: number;
  data: T | null;
  error: string;
};

export function errorText(data: any, fallback: string) {
  const detail = data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => item?.msg).filter(Boolean);
    if (messages.length) return messages.join(' ');
  }
  return fallback;
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`${API}${path}`, options);
    const text = await response.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        return {
          ok: false,
          status: response.status,
          data: null,
          error: 'The server sent an unexpected response. Try again.',
        };
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data,
        error: errorText(data, 'Something went wrong'),
      };
    }
    return { ok: true, status: response.status, data, error: '' };
  } catch {
    return { ok: false, status: 0, data: null, error: 'Network error. Check your connection.' };
  }
}

export async function bearer(key: 'user_token' | 'owner_token') {
  const token = await readSecret(key);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { token, headers };
}
