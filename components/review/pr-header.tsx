import { DIFFICULTY_LABEL } from '@/components/game/verdict-meta';
import { prNumber } from '@/components/queue/pr-row';
import { TitleText } from '@/components/common/title-text';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { GameCase } from '@/lib/game/types';
import { EyeOff, GitBranch, GitPullRequest } from 'lucide-react-native';
import { View } from 'react-native';

/** Repo, title, number, target branch and size. Nothing here hints at the outcome. */
export function PrHeader({ item }: { item: GameCase }) {
  const add = item.files.reduce((n, f) => n + f.add, 0);
  const del = item.files.reduce((n, f) => n + f.del, 0);
  const files = item.files.length;
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
        <Icon as={GitPullRequest} className="text-muted-foreground size-4" />
        <Text className="text-muted-foreground font-mono text-[13px]">{item.repo}</Text>
        <Text className="text-muted-foreground font-mono text-[13px]">{prNumber(item)}</Text>
      </View>
      <TitleText
        title={item.title}
        codeClassName="text-[17px]"
        role="heading"
        aria-level={1}
        className="font-sans-semibold text-xl leading-7 tracking-tight"
      />
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
        <Badge variant="info">
          <Text>{item.pr ? 'Open' : 'Commit'}</Text>
        </Badge>
        {item.pr ? (
          <View className="flex-row items-center gap-1">
            <Icon as={GitBranch} className="text-muted-foreground size-3.5" />
            <Text className="text-muted-foreground text-[13px]">
              into <Text className="bg-muted rounded px-1 font-mono text-xs">{item.pr.base}</Text>
            </Text>
          </View>
        ) : null}
        <Text className="font-mono text-[13px]">
          <Text className="text-diff-add-sign font-mono text-[13px]">+{add}</Text>{' '}
          <Text className="text-diff-del-sign font-mono text-[13px]">-{del}</Text>
        </Text>
        <Text className="text-muted-foreground text-[13px]">
          {files} {files === 1 ? 'file' : 'files'}
        </Text>
        <Badge variant="muted">
          <Text>{DIFFICULTY_LABEL[item.difficulty]}</Text>
        </Badge>
      </View>
      {item.hiddenFiles > 0 ? (
        <View className="flex-row items-center gap-1.5">
          <Icon as={EyeOff} className="text-muted-foreground size-3.5" />
          <Text className="text-muted-foreground text-xs">
            {item.hiddenFiles} test or doc {item.hiddenFiles === 1 ? 'file' : 'files'} in this change not shown
          </Text>
        </View>
      ) : null}
    </View>
  );
}
