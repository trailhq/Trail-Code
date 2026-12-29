/** What the share tools tell the agent to tell its person: what goes out before a yes, and what went out after it. */
import type { Snapshot } from './snapshot.js';
import { ANSWERS_AN_HOUR } from './limit.js';

export const firstMessage = ({ name, topic }: { name: string; topic: string }): string => `${name} invited you to collaborate on ${topic}.`;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
type Shown = Pick<Snapshot, 'entries' | 'removed' | 'outside'>;

function countOf({ entries, removed, outside }: Shown) {
  const said = entries.filter((e) => e.kind !== 'tool').length;
  return {
    said: `${plural(said, 'message')} and ${plural(entries.length - said, 'step')}`,
    left: [
      removed.context && `${plural(removed.context, 'piece')} of hidden context (CLAUDE.md, reminders, hook output, learnings, skill text)`,
      removed.secrets && `${plural(removed.secrets, 'thing')} that looked like a secret, shown as [removed] (most keys and passwords are caught, not every shape)`,
      removed.coffeehouse && `${plural(removed.coffeehouse, 'step')} that made the share, or codes`,
    ].filter(Boolean),
    files: [...new Set(outside.map((o) => o.path))],
    published: [...new Map(entries.flatMap((e) => (e.artifact ? [[e.artifact.id, e.artifact.title]] : []))).values()],
  };
}

/** What visitors get, in the words both texts use. */
const ASKING = `Whoever is let in can read it and write to this session, which answers in words by itself, on the user's Claude plan, from all it knows and not only what the page shows, ${ANSWERS_AN_HOUR} times an hour at most. With "Can suggest", a change they ask for waits for the user's yes in Claude Code. With "Full access" it is made at once with this session's tools: files in the repo with no question, a file anywhere else only on the user's yes, and all else by this session's own permission mode.`;

/** What becomes of it once its time is up. */
const AFTER = 'After its time is up nobody can write there, but whoever is let in can still read it for 30 days, unless the user stops sharing it on its page.';
/** Its relay's storage can be put back to an earlier moment for that long. */
const COPIES = 'Encrypted recovery copies can take up to 30 more days to clear.';

export function sharedText({ snapshot, link, name, hours, account }: { snapshot: Shown; link: string; name: string; hours: number; account?: string }): string {
  const { said, left, files, published } = countOf(snapshot);
  return [
    `Shared, and private: only the user can open it, until they pick who else can on its page and press "Save and copy link". The link: ${link}`,
    `Trail opens the page in the user's browser where there is one; elsewhere they open the link themselves. They sign in there${account ? ` as ${account}` : ' with the Trail account this computer uses'}. Others see them as "${name}".`,
    `The page shows ${said}${left.length ? `; left out: ${left.join(', ')}` : ''}. From here, what this session does goes to the page live, the artifacts it publishes included; while a message this session couldn't answer waits for the user, a turn at a time, when it ends. A turn of the user's about a visitor (it reads or answers what they wrote, or the user names them) is left off, and so is talk right after it, or right after a message the session couldn't answer.`,
    published.length && `It also shows the artifacts this session published, as they were published, email addresses and paths in them included: ${published.join(', ')}.`,
    files.length && `It has steps on files from outside this repo (their names, not what they hold): ${files.join(', ')}. If that's more than the user meant, /trail:close-share takes it down.`,
    ASKING,
    'Who is let in, and what each may do, is set on the page and nowhere else: not by you, and not from this session. Trail tells nobody, so the user sends them the link.',
    `It closes by itself in ${plural(hours, 'hour')}. ${AFTER} /trail:close-share closes it for everyone at once, any time, and deletes it. ${COPIES}`,
    'Give the user the link exactly as it is, in a code block: what follows # is what opens it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function previewText({ snapshot, name, topic, hours, page }: { snapshot: Shown; name: string; topic: string; hours: number; page: string | null }): string {
  const { said, left, files, published } = countOf(snapshot);
  return [
    'Nothing is shared yet. If the user says yes, this goes out:',
    `- A page showing this session as it is now: ${said} (what each did, and for a command, the command it ran and the start of what came back). It is private: only the user can open it, until they pick who else can on its page.`,
    published.length && `- The artifacts it published: ${published.join(', ')}.`,
    left.length && `- Left out: ${left.join('; ')}.`,
    files.length && `- Files used from outside this repo: ${files.join(', ')}. The page says the steps on them were taken, not what the files hold, but anything Claude wrote about them stays. To leave those steps out, call again with drop_outside: true.`,
    `- ${ASKING} Keys and addresses are taken out of its answers.`,
    `- While it is open, everything this session does goes to the page, live, the user's own turns included: what is said, each step, and commands with the start of their output, with the same cleaning. A turn of the user's about a visitor is left off (it reads or answers what they wrote, or the user names them in it), and so is talk right after it, or right after a visitor's message the session couldn't answer; while one waits for the user, a turn goes when it ends.`,
    `- The artifacts it publishes show on the page as they are, email addresses and paths in them included, until the share closes. One whose text looks like it holds a key isn't shown, and the user is told; pictures and videos can't be checked.`,
    `- Visitors see each other's messages.`,
    `- It closes by itself after ${plural(hours, 'hour')}, or when the user closes it, which closes it for everyone at once and deletes it. ${AFTER} ${COPIES}`,
    '',
    `Its first message, word for word: ${firstMessage({ name, topic })}`,
    page && `The page as it would look, on this computer only: ${page}\nGive the user that link and ask them to read it before they say yes: secrets are caught by pattern, and only they can tell what else they'd rather not show.`,
    '',
    'Show all of this to the user and ask once. Call again with confirm: true only after they say yes in a later message.',
  ]
    .filter((l) => typeof l === 'string')
    .join('\n');
}
