import { formatDay, plural } from '@/components/game/dates';
import { useCountUp } from '@/components/hooks/use-count-up';
import { Button } from '@/components/ui/button';
import { FOCUS_RING } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { CASES } from '@/lib/game/cases';
import { shiftNumber, type SavedShift } from '@/lib/game/daily';
import { formatUptime, uptimeStrip, uptimeTenths, type DayStatus, type Review } from '@/lib/game/stats';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { DayBar } from './day-bar';
import { DAY_STATE, headline, TODAY_OPEN } from './day-state';

const GAP = 3;
const NOTHING_YET = 'Nothing reviewed yet today.';
const MIN_BAR = 6;
const MIN_DAYS = 14;
const MAX_DAYS = 90;
const BAR_HEIGHT = 34;

interface UptimeStripProps {
  reviews: Review[];
  packs: SavedShift[];
  today: string;
  uptime: number | null;
  /** today's shift just finished: fill today's bar and count the uptime up */
  celebrate?: boolean;
}

/** The status-page strip: one bar per day, today on the right and live. Tap or drag to inspect a day. */
export function UptimeStrip({ reviews, packs, today, uptime, celebrate = false }: UptimeStripProps) {
  const [width, setWidth] = React.useState(0);
  const count = width ? Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.floor((width + GAP) / (MIN_BAR + GAP)))) : 30;
  const days = React.useMemo(() => uptimeStrip(reviews, today, count, CASES, packs), [reviews, packs, today, count]);
  const [picked, setPicked] = React.useState<string | null>(null);
  const selectedIdx = Math.max(0, picked ? days.findIndex((d) => d.day === picked) : days.length - 1);
  const selected = days[selectedIdx] ?? days[days.length - 1];
  const stripRef = React.useRef<View>(null);

  const pickAt = React.useCallback(
    (e: GestureResponderEvent) => {
      if (!width) return;
      const x = Math.max(0, Math.min(width - 1, e.nativeEvent.locationX));
      const idx = Math.floor((x / width) * days.length);
      const day = days[idx]?.day;
      if (day) setPicked(day);
    },
    [width, days]
  );

  const step = React.useCallback(
    (delta: number) => {
      const next = Math.max(0, Math.min(days.length - 1, selectedIdx + delta));
      setPicked(days[next].day);
    },
    [days, selectedIdx]
  );

  // Arrow keys on web when the strip has focus.
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = stripRef.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    node.addEventListener('keydown', onKey);
    return () => node.removeEventListener('keydown', onKey);
  }, [step]);

  const todayStatus = days[days.length - 1];
  const shownTenths = useCountUp(uptime === null ? 0 : uptimeTenths(uptime), { play: celebrate, duration: 900, delay: 500 });
  const detail = selected ? describe(selected, today) : '';

  return (
    <View className="gap-3">
      <View className="flex-row items-end justify-between gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-muted-foreground text-xs">Your production</Text>
          <Text className="font-sans-semibold text-[15px]">{headline(todayStatus)}</Text>
        </View>
        <View className="items-end">
          {uptime === null ? (
            <Text className="text-muted-foreground font-sans-medium text-sm leading-7">No data yet</Text>
          ) : (
            <Text className="font-mono-semibold text-[22px] leading-7 tracking-tight">
              {formatUptime(shownTenths / 1000)}
            </Text>
          )}
          <Text className="text-muted-foreground text-xs">uptime</Text>
        </View>
      </View>

      <View
        ref={stripRef}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={pickAt}
        onResponderMove={pickAt}
        focusable
        role="slider"
        aria-label="Daily uptime"
        aria-valuemin={1}
        aria-valuemax={days.length}
        aria-valuenow={selectedIdx + 1}
        aria-valuetext={detail}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        className={cn(
          'flex-row rounded-sm',
          Platform.select({ web: 'cursor-pointer' }),
          FOCUS_RING,
          Platform.select({ web: 'focus-visible:outline-offset-4' })
        )}
        style={{ gap: GAP, height: BAR_HEIGHT + 8 }}>
        {days.map((d, i) => (
          <Bar key={d.day} status={d} selected={i === selectedIdx} live={i === days.length - 1} fill={celebrate && i === days.length - 1} />
        ))}
      </View>

      <View className="flex-row justify-between">
        <Text className="text-muted-foreground text-xs">{plural(days.length - 1, 'day')} ago</Text>
        <Text className="text-muted-foreground text-xs">Today</Text>
      </View>

      <Legend />

      {selected ? <DayDetail status={selected} today={today} /> : null}
    </View>
  );
}

