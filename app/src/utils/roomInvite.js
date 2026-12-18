import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ROOM_CODE_LENGTH } from '../config';

const PRODUCTION_WEB_URL = 'https://joker-bluff-app.vercel.app';

export function roomJoinUrl(code) {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : PRODUCTION_WEB_URL;
  return `${origin}/?room=${encodeURIComponent(code)}`;
}

export function readRoomInvite() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const code = new URLSearchParams(window.location.search).get('room')?.trim().toUpperCase();
  return code?.length === ROOM_CODE_LENGTH && /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/.test(code) ? code : null;
}

export function clearRoomInvite() {
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState(window.history.state, '', url);
}

export async function copyInviteLink(link) {
  if (Platform.OS !== 'web') return Clipboard.setStringAsync(link);

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
      return true;
    }
  } catch {
    // A denied clipboard API can still allow a selection-based copy.
  }

  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = link;
  field.readOnly = true;
  Object.assign(field.style, { position: 'fixed', top: '0', left: '0', opacity: '0', fontSize: '16px' });
  document.body.appendChild(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand?.('copy') === true;
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}
