import { DIFFICULTY_LABEL } from '@/components/game/verdict-meta';
import { FOCUS_TARGET, type useMoveFocus } from '@/components/hooks/use-move-focus';
import { TitleText } from '@/components/common/title-text';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { GameCase } from '@/lib/game/types';
import { EyeOff, GitPullRequest } from 'lucide-react-native';
import { View } from 'react-native';

/**
 * Repo, title and size. Nothing here hints at the outcome: no number, because not every change had a pull
 * request, and no target branch, because every change that stood out on either one was a bug.
 */
export function PrHeader({ item, titleRef }: { item: GameCase; titleRef?: ReturnType<typeof useMoveFocus> }) {
  const add = item.files.reduce((n, f) => n + f.add, 0);
  const del = item.files.reduce((n, f) => n + f.del, 0);
  const files = item.files.length;
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
        <Icon as={GitPullRequest} className="text-muted-foreground size-4" />
        <Text className="text-muted-foreground font-mono text-[13px]">{item.repo}</Text>
      </View>
      <TitleText
        ref={titleRef}
        {...FOCUS_TARGET}
        title={item.title}
        codeClassName="text-[17px]"
        role="heading"
        aria-level={1}
        className="web:outline-none font-sans-semibold text-xl leading-7 tracking-tight"
      />
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
        <Badge variant="info">
          <Text>Open</Text>
        </Badge>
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
