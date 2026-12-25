import { copyText } from '@/components/report/copy-text';
import { Main } from '@/components/shell/main';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { errorDetails, errorIssueUrl } from '@/lib/report';
import { router, useNavigationContainerRef, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { TriangleAlert } from 'lucide-react-native';
import * as React from 'react';
import { Linking, Platform, ScrollView, Text as PlainText, View } from 'react-native';
import { platformName } from './platform-name';

const COPY_LABEL = { idle: 'Copy details', copied: 'Copied', failed: 'Could not copy' } as const;

interface RouterState {
  route: string | undefined;
  isReady: () => boolean;
}

/**
 * Notes the address the error happened at, even if it changes later. The router may be what broke, so its hooks are
 * called here, in a component that is drawn once, and not among those of the error screen.
 */
const ReadRouter = React.memo(function ReadRouter({ into }: { into: React.RefObject<RouterState | null> }) {
  try {
    const route = usePathname();
    const navigation = useNavigationContainerRef();
    if (!into.current) into.current = { route, isReady: () => navigation.isReady() };
  } catch {
    // The report then says that the route is unknown.
  }
  return null;
});

/**
 * Moves the player away with `move`. A router that is not ready must not be asked to: it would throw later, above
 * every boundary, and leave an empty page. A fresh page or another try is all there is then.
 */
function leave(routerReady: boolean, move: () => void, retry: ErrorBoundaryProps['retry']) {
  try {
    if (routerReady) {
      move();
      return;
    }
  } catch {
    // Same way out as a router that is not ready.
  }
  if (Platform.OS === 'web') window.location.assign('/');
  else void retry();
}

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
}: ErrorBoundaryProps & { title: string; body: string; homeLabel: string; onHome: (routerReady: boolean) => void }) {
  const routerState = React.useRef<RouterState>(null);
  const [copy, setCopy] = React.useState<keyof typeof COPY_LABEL>('idle');
  // Worked out on a tap, not while drawing.
  const details = () => errorDetails(error, { route: routerState.current?.route, platform: platformName() });

  const copyDetails = () => {
    copyText(details()).then(
      (ok) => setCopy(ok ? 'copied' : 'failed'),
      () => setCopy('failed')
    );
  };

  return (
    <ScrollView className="bg-background flex-1" contentContainerClassName="grow items-center justify-center px-6 py-16">
      <ReadRouter into={routerState} />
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
          <Button variant="outline" onPress={() => onHome(routerState.current?.isReady() ?? false)}>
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
            // A button, not a link: its address holds the details, which are worked out on a tap.
            accessibilityLabel="Report on GitHub, opens in your browser"
            onPress={() => Linking.openURL(errorIssueUrl(details())).catch(() => {})}>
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

/** For one screen: the tab bar and everything around it keep working. `onLeave` runs before the move to the queue. */
export function ScreenErrorBoundary({ onLeave, ...props }: ErrorBoundaryProps & { onLeave?: () => void }) {
  const home = (routerReady: boolean) => {
    onLeave?.();
    const move = () => {
      router.dismissTo('/');
      // If the queue itself broke there is nowhere to move, so clear the error too, once the move has had its turn.
      setTimeout(() => void props.retry(), 0);
    };
    leave(routerReady, move, props.retry);
  };
  return (
    <Main>
      <ErrorView {...BROKE} onHome={home} {...props} />
    </Main>
  );
}

/**
 * For when the error screen cannot be drawn either, for example because the styles broke. On a phone nothing would
 * be left on screen. Without class names, Uniwind looks up no styles for these components.
 */
export class PlainFallback extends React.Component<{ retry: ErrorBoundaryProps['retry']; children: React.ReactNode }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 32, backgroundColor: '#ffffff' }}>
        <PlainText role="button" style={{ color: '#111111', fontSize: 17, textAlign: 'center' }} onPress={() => void this.props.retry()}>
          Something broke on our side. Press here to try again.
        </PlainText>
      </View>
    );
  }
}

/** The last resort, for errors in the layouts themselves. */
export function AppErrorBoundary(props: ErrorBoundaryProps) {
  const home = (routerReady: boolean) => {
    const move = () => {
      router.replace('/');
      setTimeout(() => void props.retry(), 0);
    };
    // The navigator is gone along with the layout, so the router may have nothing to move. On web a fresh page always works.
    leave(routerReady && Platform.OS !== 'web', move, props.retry);
  };
  return (
    <PlainFallback retry={props.retry}>
      <Main>
        <ErrorView {...BROKE} onHome={home} {...props} />
      </Main>
    </PlainFallback>
  );
}

export function ReviewErrorBoundary({ onLeave, ...props }: ErrorBoundaryProps & { onLeave?: () => void }) {
  const home = (routerReady: boolean) => {
    onLeave?.();
    leave(routerReady, () => router.dismissTo('/'), props.retry);
  };
  return (
    <Main>
      <ErrorView
        title="Could not open this pull request"
        body="Something broke while showing it. The rest of the game still works."
        homeLabel="Back to the queue"
        onHome={home}
        {...props}
      />
    </Main>
  );
}
