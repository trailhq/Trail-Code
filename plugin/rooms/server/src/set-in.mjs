// What someone else wrote, as it is put before Claude: below the line that
// says whose it is, every line is set in by two spaces, so none of it reads as
// another message, another person or a line of Trail's own. Only for what
// Claude reads: what is stored, sent or shown in the pane stays as written.
//
// Pure.

const BREAKS = /\r\n?|[\n\v\f\x85\u2028\u2029]/g;
const inset = (text) => String(text ?? "").replace(BREAKS, "\n  ");
const line = (text) => String(text ?? "").replace(/[\s\x85]+/g, " ").trim();

// On the line that names who said it.
export const spoken = (who, text) => `${line(who)}: ${inset(String(text ?? "").trim())}`;
// Below that line. A first line that is indented keeps that, as code does.
export const quoted = (text) => `  ${inset(String(text ?? "").trimEnd())}`;

// Said once beside such text, so that the spaces go no further.
export const SET_IN = "Each message's text is set in by two spaces that aren't part of it: leave them out when you show it or pass it on.";
