import { ScreenErrorBoundary } from '@/components/common/error-view';
import { pct, Stat, StatGroup } from '@/components/common/stat';
import { platformName } from '@/components/common/platform-name';
import { firstReviewMap } from '@/components/game/progress';
import { RankLine } from '@/components/queue/rank-line';
import { Page, SectionTitle } from '@/components/shell/page';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { CategoryAccuracy } from '@/components/you/category-accuracy';
import { CommendationList } from '@/components/you/commendation-list';
import { LinkRow } from '@/components/you/link-row';
import { SettingsPanel } from '@/components/you/settings-panel';
import { CASES } from '@/lib/game/cases';
import { commendations } from '@/lib/game/commendations';
import { dayKey } from '@/lib/game/daily';
import { stats } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import { APP_VERSION, problemIssueUrl } from '@/lib/report';
import { router } from 'expo-router';
import { Bug, FileText, GraduationCap, Info } from 'lucide-react-native';
import * as React from 'react';
import { Linking, View } from 'react-native';

export { ScreenErrorBoundary as ErrorBoundary };

export default function YouScreen() {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const packs = useGame((s) => s.packs);
  const dates = useGame((s) => s.earned);
  const st = React.useMemo(() => stats(reviews, dayKey(), CASES, { packs }), [reviews, packs]);
  const medals = React.useMemo(() => commendations(reviews, CASES, { packs, earned: dates }), [reviews, packs, dates]);
  const earned = medals.filter((m) => m.earnedAt !== null).length;

  // False alarm rate: of the clean changes you have seen, how many you blocked.
  const falseAlarmRate = React.useMemo(() => {
    let clean = 0;
    let blocked = 0;
    for (const r of firstReviewMap(reviews).values()) {
      if (r.verdict === 'clean-approve' || r.verdict === 'false-alarm') clean += 1;
      if (r.verdict === 'false-alarm') blocked += 1;
    }
    return clean ? blocked / clean : null;
  }, [reviews]);

  return (
    <Page title="Performance review" subtitle="Your record so far. First attempts and shift reviews count, practice retries do not." width="narrow">
      <View className="gap-10">
        {hydrated ? (
          <View className="gap-5">
            <RankLine points={st.totalPoints} />
            <View className="gap-2">
              <StatGroup>
                <Stat label="Catch rate" value={pct(st.catchRate)} empty="No bugs seen yet" note="bugs stopped" />
                <Stat label="False alarms" value={pct(falseAlarmRate)} empty="No clean ones yet" note="clean changes blocked" />
              </StatGroup>
              <StatGroup>
                <Stat label="Uptime" value={pct(st.uptime)} empty="No reviews yet" note="no incident" />
                <Stat label="Reviewed" value={String(st.reviewed)} note={`best streak ${st.bestStreak}`} />
              </StatGroup>
            </View>
          </View>
        ) : (
          <View className="gap-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-2 w-full" />
            <Skeleton className="h-36 w-full" />
          </View>
        )}

        <View>
          <SectionTitle
            aside={
              hydrated ? (
                <Text className="text-muted-foreground font-mono text-xs">
                  {earned} of {medals.length}
                </Text>
              ) : undefined
            }>
            Commendations
          </SectionTitle>
          {hydrated ? <CommendationList items={medals} /> : <Skeleton className="h-40 w-full" />}
        </View>

        <View>
          <SectionTitle>Accuracy by category</SectionTitle>
          {hydrated ? <CategoryAccuracy rows={st.byCategory} /> : <Skeleton className="h-24 w-full" />}
        </View>

        <View>
          <SectionTitle>Settings</SectionTitle>
          <SettingsPanel />
        </View>

        <View>
          <SectionTitle>About</SectionTitle>
          <View className="border-border overflow-hidden rounded-lg border">
            <LinkRow first icon={GraduationCap} title="Replay the tutorial" note="One guided review. Nothing in it is saved or scored" onPress={() => router.push('/tutorial')} />
            <LinkRow icon={Info} title="How cases are made" note="Where the changes come from and what is real" onPress={() => router.push('/about')} />
            <LinkRow icon={FileText} title="Licences" note="The open-source licences of every project shown" onPress={() => router.push('/licenses')} />
            <LinkRow
              icon={Bug}
              title="Report a problem"
              note="Opens a new public issue on GitHub in your browser"
              onPress={() => Linking.openURL(problemIssueUrl(platformName())).catch(() => {})}
            />
          </View>
          <Text className="text-muted-foreground pt-2 text-xs">Version {APP_VERSION}</Text>
        </View>
      </View>
    </Page>
  );
}
