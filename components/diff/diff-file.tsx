import { plural } from '@/components/game/dates';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LineRef } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { ChevronDown, ChevronRight, UnfoldVertical } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { DiffLineRow } from './diff-line-row';
import { sameRef, type ModelFile, type ModelLine, type Row } from './diff-model';
import { LineNoteRow, type LineNote } from './line-note';

export interface DiffFileProps {
  file: ModelFile;
  rows: Row[];
  wrap: boolean;
  bothGutters: boolean;
  gutterWidth: number;
  open: boolean;
  onToggleOpen: () => void;
  onExpandGap: (key: string) => void;
  selected: LineRef | null;
  focusedKey: string | null;
  hintId: string;
  notes: LineNote[];
  onPressLine?: (item: ModelLine) => void;
  renderComment?: () => React.ReactNode;
  bleed: boolean;
}

export function DiffFile(props: DiffFileProps) {
  const { file, rows, wrap, open } = props;
  const { width: windowWidth } = useWindowDimensions();
  const [viewport, setViewport] = React.useState(0);
  const [wrapWidth, setWrapWidth] = React.useState(0);
  const scrollRef = React.useRef<ScrollView>(null);

  const hasSelection = !!props.selected && props.selected.path === file.path;
  React.useEffect(() => {
    if (!wrap && hasSelection) scrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [wrap, hasSelection, props.selected]);

  const slash = file.path.lastIndexOf('/');
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : '';
  const name = file.path.slice(slash + 1);

  const gutterTotal = props.bothGutters ? props.gutterWidth * 2 : props.gutterWidth;
  // Sign column is w-5 (20px) and code container has pr-3 (12px).
  const fileWidth = Math.min(wrapWidth || viewport || windowWidth, windowWidth);
  const codeWidth = wrap ? Math.max(0, fileWidth - gutterTotal - 20 - 12) : undefined;

  const content = (
    <View
      onLayout={wrap ? (e) => setWrapWidth(e.nativeEvent.layout.width) : undefined}
      style={!wrap && viewport ? { minWidth: viewport } : undefined}>
      {rows.map((row) => (
        <RowView
          key={row.key}
          row={row}
          {...props}
          fullWidth={wrap ? undefined : viewport}
          codeWidth={codeWidth}
        />
      ))}
    </View>
  );

  return (
    <View className={cn('border-border bg-background overflow-hidden', props.bleed ? 'border-y' : 'rounded-lg border')}>
      <Pressable
        onPress={props.onToggleOpen}
        accessibilityRole="button"
        aria-expanded={open}
        accessibilityLabel={`${file.path}, ${plural(file.add, 'addition')}, ${plural(file.del, 'deletion')}`}
        className={cn(
          'web:@container bg-muted min-h-11 flex-row items-center gap-2 px-3 py-2',
          open && 'border-border border-b',
          Platform.select({ web: 'hover:bg-secondary' }),
          FOCUS_RING_INSET
        )}>
        <Icon as={open ? ChevronDown : ChevronRight} className="text-muted-foreground size-4" />
        {/* A long path is cut at its end, where the name of the file is. A narrow screen on web shows all of it. */}
        <Text
          className="web:@max-[22rem]:whitespace-normal! min-w-0 flex-1 font-mono text-[13px] leading-5"
          numberOfLines={1}>
          <Text className="text-muted-foreground font-mono text-[13px]">{dir}</Text>
          <Text className="font-mono-semibold text-[13px]">{name}</Text>
        </Text>
        <Text className="text-diff-add-sign font-mono-medium text-xs">+{file.add}</Text>
        <Text className="text-diff-del-sign font-mono-medium text-xs">-{file.del}</Text>
      </Pressable>
      {open ? (
        wrap ? (
          content
        ) : (
          <ScrollView
            ref={scrollRef}
            className={FOCUS_RING_INSET}
            horizontal
            onLayout={(e) => setViewport(e.nativeEvent.layout.width)}
            showsHorizontalScrollIndicator>
            {content}
          </ScrollView>
        )
      ) : null}
    </View>
  );
}

function RowView({
  row,
  fullWidth,
  codeWidth,
  ...p
}: DiffFileProps & { row: Row; fullWidth?: number; codeWidth?: number }) {
  if (row.type === 'hunk') {
    return (
      <View className="bg-diff-hunk flex-row items-center gap-3 px-3 py-1.5">
        <Text className="text-diff-hunk-foreground font-mono text-xs leading-5 web:whitespace-pre" numberOfLines={p.wrap ? 1 : undefined}>
          <Text className="text-diff-hunk-foreground font-mono text-xs">{row.range}</Text>
          {row.scope ? `  ${row.scope}` : ''}
        </Text>
      </View>
    );
  }
  if (row.type === 'gap') {
    return (
      <Pressable
        onPress={() => p.onExpandGap(row.key)}
        accessibilityRole="button"
        style={fullWidth ? { width: fullWidth } : undefined}
        className={cn(
          'bg-diff-hunk/60 min-h-9 flex-row items-center gap-2 px-3',
          Platform.select({ web: 'hover:bg-diff-hunk' }),
          FOCUS_RING_INSET
        )}>
        <Icon as={UnfoldVertical} className="text-accent-foreground size-4" />
        <Text className="text-accent-foreground font-sans-medium text-xs">
          Show {row.count} more {row.count === 1 ? 'line' : 'lines'}
        </Text>
      </Pressable>
    );
  }

  const { item } = row;
  const isSelected = sameRef(p.selected, item.ref);
  const here = p.notes.filter((n) => sameRef(n.ref, item.ref));
  const notes = here.filter((n) => n.label);
  const indent = (p.bothGutters ? p.gutterWidth * 2 : p.gutterWidth) + 20;
  return (
    <>
      <DiffLineRow
        item={item}
        domId={`dl-${item.key}`}
        wrap={p.wrap}
        codeWidth={codeWidth}
        bothGutters={p.bothGutters}
        gutterWidth={p.gutterWidth}
        selected={isSelected}
        focused={p.focusedKey === item.key}
        hintId={p.hintId}
        onPress={p.onPressLine}
        mark={here.find((n) => n.spoken)?.spoken}
      />
      {notes.map((n) => (
        <LineNoteRow key={n.tone} note={n} indent={indent} width={fullWidth} />
      ))}
      {isSelected && p.renderComment ? (
        <View style={fullWidth ? { width: fullWidth } : undefined}>{p.renderComment()}</View>
      ) : null}
    </>
  );
}
