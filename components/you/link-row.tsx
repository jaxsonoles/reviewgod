import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';

export function LinkRow({ icon, title, note, onPress, first }: { icon: LucideIcon; title: string; note: string; onPress: () => void; first?: boolean }) {
  return (
    <Pressable
      role="link"
      onPress={onPress}
      className={cn(
        'min-h-14 flex-row items-center gap-3 px-4 py-3',
        !first && 'border-border border-t',
        Platform.select({ web: 'hover:bg-muted outline-none focus-visible:bg-accent' })
      )}>
      <Icon as={icon} className="text-muted-foreground size-[18px]" />
      <View className="min-w-0 flex-1">
        <Text className="font-sans-medium text-sm">{title}</Text>
        <Text className="text-muted-foreground text-xs leading-4">{note}</Text>
      </View>
      <Icon as={ChevronRight} className="text-muted-foreground size-4" />
    </Pressable>
  );
}
