import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as React from 'react';

/** Commit titles mark code with backticks. Splits them into text and code parts. */
export function titleParts(title: string): { code: boolean; text: string }[] {
  const parts = title.split('`');
  // An odd count of backticks leaves one unmatched: treat the whole title as plain text.
  if (parts.length % 2 === 0) return [{ code: false, text: title }];
  return parts.map((text, i) => ({ code: i % 2 === 1, text })).filter((p) => p.text.length > 0);
}

/** The title as plain words, for accessibility labels and share text. */
export function plainTitle(title: string): string {
  return titleParts(title)
    .map((p) => p.text)
    .join('');
}

type TitleTextProps = React.ComponentProps<typeof Text> & {
  title: string;
  /** size class for the code spans, a touch smaller than the surrounding text */
  codeClassName?: string;
};

/** A pull request title with its `code` spans set in mono, like a real review tool. */
export function TitleText({ title, codeClassName = 'text-[13px]', ...props }: TitleTextProps) {
  return (
    <Text {...props}>
      {titleParts(title).map((p, i) =>
        p.code ? (
          <Text key={i} className={cn('bg-muted text-foreground rounded font-mono', codeClassName)}>
            {`\u00a0${p.text}\u00a0`}
          </Text>
        ) : (
          p.text
        )
      )}
    </Text>
  );
}
