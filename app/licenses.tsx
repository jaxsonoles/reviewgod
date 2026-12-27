import { ScreenErrorBoundary } from '@/components/common/error-view';
import { SubPage } from '@/components/shell/sub-page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Text } from '@/components/ui/text';
import licenses from '@/content/licenses.json';
import { CASES } from '@/lib/game/cases';
import { cn } from '@/lib/utils';
import { Linking, Platform, ScrollView, View } from 'react-native';

interface Licence {
  spdx: string;
  url: string;
  text: string;
  notice: string | null;
}

const LICENCES = Object.entries(licenses as Record<string, Licence>).sort(([a], [b]) => a.localeCompare(b));

/**
 * There is nothing to press in the text, so on web the box that scrolls it has to take the focus itself. The arrow
 * keys, Page Down and End then work in it. It is the first stop in the dialog, so it has the focus from the start.
 */
const LICENCE_TEXT =
  Platform.OS === 'web' ? { role: 'region' as const, 'aria-label': 'Licence text', tabIndex: 0 as const } : {};

export { ScreenErrorBoundary as ErrorBoundary };

export default function LicensesScreen() {
  return (
    <SubPage title="Licences" backLabel="You" backHref="/you">
      <Text className="text-muted-foreground text-[15px] leading-6">
        The code in each case is quoted from these projects under their open-source licences. Code is shown as excerpts of the original files, and each licence is reproduced in full.
      </Text>
      <View className="border-border overflow-hidden rounded-lg border">
        {LICENCES.map(([repo, lic], i) => {
          const count = CASES.filter((c) => c.repo === repo).length;
          return (
            <View key={repo} className={i > 0 ? 'border-border flex-row items-center gap-3 border-t px-4 py-3' : 'flex-row items-center gap-3 px-4 py-3'}>
              <View className="min-w-0 flex-1">
                <Text className="font-mono-medium text-[13px]" numberOfLines={1}>
                  {repo}
                </Text>
                <Text className="text-muted-foreground text-xs">
                  {lic.spdx} · {count} {count === 1 ? 'case' : 'cases'}
                </Text>
              </View>
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" accessibilityLabel={`View the ${repo} licence`}>
                    <Text>View</Text>
                  </Button>
                </DialogTrigger>
                {/* On web the dialog is in a box as high as itself, so there it is a part of the screen. */}
                <DialogContent className="web:max-h-[85vh] max-h-[85%] sm:max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>{repo}</DialogTitle>
                    <Text className="text-muted-foreground text-sm">{lic.spdx}</Text>
                  </DialogHeader>
                  <ScrollView
                    {...LICENCE_TEXT}
                    className={cn('border-border bg-muted web:min-h-16 max-h-[60vh] rounded-md border', FOCUS_RING_INSET)}
                    contentContainerClassName="gap-3 p-3">
                    {lic.notice && (
                      <View className="border-border gap-1 border-b pb-3">
                        <Text className="text-muted-foreground font-mono-medium text-[11px] uppercase tracking-wider">
                          Notice
                        </Text>
                        <Text className="font-mono text-xs leading-4.5" selectable>
                          {lic.notice.trimEnd()}
                        </Text>
                      </View>
                    )}
                    <Text className="font-mono text-xs leading-4.5" selectable>
                      {lic.text}
                    </Text>
                  </ScrollView>
                  <Button variant="ghost" onPress={() => Linking.openURL(lic.url).catch(() => {})}>
                    <Text>Open the original</Text>
                  </Button>
                </DialogContent>
              </Dialog>
            </View>
          );
        })}
      </View>
    </SubPage>
  );
}
