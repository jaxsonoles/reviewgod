import type { DiffFile as DiffFileData, LineRef } from '@/lib/game/types';
import * as React from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { DiffFile } from './diff-file';
import { LineHints } from './diff-line-row';
import { buildModel, hunkRows, sameRef, type ModelLine, type Row } from './diff-model';
import type { LineNote } from './line-note';
import { useDiffKeys } from './use-diff-keys';

export interface DiffViewProps {
  files: DiffFileData[];
  /** keeps keys and DOM ids unique when two diffs share a screen */
  idPrefix: string;
  wrap: boolean;
  bothGutters: boolean;
  selected?: LineRef | null;
  /** omit for a read-only diff */
  onSelectLine?: (ref: LineRef | null) => void;
  renderComment?: () => React.ReactNode;
  notes?: LineNote[];
  /** web: j/k and arrows move between lines, Enter or c comments, Escape clears */
  keyboard?: boolean;
  /** edge to edge on phones: no side borders or rounding */
  bleed?: boolean;
}

const EMPTY_NOTES: LineNote[] = [];

export function DiffView({
  files,
  idPrefix,
  wrap,
  bothGutters,
  selected = null,
  onSelectLine,
  renderComment,
  notes = EMPTY_NOTES,
  keyboard = false,
  bleed = false,
}: DiffViewProps) {
  const model = React.useMemo(() => buildModel(files, idPrefix), [files, idPrefix]);
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(() => new Set());
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());

  const isPinned = React.useCallback(
    (ref: LineRef) => sameRef(ref, selected) || notes.some((n) => sameRef(n.ref, ref)),
    [selected, notes]
  );

  const fileRows = React.useMemo(
    () =>
      model.map((f): Row[] =>
        closed.has(f.key) ? [] : f.hunks.flatMap((h) => hunkRows(h, expanded, isPinned))
      ),
    [model, expanded, closed, isPinned]
  );

  const visibleLines = React.useMemo(
    () =>
      fileRows.flatMap((rows) =>
        rows.flatMap((r) => (r.type === 'line' ? [r.item] : []))
      ),
    [fileRows]
  );

  // Line numbers are 12px mono (0.6em a digit). Scale with the system text size on phones, or big
  // text pushes the numbers out of their gutter.
  const { fontScale } = useWindowDimensions();
  const gutterWidth = React.useMemo(() => {
    let max = 0;
    for (const f of files)
      for (const h of f.hunks) for (const l of h.lines) max = Math.max(max, l.o ?? 0, l.n ?? 0);
    return String(max).length * 7.2 * Math.max(1, fontScale || 1) + 16;
  }, [files, fontScale]);

  // Read through a ref so the press handler keeps one identity: a new one on every selection
  // would re-render every row of a long diff for each tap.
  const latest = React.useRef({ selected, onSelectLine });
  latest.current = { selected, onSelectLine };

  const toggleLine = React.useCallback((item: ModelLine) => {
    const { selected: current, onSelectLine: select } = latest.current;
    select?.(sameRef(current, item.ref) ? null : item.ref);
  }, []);

  const [focusedKey, setFocusedKey] = useDiffKeys({
    enabled: keyboard && !!onSelectLine,
    lines: visibleLines,
    domPrefix: 'dl-',
    onActivate: toggleLine,
    onClear: () => onSelectLine?.(null),
  });

  const pressLine = React.useCallback(
    (item: ModelLine) => {
      setFocusedKey(item.key);
      toggleLine(item);
      // A clicked row keeps DOM focus, and Enter would then press that row instead of the one j/k moved to.
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const active = document.activeElement as HTMLElement | null;
        if (active?.id?.startsWith('dl-')) active.blur();
      }
    },
    [setFocusedKey, toggleLine]
  );

  // Not made from idPrefix, which is only unique on its own screen. An id must be the only one in the whole page.
  const hintId = React.useId();

  return (
    <View className="gap-3">
      {onSelectLine ? <LineHints id={hintId} /> : null}
      {model.map((file, i) => (
        <DiffFile
          key={file.key}
          file={file}
          rows={fileRows[i]}
          wrap={wrap}
          bothGutters={bothGutters}
          gutterWidth={gutterWidth}
          open={!closed.has(file.key)}
          onToggleOpen={() => setClosed((s) => toggled(s, file.key))}
          onExpandGap={(key) => setExpanded((s) => toggled(s, key))}
          selected={selected}
          focusedKey={focusedKey}
          hintId={hintId}
          notes={notes}
          onPressLine={onSelectLine ? pressLine : undefined}
          renderComment={renderComment}
          bleed={bleed}
        />
      ))}
    </View>
  );
}

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
