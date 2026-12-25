import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { errorDetails, errorIssueUrl } from '@/lib/report';
import * as Clipboard from 'expo-clipboard';
import { router, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { TriangleAlert } from 'lucide-react-native';
import * as React from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';
import { platformName } from './platform-name';

const COPY_LABEL = { idle: 'Copy details', copied: 'Copied', failed: 'Could not copy' } as const;

/**
 * What every error boundary shows. It may be drawn because anything else broke, so it reads nothing
 * from the game store and keeps to the plainest components.
 */
function ErrorView({
  title,
  body,
  homeLabel,
  onHome,
  error,
  retry,
}: ErrorBoundaryProps & { title: string; body: string; homeLabel: string; onHome: () => void }) {
  // The address the error happened at, even if it changes while this is on screen.
  const [route] = React.useState(usePathname());
  const [copy, setCopy] = React.useState<keyof typeof COPY_LABEL>('idle');
  const details = errorDetails(error, { route, platform: platformName() });

  const copyDetails = () => {
    Clipboard.setStringAsync(details).then(
      (ok) => setCopy(ok === false ? 'failed' : 'copied'),
      () => setCopy('failed')
    );
  };

  return (
    <ScrollView className="bg-background flex-1" contentContainerClassName="grow items-center justify-center px-6 py-16">
      <View role="alert" className="w-full max-w-sm items-center gap-4">
        <View className="bg-muted size-12 items-center justify-center rounded-xl">
          <Icon as={TriangleAlert} className="text-muted-foreground size-6" />
        </View>
        <Text role="heading" aria-level={1} className="font-sans-semibold text-center text-xl">
          {title}
        </Text>
        <Text className="text-muted-foreground text-center text-[15px] leading-6">{body}</Text>
        <View className="w-full gap-2">
          <Button onPress={() => void retry()}>
            <Text>Try again</Text>
          </Button>
          <Button variant="outline" onPress={onHome}>
            <Text>{homeLabel}</Text>
          </Button>
        </View>
        <View className="flex-row flex-wrap justify-center gap-x-2">
          <Button variant="ghost" size="sm" onPress={copyDetails}>
            <Text aria-live="polite">{COPY_LABEL[copy]}</Text>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            role="link"
            accessibilityLabel="Report on GitHub, opens in your browser"
            onPress={() => Linking.openURL(errorIssueUrl(details)).catch(() => {})}>
            <Text>Report on GitHub</Text>
          </Button>
        </View>
        <Text className="text-muted-foreground text-center text-xs leading-4">
          The details hold the error, the app version and the address of this screen. They never include your reviews or settings.
        </Text>
      </View>
    </ScrollView>
  );
}

const BROKE = {
  title: 'Something broke on our side',
  body: 'This screen could not be shown. Try again, or go back to the queue.',
  homeLabel: 'Go to the queue',
};

/** For one screen: the tab bar and everything around it keep working. */
export function ScreenErrorBoundary(props: ErrorBoundaryProps) {
  const home = () => {
    router.dismissTo('/');
    // If the queue itself broke there is nowhere to move, so clear the error too, once the move has had its turn.
    setTimeout(() => void props.retry(), 0);
  };
  return <ErrorView {...BROKE} onHome={home} {...props} />;
}

/** The last resort, for errors in the layouts themselves. */
export function AppErrorBoundary(props: ErrorBoundaryProps) {
  const home = () => {
    // The navigator is gone along with the layout, so the router may have nothing to move. A fresh page always works.
    if (Platform.OS === 'web') {
      window.location.assign('/');
      return;
    }
    router.replace('/');
    setTimeout(() => void props.retry(), 0);
  };
  return <ErrorView {...BROKE} onHome={home} {...props} />;
}

export function ReviewErrorBoundary(props: ErrorBoundaryProps) {
  return (
    <ErrorView
      title="Could not open this pull request"
      body="Something broke while showing it. The rest of the game still works."
      homeLabel="Back to the queue"
      onHome={() => router.dismissTo('/')}
      {...props}
    />
  );
}
