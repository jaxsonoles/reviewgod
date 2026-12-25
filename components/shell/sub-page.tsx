import { FOCUS_TARGET } from '@/components/hooks/use-move-focus';
import { useTitleFocus } from '@/components/hooks/use-title-focus';
import { TopBar } from '@/components/review/top-bar';
import { Text } from '@/components/ui/text';
import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Main } from './main';

/** A reading page outside the tabs: back bar, h1, a narrow column. */
export function SubPage({
  title,
  backLabel,
  backHref,
  children,
}: {
  title: string;
  backLabel: string;
  backHref: '/' | '/you' | '/practice';
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const titleRef = useTitleFocus();
  return (
    <View className="bg-background flex-1">
      <TopBar backLabel={backLabel} backHref={backHref} title="" />
      <Main>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}>
          <View className="w-full max-w-[680px] gap-6 self-center px-5 pt-8">
            <Text
              ref={titleRef}
              {...FOCUS_TARGET}
              role="heading"
              aria-level={1}
              className="web:outline-none font-sans-semibold text-2xl tracking-tight">
              {title}
            </Text>
            {children}
          </View>
        </ScrollView>
      </Main>
    </View>
  );
}
