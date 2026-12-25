import { changeNumber } from '@/components/game/change-number';
import { plural } from '@/components/game/dates';
import { DIFFICULTY_LABEL, TONE_TEXT, VERDICT } from '@/components/game/verdict-meta';
import { ScreenLink } from '@/components/common/screen-link';
import { plainTitle, TitleText } from '@/components/common/title-text';
import { Badge } from '@/components/ui/badge';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import type { Href } from 'expo-router';
import { ChevronRight, GitPullRequest } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View } from 'react-native';

interface PrRowProps {
  item: GameCase;
  review: Review | null;
  /** false for a review that earned nothing because the case was reviewed before: the row then shows no number */
  counted?: boolean;
  /** its review screen */
  href: Href;
  /** a quiet tag on the right for unreviewed rows, e.g. "Up next" */
  tag?: string;
  /** shown under the meta line, e.g. the category once reviewed */
  extra?: React.ReactNode;
  index?: number;
}

/** One pull request in a list. Before review it shows only what a reviewer would see. */
export function PrRow({ item, review, counted = true, href, tag, extra, index }: PrRowProps) {
  const verdict = review ? VERDICT[review.verdict] : null;
  const number = changeNumber(item, review);
  const files = item.files.length;
  const add = item.files.reduce((n, f) => n + f.add, 0);
  const del = item.files.reduce((n, f) => n + f.del, 0);
  const title = plainTitle(item.title).replace(/[.\s]+$/, '');
  const a11y = [
    index !== undefined ? `Pull request ${index}.` : '',
    `${number ? `${item.repo} ${number}` : item.repo}: ${title}.`,
    `${plural(add, 'addition')}, ${plural(del, 'deletion')}, ${DIFFICULTY_LABEL[item.difficulty]}.`,
    verdict ? `Reviewed: ${verdict.label}.` : 'Not reviewed yet.',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <ScreenLink
      href={href}
      push
      accessibilityLabel={a11y}
      className={cn(
        'border-border flex-row gap-3 border-b px-4 py-3.5',
        Platform.select({ web: 'hover:bg-muted/70' }),
        FOCUS_RING_INSET
      )}>
      <View className="pt-0.5">
        <Icon
          as={verdict ? verdict.icon : GitPullRequest}
          className={cn('size-[18px]', verdict ? TONE_TEXT[verdict.tone] : 'text-muted-foreground')}
        />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row gap-1.5">
          <Text className="text-muted-foreground shrink font-mono text-xs" numberOfLines={1}>
            {item.repo}
          </Text>
          {number ? <Text className="text-muted-foreground font-mono text-xs">{number}</Text> : null}
        </View>
        <TitleText title={item.title} className="font-sans-medium text-[15px] leading-5" numberOfLines={2} />
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
          <Text className="font-mono text-xs">
            <Text className="text-diff-add-sign font-mono text-xs">+{add}</Text>{' '}
            <Text className="text-diff-del-sign font-mono text-xs">-{del}</Text>
          </Text>
          <Text className="text-muted-foreground text-xs">
            {files} {files === 1 ? 'file' : 'files'}
          </Text>
          <Text className="text-muted-foreground text-xs">{DIFFICULTY_LABEL[item.difficulty]}</Text>
          {extra}
        </View>
      </View>
      <View className="items-end justify-center gap-1.5">
        {verdict ? (
          <Badge variant={verdict.tone}>
            <Text>{verdict.label}</Text>
          </Badge>
        ) : tag ? (
          <Badge variant="info">
            <Text>{tag}</Text>
          </Badge>
        ) : null}
        {review ? (
          <Text className="text-muted-foreground font-mono text-xs">{counted ? `${review.points} pts` : 'No points'}</Text>
        ) : (
          <Icon as={ChevronRight} className="text-muted-foreground size-4" />
        )}
      </View>
    </ScreenLink>
  );
}
