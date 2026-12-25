import { ScreenLink } from '@/components/common/screen-link';
import { WebLink } from '@/components/common/web-link';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { Href } from 'expo-router';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Platform, View } from 'react-native';

type LinkRowProps = { icon: LucideIcon; title: string; note: string; first?: boolean } & (
  | { href: Href; url?: undefined }
  /** an address outside the game */
  | { url: string; href?: undefined }
);

export function LinkRow({ icon, title, note, href, url, first }: LinkRowProps) {
  const className = cn(
    'min-h-14 flex-row items-center gap-3 px-4 py-3',
    !first && 'border-border border-t',
    Platform.select({ web: 'hover:bg-muted' }),
    FOCUS_RING_INSET
  );
  const content = (
    <>
      <Icon as={icon} className="text-muted-foreground size-[18px]" />
      <View className="min-w-0 flex-1">
        <Text className="font-sans-medium text-sm">{title}</Text>
        <Text className="text-muted-foreground text-xs leading-4">{note}</Text>
      </View>
      <Icon as={ChevronRight} className="text-muted-foreground size-4" />
    </>
  );
  return url === undefined ? (
    <ScreenLink href={href} push className={className}>
      {content}
    </ScreenLink>
  ) : (
    <WebLink url={url} className={className}>
      {content}
    </WebLink>
  );
}