/** Holds the place of the strip while the save loads: as high as the strip, whatever the width. */
export function UptimeStripPlaceholder() {
  return (
    <View className="gap-3">
      <View className="h-11" />
      <View style={{ height: BAR_HEIGHT + 8 }} />
      <View className="h-4" />
      <Legend />
      <View className="border-border -mx-4 -mb-1 min-h-14 flex-row items-center gap-3 border-t px-4 pt-3">
        <View className="size-[18px]" />
        {/* Out of sight. On a narrow screen the text of the day takes two lines, so it has to be measured. */}
        <View className="min-w-0 flex-1 opacity-0" aria-hidden>
          <Text className="font-sans-medium text-sm">Today</Text>
          <Text className="text-[13px] leading-5">Not started. {NOTHING_YET}</Text>
        </View>
      </View>
    </View>
  );
}

function Bar({ status, selected, live, fill }: { status: DayStatus; selected: boolean; live: boolean; fill: boolean }) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(1);
  const grow = useSharedValue(fill && !reduced ? 0.08 : 1);

  React.useEffect(() => {
    if (fill && !reduced) grow.value = withDelay(350, withSpring(1, { damping: 9, stiffness: 140 }));
  }, [fill, reduced, grow]);
  const pulsing = live && !reduced && (status.state === 'none' || status.state === 'partial');

  React.useEffect(() => {
    if (pulsing) {
      pulse.value = withRepeat(withSequence(withTiming(0.45, { duration: 900 }), withTiming(1, { duration: 900 })), -1);
    } else {
      cancelAnimation(pulse);
      pulse.value = 1;
    }
  }, [pulsing, pulse]);

  const lift = selected ? 1.1 : 1;
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleY: grow.value * lift }],
    transformOrigin: 'bottom',
  }));

  return (
    <View className="flex-1 justify-start" pointerEvents="none">
      <Animated.View style={[{ height: BAR_HEIGHT }, style]}>
        <DayBar shape={live && status.state === 'none' ? TODAY_OPEN : DAY_STATE[status.state].bar} fillStyle={pulseStyle} />
      </Animated.View>
      {selected ? <View className="bg-foreground/70 mt-1.5 h-0.5 self-stretch rounded-full" /> : null}
    </View>
  );
}

const LEGEND = [
  ...(['ok', 'degraded', 'down', 'none', 'partial'] as const).map((state) => DAY_STATE[state]),
  { label: 'Today, not started', bar: TODAY_OPEN },
];

/** What each shape of bar stands for. */
function Legend() {
  return (
    <View className="flex-row flex-wrap gap-x-3.5 gap-y-1">
      {LEGEND.map(({ label, bar }) => (
        <View key={label} className="flex-row items-center gap-1.5">
          <View className="h-3.5 w-1.5" aria-hidden>
            <DayBar shape={bar} />
          </View>
          <Text className="text-muted-foreground text-xs">{label}</Text>
        </View>
      ))}
    </View>
  );
}

function describe(s: DayStatus, today: string): string {
  const when = s.day === today ? 'Today' : formatDay(s.day, { weekday: true });
  if (s.state === 'none') return `${when}: no shift reviewed`;
  return `${when}: ${DAY_STATE[s.state].label.toLowerCase()}, ${s.good} of ${s.total} good`;
}

function DayDetail({ status, today }: { status: DayStatus; today: string }) {
  const meta = DAY_STATE[status.state];
  const isToday = status.day === today;
  const n = shiftNumber(status.day);
  const summary =
    status.state === 'none'
      ? isToday
        ? NOTHING_YET
        : 'No shift that day.'
      : status.state === 'partial'
        ? `${plural(status.total, 'pull request')} reviewed so far.`
        : `${status.good} of ${status.total} reviews went well.`;

  return (
    <View className="border-border -mx-4 -mb-1 min-h-14 flex-row items-center gap-3 border-t px-4 pt-3" aria-live="polite">
      <Icon as={meta.icon} className={cn('size-[18px]', meta.text)} />
      <View className="min-w-0 flex-1">
        <Text className="font-sans-medium text-sm" numberOfLines={1}>
          {isToday ? 'Today' : formatDay(status.day, { weekday: true })}
          {n >= 1 ? <Text className="text-muted-foreground text-sm">{`  ·  Shift ${n}`}</Text> : null}
        </Text>
        <Text className="text-muted-foreground text-[13px] leading-5">
          <Text className={cn('font-sans-medium text-[13px]', meta.text)}>
            {isToday && status.state === 'none' ? 'Not started' : meta.label}
          </Text>
          {`. ${summary}`}
        </Text>
      </View>
      {status.total > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          onPress={() => router.push({ pathname: '/report', params: { day: status.day } })}
          accessibilityLabel={`Open the shift report for ${formatDay(status.day)}`}>
          <Text>Report</Text>
          <Icon as={ChevronRight} className="size-4" />
        </Button>
      ) : null}
    </View>
  );
}
