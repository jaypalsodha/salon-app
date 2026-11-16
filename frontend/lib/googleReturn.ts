const SALON_ID = /^[A-Za-z0-9]{8,32}$/;
export const RETURN_KEY = 'strand_auth_return';

export function salonPath(id: string | null | undefined): string | null {
  if (!id || !SALON_ID.test(id)) return null;
  return `/salon/${id}`;
}

export function callbackLocation(salonId: string | null | undefined, hash: string): string {
  const path = salonPath(salonId);
  const id = path ? path.slice('/salon/'.length) : '';
  const query = id ? `?salon=${encodeURIComponent(id)}` : '';
  const fragment = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  return `/auth/callback${query}${fragment}`;
}

export function googleStartUrl(origin: string, salonId: string): string {
  const back = `${origin}${callbackLocation(salonId, '')}`;
  return `https://auth.emergentagent.com/?redirect=${encodeURIComponent(back)}`;
}

export function sessionIdFromHash(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  const id = new URLSearchParams(raw).get('session_id');
  if (!id) return null;
  const trimmed = id.trim();
  if (trimmed.length < 8 || trimmed.length > 512) return null;
  return trimmed;
}

export function rememberedSalon(): string | null {
  if (typeof sessionStorage === 'undefined') return null;
  const value = sessionStorage.getItem(RETURN_KEY);
  if (!value || !value.startsWith('/salon/')) return null;
  return salonPath(value.slice('/salon/'.length));
}

export function rememberSalon(salonId: string) {
  const path = salonPath(salonId);
  if (!path || typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(RETURN_KEY, path);
}

export function clearRememberedSalon() {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.removeItem(RETURN_KEY);
}

export function destinationAfterGoogle(salonQuery: string | null | undefined, remembered: string | null): string | null {
  return salonPath(salonQuery) || (remembered && salonPath(remembered.slice('/salon/'.length)));
}
