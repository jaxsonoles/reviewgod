import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { useGame, type ThemePreference } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { Monitor, Moon, RotateCcw, Sun } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

interface RowProps {
  title: string;
  note?: string;
  /** makes the title a label for the control: tapping it acts like tapping the control */
  label?: { id: string; onPress: () => void };
  children: React.ReactNode;
}

function Row({ title, note, label, children }: RowProps) {
  return (
    <View className="border-border min-h-16 flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-3 last:border-b-0">
      <View className="min-w-40 flex-1 gap-0.5">
        {label ? (
          // Plain Text: the Label primitive loses its colour class on web and vanished in dark mode.
          <Text nativeID={label.id} onPress={label.onPress} className="font-sans-medium web:cursor-default web:select-none text-sm">
            {title}
          </Text>
        ) : (
          <Text className="font-sans-medium text-sm">{title}</Text>
        )}
        {note ? <Text className="text-muted-foreground text-xs leading-4">{note}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function SettingsPanel() {
  const settings = useGame((s) => s.settings);
  const setSetting = useGame((s) => s.setSetting);
  const reset = useGame((s) => s.reset);

  return (
    <View className="border-border overflow-hidden rounded-lg border">
      <Row title="Theme">
        <ThemePicker value={settings.theme} onChange={(v) => setSetting('theme', v)} />
      </Row>
      <Row
        title="Haptics"
        note={Platform.OS === 'web' ? 'Works on phones. Browsers ignore it.' : 'A tap when you pick a line, a buzz on the verdict.'}
        label={{ id: 'haptics-label', onPress: () => setSetting('haptics', !settings.haptics) }}>
        <Switch
          checked={settings.haptics}
          onCheckedChange={(v) => setSetting('haptics', v)}
          aria-labelledby="haptics-label"
          accessibilityLabel="Haptics"
          hitSlop={14}
          className="mx-1.5"
        />
      </Row>
      <Row title="Reset progress" note="Clears every review, your streak and your rank. Settings go back to default.">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline">
              <Icon as={RotateCcw} className="text-bad size-4" />
              <Text className="text-bad">Reset</Text>
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset all progress?</AlertDialogTitle>
              <AlertDialogDescription>
                This deletes every review on this device, including your streak, uptime and rank. It cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Text>Keep my progress</Text>
              </AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive"
                onPress={() => {
                  reset();
                  router.replace('/welcome');
                }}>
                <Text className="text-white">Reset everything</Text>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Row>
    </View>
  );
}

/**
 * Three-way theme choice as one segmented control. Built on Pressable: the toggle-group primitive
 * loses its classes on web, which stacked the options and left the middle one unstyled.
 */
function ThemePicker({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  return (
    <View role="radiogroup" aria-label="Theme" className="border-input flex-row overflow-hidden rounded-md border">
      {THEMES.map((t, i) => {
        const on = t.value === value;
        return (
          <Pressable
            key={t.value}
            role="radio"
            aria-checked={on}
            accessibilityLabel={`${t.label} theme`}
            onPress={() => onChange(t.value)}
            className={cn(
              'h-11 flex-row items-center justify-center gap-1.5 px-3',
              i > 0 && 'border-input border-l',
              on ? 'bg-accent' : 'active:bg-muted',
              Platform.select({ web: cn('outline-none focus-visible:bg-accent', !on && 'hover:bg-muted') })
            )}>
            <Icon as={t.icon} className={cn('size-4', on ? 'text-accent-foreground' : 'text-muted-foreground')} />
            <Text className={cn('font-sans-medium text-sm', on ? 'text-accent-foreground' : 'text-foreground')}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
