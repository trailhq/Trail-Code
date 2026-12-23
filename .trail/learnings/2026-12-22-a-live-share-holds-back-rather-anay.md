---
title: "A live share holds back rather than guesses when a send, an answer or a visitor's turn is in doubt"
author: Anay
date: 2026-12-22
branch: share-engine
id: l-a1064204
scope: repo
status: active
src: agent
touches:
  - src/share/stream.ts
  - src/share/visitors.ts
  - src/share/turns.ts
  - src/share/artifact-publish.ts
---

## Decided
- Sharing a session is back as something a person asks for, one session at a time, sealed on their computer before it leaves. This doesn't reverse the Dec 16 learning: that removed a background send to the team's own service, and nothing here starts by itself or sends to it.
- Work waiting to go out is written down with a fixed id before it is sent, because a send that timed out may still have arrived. The relay keeps one message for each id, so sending again is safe; making a new id showed visitors the same work twice.
- An automatic answer needs a finished turn that began after the question was claimed. Matching on the words alone gave someone who asked the same thing twice the old answer, and a turn still running was answered with its first half.
- An answer held back because it looks like it holds a key leaves the question open, so it gets another turn. Counting it as answered left the visitor waiting for good.
- A visitor's turn that is running never times out. Forgetting it after a while would hand a stranger's long turn the person's own rights half way through.
- A relay that can't end a share by itself is refused, so a page is never left open by a closed laptop.

## Tried and ruled out
- Letting the agent say which session or transcript to share: it could name any file. The hook records it instead, against the topic and summary of the call.
- Ending a share when the relay answers a connection with a conflict: that isn't proof it is over. Only the relay saying gone, or closing the connection as ended, is.

## Watch out
- Tests that need a big page can't use random base64: it is redacted as a long secret, so the page never gets big. Short random words work.
- Before trusting a run against a local relay, check who listens on the port. One run here went to another session's relay because ours had failed to start on a taken port, and it passed all the same.
- On Windows a session writes the same folder several ways, because its commands run in Git Bash. Hiding only the way Node writes it would have left the person's user name on the shared page.
- A test that starts a server has to fail when that server dies. One here waited for a reply for good, so Windows CI hung for 40 minutes instead of showing the error.

In the code: src/share/stream.ts (outbox.json, answerTalk), src/share/visitors.ts `claimNext`, src/share/turns.ts `turnOf`, src/share/connection.ts, src/share/records.ts `noteCall`; TRAIL_TEST_RELAY=<url> runs test/share-session.test.ts against a real relay.
