import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { useWindowDimensions, View } from 'react-native';
import { CHAR_WIDTH, CODE_FONT_SIZE, MAX_WRAP_INDENT_SHARE, wrappedIndentWidth } from './indent';
import type { Token, TokenKind } from './python-tokens';

export { CHAR_WIDTH, CODE_FONT_SIZE, wrappedIndentWidth };

const TOKEN_CLASS: Record<TokenKind, string> = {
  plain: '',
  keyword: 'text-syn-keyword',
  constant: 'text-syn-number',
  string: 'text-syn-string',
  number: 'text-syn-number',
  comment: 'text-syn-comment',
  function: 'text-syn-function',
  decorator: 'text-syn-decorator',
};

const TAB = '    ';

function leadingWidth(tokens: Token[]): { indent: number; rest: Token[] } {
  const first = tokens[0];
  if (!first || first.kind !== 'plain') return { indent: 0, rest: tokens };
  const m = /^[ \t]*/.exec(first.text)!;
  const indent = m[0].replace(/\t/g, TAB).length;
  const remainder = first.text.slice(m[0].length);
  const rest = remainder ? [{ kind: first.kind, text: remainder }, ...tokens.slice(1)] : tokens.slice(1);
  return { indent, rest };
}

/**
 * One line of highlighted code. With `wrap`, leading indentation becomes a spacer so
 * wrapped continuation lines hang under the first character of code, not at column 0.
 */
export const CodeText = React.memo(function CodeText({
  tokens,
  wrap,
  availableWidth,
}: {
  tokens: Token[];
  wrap: boolean;
  availableWidth?: number;
}) {
  // The indent spacer is in points, the code in scaled text: keep them together under big system text.
  const { width: windowWidth, fontScale: rawFontScale } = useWindowDimensions();
  const fontScale = Math.max(1, rawFontScale || 1);
  const spans = (list: Token[]) =>
    list.map((t, i) => (
      <Text key={i} className={cn('font-mono text-[13px] leading-5', TOKEN_CLASS[t.kind])}>
        {t.text.replace(/\t/g, TAB)}
      </Text>
    ));

  if (!wrap) {
    return (
      <Text className="font-mono text-foreground web:whitespace-pre text-[13px] leading-5">
        {tokens.length ? spans(tokens) : ' '}
      </Text>
    );
  }

  const { indent, rest } = leadingWidth(tokens);
  const spacerWidth = wrappedIndentWidth(indent, fontScale, availableWidth ?? windowWidth);
  return (
    <View className="min-w-0 flex-1 flex-row">
      <View style={{ width: spacerWidth, maxWidth: `${MAX_WRAP_INDENT_SHARE * 100}%` }} />
      <Text className="font-mono text-foreground web:whitespace-pre-wrap web:[overflow-wrap:anywhere] web:pl-[2ch] web:-indent-[2ch] min-w-0 flex-1 text-[13px] leading-5">
        {rest.length ? spans(rest) : ' '}
      </Text>
    </View>
  );
});
