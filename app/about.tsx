import { ScreenErrorBoundary } from '@/components/common/error-view';
import { Prose, Section } from '@/components/outcome/sections';
import { SubPage } from '@/components/shell/sub-page';
import { TEAM, TEAM_ORDER } from '@/components/team/team';
import { Text } from '@/components/ui/text';
import { CASES } from '@/lib/game/cases';
import { View } from 'react-native';

const REAL = ['The code and the diffs', 'Merge, revert and fix dates', 'How long each bug went unfixed', 'Quotes from fix commits', 'Links to commits and issues'];
const GAME = ['Shifts, on call and the queue', 'The pager and incidents', 'Your teammates', 'Uptime, streaks and commendations', 'Points and ranks'];

export { ScreenErrorBoundary as ErrorBoundary };

export default function AboutScreen() {
  const repos = new Set(CASES.map((c) => c.repo)).size;
  return (
    <SubPage title="How cases are made" backLabel="You" backHref="/you">
      <Section title="Real changes">
        <Prose>
          {`Every pull request here is a real commit from an open-source Python project. There are ${CASES.length} cases from ${repos} projects right now, and more arrive with updates.`}
        </Prose>
        <Prose>
          Bug cases are changes that were later reverted or fixed because they broke something, and the fix says what went wrong. Clean cases are changes that were still on the project's main branch when we last checked the repository. Each one shows that date.
        </Prose>
      </Section>
      <Section title="Checked by hand, then by a script">
        <Prose>
          A person picked each case, wrote the description, the hint and the explanation, and pointed at the lines at fault. A build script then fetched the code, dates and commit messages from the real repositories and rejected any case that did not match them.
        </Prose>
      </Section>
      <Section title="What is real, what is the game">
        <View className="border-border flex-row overflow-hidden rounded-lg border">
          <List title="Real history" items={REAL} />
          <View className="bg-border w-px" />
          <List title="Game flavour" items={GAME} />
        </View>
        <Prose>
          The flavour is invented so the game has stakes. The history is real. No real project was ever paged because of a review you made here.
        </Prose>
      </Section>
      <Section title="The team is made up">
        <Prose>
          {`${TEAM_ORDER.map((id) => TEAM[id].name).join(', ').replace(/, ([^,]*)$/, ' and $1')} are invented. They give hints and react to your reviews so the game feels like a team, but they are not real people and they never speak for the real projects. Anything they say is about your review, not about what happened in the project.`}
        </Prose>
      </Section>
      <Section title="People">
        <Prose>
          We never show who wrote a change. These are skilled people, and everyone ships bugs. The point is the pattern, not the person.
        </Prose>
      </Section>
      <Section title="Privacy">
        <Prose>Works offline. No account, no server, no tracking. Your progress stays on this device.</Prose>
      </Section>
    </SubPage>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <View className="flex-1 gap-2 px-4 py-3.5">
      <Text className="font-sans-semibold text-sm">{title}</Text>
      {items.map((i) => (
        <Text key={i} className="text-muted-foreground text-[13px] leading-5">
          {i}
        </Text>
      ))}
    </View>
  );
}
