import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { Platform } from 'react-native';

/**
 * Words that only a screen reader gets, as text of the page. For what is drawn without words, or with numbers that
 * still count up; hide that with `aria-hidden` if this says the same. An `aria-label` does not do it: on a box or a text
 * without a role, many screen readers skip it. The words are not copied along with the text around them.
 */
export function Spoken({ children }: { children: string }) {
  return <Text className={cn('sr-only', Platform.select({ web: 'select-none' }))}>{children}</Text>;
}
