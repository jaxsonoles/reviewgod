import * as Clipboard from 'expo-clipboard';
import { Platform } from 'react-native';

/**
 * Copies text, and says whether it was really copied. On the web expo-clipboard answers yes even when the
 * browser's older copy command says no, so the two ways to copy are tried here instead.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (Platform.OS !== 'web') return await Clipboard.setStringAsync(text);
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return Platform.OS === 'web' && copyByCommand(text);
  }
}

/** The older way, for a browser or an insecure page without the clipboard API. */
function copyByCommand(text: string): boolean {
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    // Picking the text took the focus from the button.
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
