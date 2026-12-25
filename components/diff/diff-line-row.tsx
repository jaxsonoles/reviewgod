import { WebHint } from '@/components/common/hint';
import { Spoken } from '@/components/common/spoken';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { CodeText } from './code-text';
import type { ModelLine } from './diff-model';

const ROW_BG = { ctx: '', add: 'bg-diff-add', del: 'bg-diff-del' } as const;
const GUTTER_BG = { ctx: '', add: 'bg-diff-add-gutter', del: 'bg-diff-del-gutter' } as const;
const SIGN = { ctx: ' ', add: '+', del: '-' } as const;
/** Line numbers and signs are not copied with the code. Safari needs a prefix for that, which the build drops from `select-none`. */
const NOT_COPIED = Platform.select({ web: 'select-none [-webkit-user-select:none]', default: 'select-none' });
const HINT = {
  add: 'Leaves a blocking comment on this line',
  remove: 'Removes your comment from this line',
} as const;
const KIND_LABEL = { ctx: 'unchanged', add: 'added', del: 'removed' } as const;

export interface DiffLineRowProps {
  item: ModelLine;
  domId: string;
  wrap: boolean;
  codeWidth?: number;
  bothGutters: boolean;
  gutterWidth: number;
  selected: boolean;
  focused: boolean;
  /** of the `LineHints` on the same screen */
  hintId: string;
  onPress?: (item: ModelLine) => void;
  /** only when read-only: what a screen reader says of this line besides its number and kind */
  mark?: string;
}

/** Web only: what pressing a line does. There can be hundreds of lines, so they all point at these two texts. */
export function LineHints({ id }: { id: string }) {
  return (
    <>
      <WebHint id={`${id}-add`}>{HINT.add}</WebHint>
      <WebHint id={`${id}-remove`}>{HINT.remove}</WebHint>
    </>
  );
}

export const DiffLineRow = React.memo(function DiffLineRow({
  item,
  domId,
  wrap,
  codeWidth,
  bothGutters,
  gutterWidth,
  selected,
  focused,
  hintId,
  onPress,
  mark,
}: DiffLineRowProps) {
  const { line } = item;
  const num = line.t === 'del' ? line.o : line.n;
  const place = `Line ${num}, ${KIND_LABEL[line.t]}`;
  const code = line.s.trim();

  const body = (
    <>
      <View className={cn('flex-row py-[3px]', GUTTER_BG[line.t], selected && 'bg-diff-select')}>
        {bothGutters ? (
          <>
            <Gutter value={line.o} width={gutterWidth} />
            <Gutter value={line.n} width={gutterWidth} />
          </>
        ) : (
          <Gutter value={num} width={gutterWidth} />
        )}
      </View>
      <Text
        className={cn(
          'w-5 py-[3px] text-center font-mono text-[13px] leading-5',
          NOT_COPIED,
          line.t === 'add' && 'text-diff-add-sign',
          line.t === 'del' && 'text-diff-del-sign'
        )}
        aria-hidden>
        {SIGN[line.t]}
      </Text>
      <View className={cn('py-[3px] pr-3', wrap ? 'min-w-0 flex-1' : '')}>
        <CodeText tokens={item.tokens} wrap={wrap} availableWidth={codeWidth} />
      </View>
      {selected || focused ? (
        <View
          pointerEvents="none"
          className={cn(
            'absolute inset-0 rounded-[3px] border-2',
            selected ? 'border-primary dark:border-ring' : 'border-ring'
          )}
        />
      ) : null}
    </>
  );

  const rowClass = cn(
    'relative flex-row items-stretch',
    ROW_BG[line.t],
    selected && 'bg-diff-select'
  );

  if (!onPress) {
    // Nothing to press, so no name to give. What the colours and the signs say is put into words in front of the code,
    // which stays text that can be read letter by letter.
    return (
      <View nativeID={domId} className={rowClass}>
        <Spoken>{`${mark ? `${place}, ${mark}` : place}:${code ? '' : ' blank'}`}</Spoken>
        {body}
      </View>
    );
  }

  const hint = selected ? 'remove' : 'add';
  return (
    <Pressable
      nativeID={domId}
      onPress={() => onPress(item)}
      accessibilityRole="button"
      accessibilityLabel={`${place}: ${code || 'blank'}`}
      accessibilityHint={HINT[hint]}
      accessibilityState={{ selected }}
      // Web gets none of the two above. A line is a button that turns its comment on and off.
      aria-describedby={`${hintId}-${hint}`}
      aria-pressed={selected}
      tabIndex={-1}
      className={cn(
        rowClass,
        Platform.select({ web: 'cursor-pointer hover:bg-accent/60 outline-none' })
      )}>
      {body}
    </Pressable>
  );
});

function Gutter({ value, width }: { value: number | null; width: number }) {
  return (
    <Text
      aria-hidden
      style={{ width }}
      className={cn('text-diff-gutter pr-2 text-right font-mono text-[12px] leading-5', NOT_COPIED)}>
      {value ?? ''}
    </Text>
  );
}
