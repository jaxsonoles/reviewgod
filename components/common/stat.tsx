import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { View } from 'react-native';

/** A labelled number. Lives inside a StatGroup, which draws the dividers. */
export function Stat({ label, value, empty, note }: { label: string; value: string | null; empty?: string; note?: string }) {
  return (
    <View className="min-w-0 flex-1 gap-0.5 px-3.5 py-3">
      <Text className="text-muted-foreground text-xs" numberOfLines={1}>
        {label}
      </Text>
      {value === null ? (
        <Text className="text-muted-foreground font-sans-medium text-sm leading-6" numberOfLines={1}>
          {empty ?? 'Nothing yet'}
        </Text>
      ) : (
        <Text className="font-mono-semibold text-lg leading-6" numberOfLines={1}>
          {value}
        </Text>
      )}
      {note ? (
        <Text className="text-muted-foreground text-xs" numberOfLines={1}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

export function StatGroup({ children, className }: { children: React.ReactNode; className?: string }) {
  const items = React.Children.toArray(children);
  return (
    <View className={cn('border-border flex-row overflow-hidden rounded-lg border', className)}>
      {items.map((child, i) => (
        <View key={i} className={cn('min-w-0 flex-1', i > 0 && 'border-border border-l')}>
          {child}
        </View>
      ))}
    </View>
  );
}

/** A ratio as a whole percentage, or null when there is nothing to measure yet. Not for uptime, see `formatUptime`. */
export function pct(ratio: number | null): string | null {
  return ratio === null ? null : `${Math.round(ratio * 100)}%`;
}
