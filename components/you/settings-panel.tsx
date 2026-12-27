import { useLargeText } from '@/components/hooks/use-large-text';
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
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { CONTROL_TEXT_MAX } from '@/components/ui/text-scale';
import { useSaveStatus } from '@/lib/game/save-status';
import { exportSave, readExport, useGame, type PersistedGameState, type ThemePreference } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { Check, Download, Monitor, Moon, RotateCcw, Sun, Upload } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { giveSave, takeSave } from './save-file';
import { exportNote, importQuestion } from './transfer-text';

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
    <View className="border-border min-h-16 flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-3 last:border-b-0 web:@container">
      <View className="web:min-w-[min(10rem,100%)] min-w-40 flex-1 gap-0.5">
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
      <TransferRows />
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

const WEB = Platform.OS === 'web';

/**
 * The result of a row's action, on a line of its own. It is always there, out of the layout while empty:
 * screen readers only announce changes to a live region they already know.
 */
function RowMessage({ text }: { text: string }) {
  return (
    <Text aria-live="polite" className={cn('text-xs leading-4', text ? 'w-full' : 'absolute')}>
      {text}
    </Text>
  );
}

/** Export and import, the only backup there is: progress lives on this device alone. */
function TransferRows() {
  const saved = useGame((s) => s.reviews.length);
  const problem = useSaveStatus((s) => s.problem);
  const importSave = useGame((s) => s.importSave);
  // An import waits here until the player confirms it.
  const [incoming, setIncoming] = React.useState<PersistedGameState | null>(null);
  const [exportMessage, setExportMessage] = React.useState('');
  const [importMessage, setImportMessage] = React.useState('');

  const onExport = () => {
    setExportMessage('');
    const state = useGame.getState();
    giveSave(exportSave(state))
      .then(() => setExportMessage(exportNote(useSaveStatus.getState().problem, state.reviews.length)))
      .catch(() => setExportMessage('Could not export your progress. Try again.'));
  };

  const onImport = async () => {
    setImportMessage('');
    const text = await takeSave().catch(() => '');
    if (text === null) return;
    const save = readExport(text);
    if (save === 'newer') setImportMessage('That export is from a newer version of the game. Update this one, then import it again.');
    else if (save === 'invalid')
      setImportMessage(`${WEB ? 'That file' : 'The copied text'} is not exported progress. Nothing was changed.`);
    else setIncoming(save);
  };

  return (
    <>
      <Row
        title="Export progress"
        note={WEB ? 'Downloads a file with your reviews and settings.' : 'Shares your reviews and settings as text. Save it somewhere safe.'}>
        <Button variant="outline" onPress={onExport}>
          <Icon as={Download} className="size-4" />
          <Text>Export</Text>
        </Button>
        <RowMessage text={exportMessage} />
      </Row>
      <Row
        title="Import progress"
        note={WEB ? 'Replaces your progress with an exported file.' : 'Copy your exported text first. It replaces your progress.'}>
        <Button variant="outline" onPress={onImport}>
          <Icon as={Upload} className="size-4" />
          <Text>Import</Text>
        </Button>
        <RowMessage text={importMessage} />
      </Row>
      <AlertDialog open={incoming !== null} onOpenChange={(open) => !open && setIncoming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your progress?</AlertDialogTitle>
            <AlertDialogDescription>
              {importQuestion(problem, incoming?.reviews.length ?? 0, saved)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Text>Keep my progress</Text>
            </AlertDialogCancel>
            <AlertDialogAction
              onPress={() => {
                if (!incoming) return;
                importSave(incoming);
                setImportMessage('Progress imported.');
              }}>
              <Text>Replace it</Text>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Three-way theme choice as one segmented control. Built on Pressable: the toggle-group primitive
 * loses its classes on web, which stacked the options and left the middle one unstyled. The fill of the chosen
 * one is hard to tell from the others, so a check mark takes the place of its icon. With large text the three do not
 * fit next to each other. Then they go one under the other: on web once the row of settings is narrower than them.
 */
function ThemePicker({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  const large = useLargeText();
  return (
    <View
      role="radiogroup"
      aria-label="Theme"
      className={cn('border-input-strong flex-row flex-wrap overflow-hidden rounded-md border', large && 'w-full', Platform.select({ web: '@max-[15.75rem]:w-full' }))}>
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
              'min-h-11 flex-row items-center justify-center gap-1.5 px-3 py-2',
              i > 0 && 'border-input-strong',
              i > 0 && (large ? 'border-t' : 'border-l'),
              large && 'w-full',
              Platform.select({ web: cn('@max-[15.75rem]:w-full', i > 0 && '@max-[15.75rem]:border-l-0 @max-[15.75rem]:border-t') }),
              on ? 'bg-accent' : 'active:bg-muted',
              Platform.select({ web: on ? '' : 'hover:bg-muted' }),
              FOCUS_RING_INSET
            )}>
            <Icon as={on ? Check : t.icon} className={cn('size-4', on ? 'text-accent-foreground' : 'text-muted-foreground')} />
            <Text
              maxFontSizeMultiplier={CONTROL_TEXT_MAX}
              className={cn('font-sans-medium text-sm', on ? 'text-accent-foreground' : 'text-foreground')}>
              {t.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
