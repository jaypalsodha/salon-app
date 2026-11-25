import { Platform } from 'react-native';

/** Open native/web maps for turn-by-turn directions to a salon pin or address. */
export function directionsUrl(salon: {
  name?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
}): string {
  const lat = Number(salon.lat);
  const lng = Number(salon.lng);
  const place = [salon.name, salon.address].filter(Boolean).join(', ');
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    const label = encodeURIComponent(salon.name || 'Salon');
    if (Platform.OS === 'ios') return `http://maps.apple.com/?daddr=${lat},${lng}&q=${label}`;
    if (Platform.OS === 'android') return `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  if (place) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
  return '';
}
