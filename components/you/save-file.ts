import { dayKey } from '@/lib/game/daily';
import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';

/** Hands exported progress to the player: a file download on web, the share sheet on phones. */
export async function giveSave(text: string): Promise<void> {
  if (Platform.OS !== 'web') {
    await Share.share({ message: text });
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `got-through-${dayKey()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers read the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Exported progress chosen by the player: a file on web, the clipboard on phones. Null if they cancel. */
export async function takeSave(): Promise<string | null> {
  if (Platform.OS !== 'web') return Clipboard.getStringAsync();
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  return file ? file.text() : null;
}
