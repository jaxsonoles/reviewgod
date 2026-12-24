import { Button, type ButtonProps } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as Clipboard from 'expo-clipboard';
import { Check, Share2 } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Share } from 'react-native';

type Status = 'idle' | 'copied' | 'failed';

const LABEL: Record<Status, string> = {
  idle: 'Share',
  copied: 'Copied to clipboard',
  failed: 'Could not copy. Try again',
};

/** Copies the share text, and opens the system share sheet where there is one. */
export function ShareButton({ text, variant }: { text: string; variant?: ButtonProps['variant'] }) {
  const [status, setStatus] = React.useState<Status>('idle');
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const share = async () => {
    // The clipboard can be blocked (permissions, an insecure page): only say "copied" when it was.
    const copied = await Clipboard.setStringAsync(text).then(
      (ok) => ok !== false,
      () => false
    );
    const canSheet = Platform.OS !== 'web' || (typeof navigator !== 'undefined' && 'share' in navigator);
    setStatus(copied ? 'copied' : canSheet ? 'idle' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 2400);
    if (canSheet) await Share.share({ message: text }).catch(() => {});
  };

  return (
    <Button size="lg" variant={variant} onPress={share} accessibilityHint="Copies a summary without spoilers">
      <Icon as={status === 'copied' ? Check : Share2} className={cn('size-4', !variant && 'text-primary-foreground')} />
      <Text aria-live="polite">{LABEL[status]}</Text>
    </Button>
  );
}
