import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';

export type TimelineItem =
  | { type: 'event'; icon: LucideIcon; tone: 'neutral' | 'good' | 'bad'; date: string; title: string; detail?: string }
  | { type: 'span'; label: string; tone: 'neutral' | 'good' | 'bad' };

const DOT = {
  neutral: 'bg-secondary border-border',
  good: 'bg-good-subtle border-good/40',
  bad: 'bg-bad-subtle border-bad/40',
} as const;
const ICON = { neutral: 'text-muted-foreground', good: 'text-good', bad: 'text-bad' } as const;
const LINE = { neutral: 'bg-border', good: 'bg-good-fill/60', bad: 'bg-bad-fill/60' } as const;

/** A vertical history: dated events joined by labelled spans of time. */
export function Timeline({ items }: { items: TimelineItem[] }) {
  return (
    <View role="list">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        if (item.type === 'span') {
          return (
            <View key={i} role="listitem" className="flex-row gap-3">
              <View className="w-7 items-center">
                <View className={cn('w-0.5 flex-1', LINE[item.tone])} />
              </View>
              <View className="py-3">
                <Text className={cn('font-mono-medium text-[13px]', ICON[item.tone])}>{item.label}</Text>
              </View>
            </View>
          );
        }
        return (
          <View key={i} role="listitem" className="flex-row gap-3">
            <View className="w-7 items-center">
              <View className={cn('size-7 items-center justify-center rounded-full border', DOT[item.tone])}>
                <Icon as={item.icon} className={cn('size-3.5', ICON[item.tone])} />
              </View>
              {!last ? <View className={cn('min-h-3 w-0.5 flex-1', items[i + 1]?.type === 'span' ? LINE[items[i + 1].tone] : 'bg-border')} /> : null}
            </View>
            <View className={cn('min-w-0 flex-1 gap-0.5 pt-0.5', !last && items[i + 1]?.type === 'event' && 'pb-4')}>
              <Text className="text-muted-foreground font-mono text-xs">{item.date}</Text>
              <Text className="font-sans-medium text-sm leading-5">{item.title}</Text>
              {item.detail ? (
                <Text className="text-muted-foreground font-mono text-xs leading-[18px]">{item.detail}</Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
