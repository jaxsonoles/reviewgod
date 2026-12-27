import { usePairedButton } from '@/components/hooks/use-large-text';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LineRef } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { Check, MousePointerClick } from 'lucide-react-native';
import { View } from 'react-native';
import { actionButtonOrder, type ActionLayout } from './action-order';

interface ActionBarProps {
  selected: LineRef | null;
  onApprove: () => void;
  onRequestChanges: () => void;
  /** stacked inside the side panel on wide screens, a pinned bar on phones */
  layout: ActionLayout;
  bottomInset?: number;
}

export function ActionBar({ selected, onApprove, onRequestChanges, layout, bottomInset = 0 }: ActionBarProps) {
  const status = selected
    ? `Blocking on ${selected.side === 'old' ? 'removed ' : ''}line ${selected.line}`
    : 'Found a bug? Pick its line. If not, approve.';
  const paired = usePairedButton();
  const shape = layout === 'bar' ? cn('flex-1', paired) : '';
  return (
    <View
      className={cn(
        'bg-background gap-2.5',
        layout === 'bar' ? 'border-border border-t px-4 pt-3' : 'border-border border-t pt-4'
      )}
      style={layout === 'bar' ? { paddingBottom: bottomInset + 12 } : undefined}>
      <View className="flex-row items-center gap-1.5" aria-live="polite">
        <Icon as={MousePointerClick} className={cn('size-3.5', selected ? 'text-primary' : 'text-muted-foreground')} />
        <Text className={cn('text-xs', selected ? 'text-foreground font-sans-medium' : 'text-muted-foreground')}>
          {status}
        </Text>
      </View>
      <View className={cn('gap-2', layout === 'bar' ? 'flex-row flex-wrap' : 'flex-col')}>
        {actionButtonOrder(layout).map((id) =>
          id === 'approve' ? (
            <Button key={id} variant="outline" className={shape} onPress={onApprove}>
              <Icon as={Check} className="size-4" />
              <Text>Approve</Text>
            </Button>
          ) : (
            <Button
              key={id}
              className={shape}
              disabled={!selected}
              onPress={onRequestChanges}
              accessibilityHint={selected ? undefined : 'Pick a line in the diff first'}>
              <Text>Request changes</Text>
            </Button>
          )
        )}
      </View>
    </View>
  );
}
