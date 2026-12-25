import type { Verdict } from '@/lib/game/scoring';
import {
  CircleCheck,
  Crosshair,
  MessageSquareDashed,
  ShieldCheck,
  Siren,
  BellRing,
  type LucideIcon,
} from 'lucide-react-native';

export type Tone = 'good' | 'warn' | 'bad';

export interface VerdictMeta {
  tone: Tone;
  icon: LucideIcon;
  /** short status for lists and badges */
  label: string;
  /** the verdict moment headline */
  title: string;
  /** one dry line under the headline */
  line: string;
}

export const VERDICT: Record<Verdict, VerdictMeta> = {
  caught: {
    tone: 'good',
    icon: ShieldCheck,
    label: 'Caught',
    title: 'Caught it',
    line: 'You blocked the exact line that broke. In the real project it went in anyway. Here is what happened.',
  },
  close: {
    tone: 'good',
    icon: Crosshair,
    label: 'Close',
    title: 'Close enough to stop it',
    line: 'Not the exact line, but close enough that the author would have found the fault. Here is the real story.',
  },
  'wrong-line': {
    tone: 'warn',
    icon: MessageSquareDashed,
    label: 'Wrong line',
    title: 'Right call, wrong line',
    line: 'Blocking was correct, but your comment pointed somewhere else. The author would have fixed the wrong thing.',
  },
  'got-through': {
    tone: 'bad',
    icon: Siren,
    label: 'Got through',
    title: 'It got through',
    line: 'You approved a change that broke. Here is what happened next.',
  },
  'clean-approve': {
    tone: 'good',
    icon: CircleCheck,
    label: 'Approved clean',
    title: 'Approved clean',
    line: 'Nothing was wrong with this one, and you let it go. That is half of the job.',
  },
  'false-alarm': {
    tone: 'bad',
    icon: BellRing,
    label: 'False alarm',
    title: 'False alarm',
    line: 'This change was fine. Your block would have held up good work for nothing.',
  },
};

export const TONE_TEXT: Record<Tone, string> = { good: 'text-good', warn: 'text-warn', bad: 'text-bad' };
export const TONE_BG: Record<Tone, string> = {
  good: 'bg-good-subtle',
  warn: 'bg-warn-subtle',
  bad: 'bg-bad-subtle',
};
export const TONE_FILL: Record<Tone, string> = {
  good: 'bg-good-fill',
  warn: 'bg-warn-fill',
  bad: 'bg-bad-fill',
};

export const DIFFICULTY_LABEL = { 1: 'Easy', 2: 'Medium', 3: 'Hard' } as const;
