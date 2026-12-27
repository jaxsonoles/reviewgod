import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { Toggle } from '@/components/ui/toggle';
import type { GameCase } from '@/lib/game/types';
import { WrapText } from 'lucide-react-native';
import { View } from 'react-native';

export function DiffToolbar({
  item,
  wrap,
  onWrapChange,
}: {
  item: GameCase;
  wrap: boolean;
  onWrapChange: (v: boolean) => void;
}) {
  const n = item.files.length;
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Text role="heading" aria-level={2} className="font-sans-semibold text-sm">
        Files changed <Text className="text-muted-foreground font-mono text-xs">{n}</Text>
      </Text>
      <Toggle
        size="sm"
        variant="outline"
        pressed={wrap}
        onPressedChange={onWrapChange}
        accessibilityLabel="Wrap long lines">
        <Icon as={WrapText} className="size-4" />
        <Text>Wrap</Text>
      </Toggle>
    </View>
  );
}
