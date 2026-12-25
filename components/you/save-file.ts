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

/** The file input of the picker that is open, if any. */
let picker: HTMLInputElement | null = null;

/** Exported progress chosen by the player: a file on web, the clipboard on phones. Null if they cancel. */
export async function takeSave(): Promise<string | null> {
  if (Platform.OS !== 'web') return Clipboard.getStringAsync();
  const file = await new Promise<File | null>((resolve) => {
    // A browser that does not report a cancelled picker leaves the last input behind.
    picker?.remove();
    const input = document.createElement('input');
    picker = input;
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    const done = (picked: File | null) => {
      input.remove();
      if (picker === input) picker = null;
      resolve(picked);
    };
    input.onchange = () => done(input.files?.[0] ?? null);
    input.oncancel = () => done(null);
    // In the page while the picker is open: Safari on iOS can drop the answer of an input that is not.
    document.body.appendChild(input);
    input.click();
  });
  return file ? file.text() : null;
}
