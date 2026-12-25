import { WebLink } from '@/components/common/web-link';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { ArrowUpRight, Lightbulb, Quote } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View } from 'react-native';

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2.5">
      <Text role="heading" aria-level={2} className="font-sans-semibold text-base">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function Prose({ children }: { children: string }) {
  return <Text className="text-[15px] leading-6">{children}</Text>;
}

/** Verbatim words from the real fix commit. */
export function FixQuote({ quote, source }: { quote: string; source: string }) {
  return (
    <View className="bg-muted gap-2 rounded-lg px-4 py-3.5">
      <Icon as={Quote} className="text-muted-foreground size-4" />
      <Text className="text-[15px] leading-6">{quote}</Text>
      <Text className="text-muted-foreground text-xs">{source}</Text>
    </View>
  );
}

export function Lesson({ text }: { text: string }) {
  return (
    <View className="bg-accent flex-row gap-3 rounded-lg px-4 py-3.5">
      <Icon as={Lightbulb} className="text-accent-foreground mt-0.5 size-[18px]" />
      <View className="flex-1 gap-1">
        <Text className="text-accent-foreground font-sans-semibold text-sm">Take this to your next review</Text>
        <Text className="text-[15px] leading-6">{text}</Text>
      </View>
    </View>
  );
}

export interface LinkItem {
  label: string;
  detail?: string;
  url: string;
}

export function LinkList({ links }: { links: LinkItem[] }) {
  return (
    <View className="border-border overflow-hidden rounded-lg border">
      {links.map((l, i) => (
        <WebLink
          key={l.url}
          url={l.url}
          accessibilityLabel={`${l.label}, opens in your browser`}
          className={cn(
            'min-h-12 flex-row items-center gap-3 px-3.5 py-2.5',
            i > 0 && 'border-border border-t',
            Platform.select({ web: 'hover:bg-muted' }),
            FOCUS_RING_INSET
          )}>
          <View className="min-w-0 flex-1">
            <Text className="font-sans-medium text-sm" numberOfLines={1}>
              {l.label}
            </Text>
            {l.detail ? (
              <Text className="text-muted-foreground font-mono text-xs" numberOfLines={1}>
                {l.detail}
              </Text>
            ) : null}
          </View>
          <Icon as={ArrowUpRight} className="text-muted-foreground size-4" />
        </WebLink>
      ))}
    </View>
  );
}
