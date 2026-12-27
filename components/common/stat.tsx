import { useLargeText } from '@/components/hooks/use-large-text';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, View } from 'react-native';

/** A labelled number. Lives inside a StatGroup, which draws the dividers. */
export function Stat({ label, value, empty, note }: { label: string; value: string | null; empty?: string; note?: string }) {
  return (
    <View className="min-w-0 flex-1 gap-0.5 px-3.5 py-3">
      <Text className="text-muted-foreground text-xs">
        {label}
      </Text>
      {value === null ? (
        <Text className="text-muted-foreground font-sans-medium text-sm leading-6">
          {empty ?? 'Nothing yet'}
        </Text>
      ) : (
        <Text className="font-mono-semibold text-lg leading-6">
          {value}
        </Text>
      )}
      {note ? (
        <Text className="text-muted-foreground text-xs">
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const WEB = Platform.OS === 'web';

/**
 * Web only: with too little room for the longest words the stats go one under the other, with the line between two of
 * them above the second. How much they need grows with the text, and three need more than two. At the normal text size
 * three of them fit on a screen 320 pixels wide.
 */
const STACKED = {
  two: { cell: '@max-[12rem]:min-w-full', divider: '@max-[12rem]:border-l-0 @max-[12rem]:border-t' },
  three: { cell: '@max-[17.5rem]:min-w-full', divider: '@max-[17.5rem]:border-l-0 @max-[17.5rem]:border-t' },
};

export function StatGroup({ children, className }: { children: React.ReactNode; className?: string }) {
  const items = React.Children.toArray(children);
  const large = useLargeText();
  const web = WEB ? STACKED[items.length > 2 ? 'three' : 'two'] : null;
  return (
    <View className={cn('border-border flex-row flex-wrap overflow-hidden rounded-lg border', WEB && '@container', className)}>
      {items.map((child, i) => (
        <View key={i} className={cn('min-w-0 flex-1', i > 0 && 'border-border', i > 0 && (large ? 'border-t' : 'border-l'), large && 'min-w-full', web?.cell, i > 0 && web?.divider)}>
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
