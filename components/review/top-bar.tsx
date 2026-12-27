import { useLayout } from '@/components/hooks/use-layout';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { CONTROL_TEXT_MAX } from '@/components/ui/text-scale';
import { router } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface TopBarProps {
  backLabel: string;
  backHref: '/' | '/practice' | '/postmortems' | '/you' | '/oncall';
  title: string;
  /** right side on web, e.g. keyboard help */
  aside?: React.ReactNode;
  /** right side on every platform, e.g. the error budget */
  status?: React.ReactNode;
}

/** The slim bar above a review: where you came from and where you are. */
export function TopBar({ backLabel, backHref, title, aside, status }: TopBarProps) {
  const insets = useSafeAreaInsets();
  const { compact } = useLayout();
  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace(backHref);
  };
  return (
    <View className="border-border bg-background border-b" style={{ paddingTop: insets.top }}>
      <View className="h-14 flex-row items-center gap-2 px-2">
        <Button variant="ghost" size={compact ? 'icon' : 'sm'} onPress={back} accessibilityLabel={`Back to ${backLabel}`}>
          <Icon as={ArrowLeft} className="size-[18px]" />
          {compact ? null : <Text>{backLabel}</Text>}
        </Button>
        <Text className="font-sans-medium min-w-0 flex-1 text-sm" numberOfLines={1} maxFontSizeMultiplier={CONTROL_TEXT_MAX}>
          {title}
        </Text>
        {Platform.OS === 'web' ? aside : null}
        {status ? <View className="pr-2">{status}</View> : null}
      </View>
    </View>
  );
}
