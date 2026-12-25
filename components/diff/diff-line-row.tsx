import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { CodeText } from './code-text';
import type { ModelLine } from './diff-model';

const ROW_BG = { ctx: '', add: 'bg-diff-add', del: 'bg-diff-del' } as const;
const GUTTER_BG = { ctx: '', add: 'bg-diff-add-gutter', del: 'bg-diff-del-gutter' } as const;
const SIGN = { ctx: ' ', add: '+', del: '-' } as const;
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
  onPress?: (item: ModelLine) => void;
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
  onPress,
}: DiffLineRowProps) {
  const { line } = item;
  const num = line.t === 'del' ? line.o : line.n;
  const label = `Line ${num}, ${KIND_LABEL[line.t]}: ${line.s.trim() || 'blank'}`;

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
            selected ? 'border-primary' : 'border-ring/70 border-dashed'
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
    return (
      <View nativeID={domId} className={rowClass} accessibilityLabel={label}>
        {body}
      </View>
    );
  }

  return (
    <Pressable
      nativeID={domId}
      onPress={() => onPress(item)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={selected ? 'Removes your comment from this line' : 'Leaves a blocking comment on this line'}
      accessibilityState={{ selected }}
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
      className="text-diff-gutter select-none pr-2 text-right font-mono text-[12px] leading-5">
      {value ?? ''}
    </Text>
  );
}
