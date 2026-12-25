import { EmptyState } from '@/components/common/empty-state';
import { ScreenErrorBoundary } from '@/components/common/error-view';
import { ListSkeleton } from '@/components/common/list-skeleton';
import { nextUnreviewed, pendingShiftIds } from '@/components/game/practice';
import { firstReviewMap, reviewHref, useShift } from '@/components/game/progress';
import { DIFFICULTY_LABEL } from '@/components/game/verdict-meta';
import { FilterMenu, type FilterOption } from '@/components/practice/filter-menu';
import { PrRow } from '@/components/queue/pr-row';
import { OnCallRow } from '@/components/oncall/oncall-card';
import { Page } from '@/components/shell/page';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { CASES, CATEGORY_LABELS } from '@/lib/game/cases';
import { useGame } from '@/lib/game/store';
import type { Category } from '@/lib/game/types';
import { router } from 'expo-router';
import { ArrowRight, SearchX } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

const ANY = 'any';

export { ScreenErrorBoundary as ErrorBoundary };

export default function PracticeScreen() {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const [status, setStatus] = React.useState(ANY);
  const [difficulty, setDifficulty] = React.useState(ANY);
  const [repo, setRepo] = React.useState(ANY);
  const [pickedCategory, setCategory] = React.useState(ANY);

  const shift = useShift();
  const pending = React.useMemo(() => pendingShiftIds(shift), [shift]);
  // A case that waits in today's shift counts as not reviewed here, in the rows and in the filters: what an older
  // review says would give the case away.
  const seen = React.useMemo(() => {
    const first = firstReviewMap(reviews);
    for (const id of pending) first.delete(id);
    return first;
  }, [reviews, pending]);
  const next = React.useMemo(() => nextUnreviewed(reviews, shift), [reviews, shift]);

  const repoOptions: FilterOption[] = React.useMemo(
    () => [{ value: ANY, label: 'All repositories' }, ...[...new Set(CASES.map((c) => c.repo))].sort().map((r) => ({ value: r, label: r }))],
    []
  );
  // Category is a spoiler, so only categories of cases you have already reviewed are offered.
  const categoryOptions: FilterOption[] = React.useMemo(() => {
    const cats = new Set<Category>();
    for (const c of CASES) if (seen.has(c.id) && c.category) cats.add(c.category);
    return [{ value: ANY, label: 'All categories' }, ...[...cats].sort().map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))];
  }, [seen]);
  // A category can leave the list while it is chosen: at midnight its last case can go into the new shift.
  const category = categoryOptions.some((o) => o.value === pickedCategory) ? pickedCategory : ANY;
  const reviewedCount = CASES.filter((c) => seen.has(c.id)).length;

  const list = CASES.filter((c) => {
    const reviewed = seen.has(c.id);
    if (status === 'open' && reviewed) return false;
    if (status === 'done' && !reviewed) return false;
    if (difficulty !== ANY && String(c.difficulty) !== difficulty) return false;
    if (repo !== ANY && c.repo !== repo) return false;
    if (category !== ANY && !(reviewed && c.category === category)) return false;
    return true;
  });

  const statusOptions: FilterOption[] = [
    { value: ANY, label: 'All' },
    { value: 'open', label: 'Not reviewed' },
    { value: 'done', label: 'Reviewed' },
  ];
  const difficultyOptions: FilterOption[] = [
    { value: ANY, label: 'Any difficulty' },
    ...([1, 2, 3] as const).map((d) => ({ value: String(d), label: DIFFICULTY_LABEL[d] })),
  ];
  const activeFilters = [
    status !== ANY && `Status: ${statusOptions.find((o) => o.value === status)?.label ?? status}`,
    difficulty !== ANY && `Difficulty: ${difficultyOptions.find((o) => o.value === difficulty)?.label ?? difficulty}`,
    repo !== ANY && `Repository: ${repo}`,
    category !== ANY && `Category: ${categoryOptions.find((o) => o.value === category)?.label ?? category}`,
  ].filter((x): x is string => Boolean(x));
  const filtered = activeFilters.length > 0;
  const clear = () => {
    setStatus(ANY);
    setDifficulty(ANY);
    setRepo(ANY);
    setCategory(ANY);
  };

  const nextButton = next ? (
    <Button onPress={() => router.push(reviewHref(next.id, 'practice'))} accessibilityLabel="Next unreviewed case">
      <Text>Next unreviewed</Text>
      <Icon as={ArrowRight} className="text-primary-foreground size-4" />
    </Button>
  ) : null;

  return (
    <Page
      title="Practice"
      subtitle={`Every case in the library. ${hydrated ? `${reviewedCount} of ${CASES.length} reviewed. ` : ''}Retries are for learning and earn nothing.`}
      aside={hydrated ? nextButton : undefined}>
      {!hydrated ? (
        <ListSkeleton rows={6} />
      ) : (
        <View className="gap-4">
          <OnCallRow />
          <View className="flex-row flex-wrap items-center gap-2">
            <FilterMenu label="Status" value={status} onChange={setStatus} options={statusOptions} />
            <FilterMenu label="Difficulty" value={difficulty} onChange={setDifficulty} options={difficultyOptions} />
            <FilterMenu label="Repository" value={repo} onChange={setRepo} options={repoOptions} />
            <FilterMenu
              label="Category"
              value={category}
              onChange={setCategory}
              options={categoryOptions}
              note="Only for cases you have reviewed, so it never spoils one."
            />
            {filtered ? (
              <Button variant="ghost" size="sm" onPress={clear}>
                <Text className="text-muted-foreground">Clear</Text>
              </Button>
            ) : null}
          </View>

          <Text className="text-muted-foreground text-xs">
            {filtered ? `${list.length} of ${CASES.length} cases` : `${CASES.length} cases`}
          </Text>

          {list.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={CASES.length === 0 ? 'The library is empty' : 'No cases match'}
              body={
                CASES.length === 0
                  ? 'Cases arrive with content updates.'
                  : activeFilters.length > 0
                    ? `Active filters: ${activeFilters.join(', ')}. Try changing one, or clear them all.`
                    : 'Try a different filter, or clear them all.'
              }
              action={
                filtered ? (
                  <Button variant="outline" onPress={clear}>
                    <Text>Clear filters</Text>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <View className="border-border overflow-hidden rounded-lg border border-b-0">
              {list.map((c) => {
                const r = seen.get(c.id) ?? null;
                const inShift = pending.has(c.id);
                const pos = shift.entries.findIndex((e) => e.case.id === c.id) + 1;
                return (
                  <PrRow
                    key={c.id}
                    item={c}
                    review={r}
                    tag={inShift ? 'In today’s shift' : undefined}
                    extra={
                      r && c.category ? (
                        <Text className="text-muted-foreground text-xs">{CATEGORY_LABELS[c.category]}</Text>
                      ) : undefined
                    }
                    href={inShift ? reviewHref(c.id, 'shift', { pos }) : reviewHref(c.id, 'practice')}
                  />
                );
              })}
            </View>
          )}
        </View>
      )}
    </Page>
  );
}
