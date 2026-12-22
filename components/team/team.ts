import type { Verdict } from '@/lib/game/scoring';

/**
 * The made-up team. They are game flavour: nothing they say is about the real project,
 * its authors or its history. About says so.
 */
export type TeammateId = 'priya' | 'marcus' | 'lena';

export interface Teammate {
  id: TeammateId;
  name: string;
  initials: string;
  role: string;
}

export const TEAM: Record<TeammateId, Teammate> = {
  priya: { id: 'priya', name: 'Priya Nair', initials: 'PN', role: 'Staff engineer' },
  marcus: { id: 'marcus', name: 'Marcus Oduya', initials: 'MO', role: 'On-call lead' },
  lena: { id: 'lena', name: 'Lena Kowalski', initials: 'LK', role: 'Engineer, joined last year' },
};

export const TEAM_ORDER: TeammateId[] = ['priya', 'marcus', 'lena'];

type Line = readonly [TeammateId, string];

/** One short line after each verdict. Kind on a miss, never sarcastic. */
export const REACTIONS: Record<Verdict, readonly Line[]> = {
  caught: [
    ['priya', "That's exactly the line I'd have flagged. Nice read."],
    ['marcus', 'Good catch. Coffee is on me.'],
    ['lena', 'How did you see that so fast? Teach me.'],
    ['priya', "Clean find. Add a test idea to the comment and it's perfect."],
    ['marcus', 'Blocked on the right line. Quiet night for the pager.'],
    ['lena', 'I read that diff twice and walked right past it. Nice one.'],
    ['priya', "That's the review I hope to get on my own changes."],
    ['marcus', "Saw it, named it, moved on. That's the job."],
    ['lena', 'Adding this one to my list of things to look for.'],
  ],
  close: [
    ['priya', 'Close enough. The author would find it from your comment.'],
    ['marcus', 'Right neighbourhood. That counts in my book.'],
    ['lena', 'Not the exact line, but the instinct was spot on.'],
    ['priya', "Good instinct. Point at the exact line next time and it's airtight."],
    ['marcus', 'Near miss on the line, direct hit on the idea.'],
    ['lena', "Your comment would've started the right conversation."],
    ['priya', "Authors read around a comment. They would've got there."],
    ['marcus', "Not the exact line, but nobody's shipping that now."],
  ],
  'wrong-line': [
    ['priya', 'Right call to block. The trouble was a few lines away, though.'],
    ['marcus', 'You smelled something. Sometimes the smell moves.'],
    ['lena', "Blocking was right. I'd have looked in the same place."],
    ['priya', 'Your caution was right. The marked line is worth a look.'],
    ['marcus', "Half of reviewing isn't pressing approve. You won that half."],
    ['lena', 'Good gut, different line. Happens to me all the time.'],
    ['priya', "Worth reading where the values come from next time. That's often where it hides."],
    ['marcus', "It didn't ship on your watch. That's worth something."],
  ],
  'got-through': [
    ['priya', 'Happens to everyone. The fix is worth a slow read.'],
    ['marcus', "I've shipped worse. I'll take the pager tonight."],
    ['lena', "Honestly, I'd have approved it too."],
    ['priya', 'No blame here. Learn it once and it stays learned.'],
    ['marcus', 'Every on-call has a story like this. Now you have one.'],
    ['lena', "Quiet bugs are the hardest kind. You'll spot the next one."],
    ['priya', 'Read the lesson, then let it go. Tomorrow is a new queue.'],
    ['marcus', "Rolling back is one button. Don't sweat it."],
    ['lena', "It looked fine to me as well. Let's read what went wrong."],
  ],
  'clean-approve': [
    ['priya', 'Clean change, clean approve. Nothing to add.'],
    ['marcus', 'Approved without inventing problems. Underrated skill.'],
    ['lena', "I kept looking for a catch. There wasn't one."],
    ['priya', 'Good. Not every diff is a trap.'],
    ['marcus', "Ship it. That's the whole comment."],
    ['lena', 'Fast and right. Authors remember reviewers like that.'],
    ['priya', 'Knowing when to approve is half of reviewing.'],
    ['marcus', 'Calm and correct. My favourite kind of review.'],
  ],
  'false-alarm': [
    ['priya', 'Healthy suspicion. This one was fine, though.'],
    ['marcus', 'Better a question than an outage. Still, it was clean.'],
    ['lena', "I'd have wanted to ask about that line too."],
    ['priya', 'Fair thing to wonder. Before blocking, ask how sure you are.'],
    ['marcus', 'No harm done. A quick reply and it ships.'],
    ['lena', 'Careful is good. This time the change held up.'],
    ['priya', "When you're unsure, a question in the comment works too."],
    ['marcus', 'Cautious beats sorry most days. Today it was clean.'],
  ],
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable per review, so reopening an outcome shows the same line. */
export function reactionFor(verdict: Verdict, seed: string): { who: Teammate; text: string } {
  const lines = REACTIONS[verdict];
  const [id, text] = lines[hash(`${verdict}:${seed}`) % lines.length];
  return { who: TEAM[id], text };
}

/** Who answers when you ask for a hint on this case. */
export function hintGiver(caseId: string): Teammate {
  return TEAM[TEAM_ORDER[hash(caseId) % TEAM_ORDER.length]];
}
