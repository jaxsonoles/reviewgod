import { useLayout } from '@/components/hooks/use-layout';
import { FOCUS_TARGET } from '@/components/hooks/use-move-focus';
import { useTitleFocus } from '@/components/hooks/use-title-focus';
import { FOCUS_RING, FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface PageProps {
  title: string;
  subtitle?: React.ReactNode;
  /** right side of the title row */
  aside?: React.ReactNode;
  children: React.ReactNode;
  /** content column width on wide screens */
  width?: 'normal' | 'narrow' | 'wide';
  /** a pinned bar under the scroll area (e.g. a primary action) */
  footer?: React.ReactNode;
}

/** Standard scrolling page: an h1, optional subtitle and a centred content column. */
export function Page({ title, subtitle, aside, children, width = 'normal', footer }: PageProps) {
  const insets = useSafeAreaInsets();
  const { wide } = useLayout();
  const titleRef = useTitleFocus();
  return (
    <View className="flex-1">
      <ScrollView
        className={cn('flex-1', FOCUS_RING_INSET)}
        contentContainerClassName="pb-12"
        keyboardShouldPersistTaps="handled">
        <View
          className={cn(
            'w-full self-center px-4',
            wide ? 'px-10 pt-10' : 'pt-5',
            width === 'narrow' ? 'max-w-[680px]' : width === 'wide' ? 'max-w-[1180px]' : 'max-w-[920px]'
          )}
          style={wide ? undefined : { paddingTop: insets.top + 20 }}>
          <View className="mb-6 gap-1">
            <View className="min-h-11 flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <Text
                ref={titleRef}
                {...FOCUS_TARGET}
                role="heading"
                aria-level={1}
                className={cn('font-sans-semibold text-2xl tracking-tight', FOCUS_RING)}>
                {title}
              </Text>
              {aside}
            </View>
            {typeof subtitle === 'string' ? (
              <Text className="text-muted-foreground max-w-[620px] text-sm leading-5">{subtitle}</Text>
            ) : (
              subtitle
            )}
          </View>
          {children}
        </View>
      </ScrollView>
      {footer}
    </View>
  );
}

/** An h2 with optional trailing content, used to split a page into sections. */
export function SectionTitle({ children, aside }: { children: string; aside?: React.ReactNode }) {
  return (
    <View className="mb-3 flex-row flex-wrap items-end justify-between gap-x-3">
      <Text role="heading" aria-level={2} className="font-sans-semibold text-base">
        {children}
      </Text>
      {aside}
    </View>
  );
}
