/** What the share tools tell the agent to tell its person: what goes out before a yes, and what went out after it. */
import type { Chosen } from './records.js';
import type { Snapshot } from './snapshot.js';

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

/** Who can open it, to start a sentence with. */
function whoOpens({ audience, people = [], workspace }: Chosen & { workspace?: string }): string {
  if (audience === 'team') return `${workspace ? `Members of ${workspace}` : "Members of the user's Trail workspace"} who can open this repo in Trail, signed in to Trail,`;
  if (audience === 'private') return `Only ${people.map((p) => `${p.name} (${p.email})`).join(', ')}, signed in to Trail,`;
  return 'Anyone with the link';
}

export function sharedText({ snapshot, link, name, hours, who = {} }: { snapshot: Shown; link: string; name: string; hours: number; who?: Chosen & { workspace?: string } }): string {
  const { said, left, files, published } = countOf(snapshot);
  return [
    `Shared. Visitors see the user as "${name}". The link: ${link}`,
    `The page shows ${said}${left.length ? `; left out: ${left.join(', ')}` : ''}. From here, what this session does goes to the page live, the artifacts it publishes included.`,
    published.length && `It also shows the artifacts this session published, as they were published, email addresses and paths in them included: ${published.join(', ')}.`,
    files.length && `It has steps on files from outside this repo (their names, not what they hold): ${files.join(', ')}. If that's more than the user meant, /trail:close-share takes it down.`,
    `${whoOpens(who)} can read the page and ask this session questions, which it answers by itself while it is open. The first time a visitor asks for a change, Claude Code asks the user whether to let them; the user can stop them at any time by saying so.`,
    who.audience === 'private' && 'Trail tells nobody: the user sends them the link. The user can add or remove people while it is open, by saying so.',
    `It closes by itself in ${plural(hours, 'hour')}. Close it any time with /trail:close-share.`,
    'Give the user the link exactly as it is, in a code block: what follows # is what opens it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function previewText({ snapshot, name, topic, hours, page, who = {} }: { snapshot: Shown; name: string; topic: string; hours: number; page: string | null; who?: Chosen }): string {
  const { said, left, files, published } = countOf(snapshot);
  return [
    'Nothing is shared yet. If the user says yes, this goes out:',
    `- A page showing this session as it is now: ${said} (what each did, and for a command, the command it ran and the start of what came back). ${whoOpens(who)} can open it.`,
    published.length && `- The artifacts it published: ${published.join(', ')}.`,
    left.length && `- Left out: ${left.join('; ')}.`,
    files.length && `- Files used from outside this repo: ${files.join(', ')}. The page says the steps on them were taken, not what the files hold, but anything Claude wrote about them stays. To leave those steps out, call again with drop_outside: true.`,
    `- ${whoOpens(who)} can ask this session questions. This session itself answers them, without asking the user each time, from everything it knows and not only the page. It uses no tool for them unless the user lets that visitor make changes. A yes to this is the yes to those answers.`,
    `- While it is open, everything this session does goes to the page, live, the user's own turns included: what is said, each step, and commands with the start of their output, with the same cleaning.`,
    `- The artifacts it publishes show on the page as they are, email addresses and paths in them included, until the share closes. One whose text looks like it holds a key isn't shown, and the user is told; pictures and videos can't be checked.`,
    `- The first time a visitor asks for something that needs a tool, Claude Code asks the user whether to let them make changes. After a yes, what they write runs as a turn here, word for word, with this session's own permission settings. Anything those settings ask about asks the user first. It lasts until the share closes or the user says to stop them.`,
    `- It is told to keep to ${topic}, and to leave out private learnings and other repos. That is an instruction to it, not a wall: if it knows something visitors must not learn, don't share this session.`,
    `- Visitors see each other's questions, and their messages stay in this session afterwards, marked as a stranger's words, not instructions.`,
    `- It closes by itself after ${plural(hours, 'hour')}, or when the user closes it: the page and the code stop working then.`,
    '',
    `Its first message, word for word: ${firstMessage({ name, topic })}`,
    page && `The page as it would look, on this computer only: ${page}\nGive the user that link and ask them to read it before they say yes: secrets are caught by pattern, and only they can tell what else they'd rather not show.`,
    '',
    'Show all of this to the user and ask once. Call again with confirm: true only after they say yes in a later message.',
  ]
    .filter((l) => typeof l === 'string')
    .join('\n');
}
