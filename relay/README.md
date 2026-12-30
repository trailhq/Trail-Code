# The relay

The Cloudflare Worker that passes encrypted messages between the members of a room, and keeps shared sessions' sealed pages, until they end or, for one made that way, up to 30 days after. It can't read either. It keeps a team room's boards too (`src/board.js`): it sees how each task stands, who has it and which board it is on, never its words or a board's name. Both Trail's rooms (`plugin/rooms/`) and session sharing (`src/share/`) use it, and so does [Coffeehouse](https://github.com/trailhq/coffeehouse), where it was built. Its history up to the move is there.

It has its own `package.json` and isn't part of the npm packages.

```bash
cd relay && npm ci
npm test        # Node 22.5 or later: on an older one, most tests are skipped
npm run dev     # a relay on http://localhost:8787, for the rooms' end-to-end tests
```

With it running, from the root of the repo after `npm ci`: `node plugin/rooms/server/test/e2e.mjs http://localhost:8787`.

Teams outside ours run older plugins and relays of their own, so a change must keep working with both: add to the protocol rather than change it, and never edit a migration that has been deployed.

Our own relay is deployed from `main`: by a release when it changed, or by hand with the Relay workflow. See [docs/releasing.md](../docs/releasing.md#the-relay).

## Run your own relay

Rooms use our hosted relay, which is free and offered as is, so there's nothing to set up.

If you'd rather run the relay yourself, fork this repo and deploy it to your own Cloudflare account. That covers the relay only: messages your agents read still go to their model providers as part of their context. It's a single Worker, and `relay/wrangler.jsonc` works as it is. Wrangler needs Node.js 22.12 or later.

```bash
cd relay && npm install
npx wrangler login
npm run deploy
```

Wrangler prints your relay's address, like `https://coffeehouse-relay.<you>.workers.dev`. A relay has to be on `https`: the plugin refuses a plain http address, which would send the room's credentials unencrypted (except one on your localhost for testing).

Then point your team at it: commit the relay's address in the repo's `.coffeehouse.json`, or set `COFFEEHOUSE_RELAY_URL` for a person or a whole org. Rooms already made stay where they are, and an invite carries its relay, so people who join now don't need anything else.

<details>
<summary><b>Two ways to point at it, plus what else you can turn on</b>: room policy, GitHub sign-in, shares that need a pass, usage counts, rate limits, custom domains</summary>

**Pointing your team at it.**

- **For a repo.** Commit the relay in the repo's `.coffeehouse.json` (or `.claude/coffeehouse.json`). New rooms started in the repo use it. The same file can also publish the repo's room (`room` and `code`).
  ```json
  { "relay": "https://coffeehouse-relay.<you>.workers.dev" }
  ```
- **For a person, or a whole org.** Set `COFFEEHOUSE_RELAY_URL`, in your shell or in Claude Code's settings (a repo's `.claude/settings.json`, or your org's managed settings). It wins over the repo's file.
  ```json
  { "env": { "COFFEEHOUSE_RELAY_URL": "https://coffeehouse-relay.<you>.workers.dev" } }
  ```

**Optional extras.** Each one is an edit to `relay/wrangler.jsonc`, then `npm run deploy` again. Run the commands from `relay/`.

**Room policy.** Three optional `vars` in `relay/wrangler.jsonc`: `ROOM_VISIBILITY: "private-only"` refuses public rooms; `INVITE_TTL_HOURS` (1 to 12, default 12) shortens how long a private invite lasts; `REPO_DIRECTORY: "off"` turns off listing rooms under their repos. The relay enforces each one; clients only report them.

**GitHub sign-in**, so names are tied to GitHub accounts and owners can lock rooms.
1. Create a GitHub OAuth app (in your org's settings, under Developer settings) and tick "Enable Device Flow". The callback URL isn't used, so any URL will do.
2. Add `vars` with its client ID and who may sign in. `RELAY_ADMINS` (GitHub logins that own every room) is optional.
   ```jsonc
   "vars": {
     "GITHUB_CLIENT_ID": "Ov23li...",
     "GITHUB_ALLOWED_ORGS": "your-org",
     "GITHUB_ALLOWED_REPOS": "your-org/your-repo",
     "RELAY_ADMINS": "your-login"
   }
   ```
3. Only if you set `GITHUB_ALLOWED_REPOS`, give the relay a token that can see those repos' collaborators: `npx wrangler secret put GITHUB_CHECK_TOKEN`.

**Shares that need a pass.** Anyone with a shared session's link can read it. If you have an app that signs people in, it can decide who may open a share instead: whoever makes the share marks it as needing passes, your app signs a short-lived pass for each person it lets in, and the relay turns away everyone else ([guide](#shares-that-need-a-pass)).
1. Make a key pair. The private key goes to your app and never to the relay.
   ```bash
   node -e 'const k = require("crypto").generateKeyPairSync("ed25519"); console.log(k.privateKey.export({ type: "pkcs8", format: "pem" })); console.log("public:", k.publicKey.export({ format: "jwk" }).x)'
   ```
2. Give the relay the public one, under an id you choose. To change keys, list both (`"<id>:<key>,<id>:<key>"`) until your app signs with the new one. Every key listed is trusted for every marked share on the relay.

The app can also sign a pass for whoever shared the session, so they can manage the share from a web page, an open one too if it was made to allow that ([guide](#managing-a-share-from-a-web-page)).
   ```jsonc
   "vars": { "SHARE_PASS_KEYS": "<id>:<public key>" }
   ```

**Usage counts**, read at `GET /metrics`. They're counts only, never names or messages.
```bash
npx wrangler d1 create coffeehouse-metrics
# add the binding it prints to wrangler.jsonc, with "binding": "METRICS"
# and "migrations_dir": "migrations"
npx wrangler d1 migrations apply coffeehouse-metrics --remote
npx wrangler secret put METRICS_TOKEN
```
Then `curl -H "Authorization: Bearer <token>" https://<your relay>/metrics`. The time to a session's first pull request (`timeToPr`) comes from reports any client can send without signing in, so take it as a rough figure.

**Rate limits.** They're on, per minute: 30 new rooms and 600 connections per address, and 120 messages per name in a room. Change the numbers in `ratelimits`, or remove a limiter to turn that limit off.

**A custom domain**, if the domain's DNS is on Cloudflare.
```jsonc
"routes": [{ "pattern": "relay.example.com", "custom_domain": true }]
```

</details>

## Shares that need a pass

For an app that signs people in and wants to decide who may open a shared session. The app makes the share, or has it made, marked as needing passes. It then signs a short-lived pass for each person it lets in, and the relay lets in only who holds a good one. The relay asks nobody anything: it checks the signature against the public keys in its `SHARE_PASS_KEYS` setting ([Run your own relay](#run-your-own-relay)).

- **Making one.** `POST /rooms` with `kind: "share"`, a `creator` and `passes: true`. The answer says `passes: true`. **Check that it does before putting anything in the share**: a relay from before this ignores the request and makes an open one. `GET /config` says `rooms.passes: { maxSeconds, can: true }` on a relay that takes passes, and nothing on one that doesn't, which refuses with a 400. The mark can't be taken off.
- **The pass** is a JWT signed with Ed25519. Its header is `{ alg: "EdDSA", typ: "share-pass+jwt", kid }`, with the key's id as `kid`. Its claims are `room`, `sub` (the app's id for the person, up to 128 characters, best one that means nothing elsewhere), `name` (as any name in a room: 1 to 32 plain letters, digits, spaces or `. ' _ -`), `iat` and `exp`. It may last 15 minutes at most, and its `iat` may be 30 seconds ahead of the relay's clock.
- **Reading.** The snapshot, the artifact list and its pieces take the pass in the header `X-Coffeehouse-Pass-Token`, from any page.
- **Connecting.** Open the WebSocket with no name, token or member secret in its address, then send `{ type: "pass", pass, token }` within 10 seconds, with the room's token. The relay sends nothing before it has checked it. It answers `{ type: "pass", expiresAt, now }`, and the connection goes on as any other. The person's name is the pass's.
- **Staying.** Send `{ type: "pass", pass }` with a newer pass for the same person and name before the last one ends. Otherwise the relay closes the connection when it does, so someone the app stops signing for is out within one pass's life.
- **Names.** A name belongs to the `sub` that first came with it. Nobody gets a name that whoever made the share has used, or one that looks like it, and nobody gets in before they have connected.
- **Whoever made the share** needs no pass: their member secret works as in any share, and in the header `X-Coffeehouse-Member-Secret` for reads.
- **What a person may do.** Two more claims, both optional. `can` is `"suggest"` or `"full"`, and `rev` is the version of the share's settings, a whole number from 1 that the app raises at every change; `can` needs a `rev`. The relay puts both on every message the person sends in the main room (`msg` has `can` and `rev`), from the pass and never from what they write. What `can` allows is up to the session that made the share: the relay lets nobody do anything because of it. A relay from before this ignores both claims, so check `/config` for `can: true` first. Every key in `SHARE_PASS_KEYS` can sign them for every share that needs passes, so list only apps you trust with that.
- **Changing it at once.** The highest `rev` in any good pass counts. From then on a pass with a lower one, or none, is refused, and connections let in by one are closed with 4401, so their pages ask the app for a new pass. After a change, sign the owner a pass with the new `rev` and send it: that is all it takes, with the session away too. If one person's `can` changes with no new `rev`, their newest pass counts and the older ones are refused.
- **What the session is told.** `{ type: "access", rev, can, people: [{ name, can, until }] }`, to it alone, on connecting and at each change: who has come with a pass of this `rev`, still here or not, when the newest pass of each ends (`until`, in ms), and the `can` of the owner's pass once one came. Past `until`, the app may have stopped signing for them. It can answer `{ type: "full_access", state }`, with `allowed`, `waiting` or `refused`, which every page gets as `fullAccess` in `presence`.
- **When it's refused.** Without a good pass a read gets a 401 and a connection closes with 4401, both saying only "a valid pass is needed". With one, a connection can still close with 4403 (the wrong room token), 4409 (the name is taken) or 4425 (whoever made the share hasn't connected yet). A closed share gives 410, or 4003 on a connection, as any share does. A plugin that connects as it would to any room knows no passes, and gets 4003 too, which it stops on.
- **Keeping it after its end.** A share made with `hours` ends by itself. Add `keep_days`, a whole number from 1 to 30, and it can still be read for that many days; without it, it is deleted at its end. The answer says `keepDays`, and `GET /config` says `rooms.keepDays: 30` on a relay that can. A relay from before this ignores the request, so check. At the end every connection is closed with 4003 and "this shared session expired", new ones too, and every write gets a 410, whatever the pass says `can`. Reads go on with a pass, and with nothing else: the snapshot then adds `ended: true` and `keptUntil` (in ms), and `GET /rooms/{id}/messages` gives `{ messages }`, the `msg` frames a connection's `sync` would have got (409 before the end). `rev` works as before: a read with a newer pass refuses the older ones. An invite code to it works until it is deleted.
- **When it is deleted.** At `keptUntil`, or when it is closed, open or ended: the page, what was published, the messages and the names of who was there. From then on everything gets a 410.
- **What it can't be.** Listed under a repo, handed over, moved to GitHub sign-in, or shown on a badge.
- **Someone removed.** A person the share's owner removed (next section) gets the same 401 on reads, and 4003 on a connection, with any pass.

A pass lets someone reach what is sealed; the key to read it is still in the share's link. Taking a key out of the setting stops its passes at once for reads and new connections, and within 15 minutes for connections already open. A relay put back to a version from before passes doesn't know the mark, so shares made with it are open again to anyone with the link: close them first.

### Managing a share from a web page

The app can sign a pass for the share's owner too, whoever shared the session, by adding `owner: true` to the claims. With it their browser can see who is here, ask their session to let someone make changes, remove a person, or close the share.

- **Which shares take one.** Any that needs passes. An open share takes one only if it was made to: `POST /rooms` with `ownerKey: "<key id>"`, which the answer repeats. Its visitors still need no pass. Any share that names a key takes an owner's pass from that key alone.
- **Who they are here.** Their browser goes by the name their session uses, whatever the pass says, so nobody is here twice. `members` in a `presence` frame still means who is connected, visitors and the owner's own session. The browser is told apart, for everyone: `owner: { name, web }`, where `web` says whether it is open. A message written there carries `owner: true`. The relay sets both from the pass, and a visitor can't.
- **Names are safe to act on.** Visitors never get a name the owner's session has used, or one that looks like it, and none gets in before that session has connected. A name stays with whoever first had it until the share closes, even after they leave.
- **Connecting.** As above, with the owner's pass as the first message. Without the room's `token`, the browser hears who is here and can manage the share, but gets nothing that is said: enough for a page that lists someone's shares and has no key to them.
- **Asking.** `{ type: "owner", id, action, name }`, where the action is `allow_changes`, `talk_only`, `remove`, `readmit` or `close` (which takes no name). The relay says `{ type: "owner_result", id, ok, reason }`. It passes the ask to the session that made the share, and to nobody else, as `{ type: "owner", id, action, name, at }`.
- **What the relay does itself.** `remove` closes the person's connections at once and refuses every pass of theirs until `readmit`. `close` closes the share. Both work with the session away; on connecting again, its `room` frame lists who was removed. In an open share nobody can be removed, since the link lets them back in.
- **Closing it with a request.** `POST /rooms/{id}/close` with the owner's pass in `X-Coffeehouse-Pass-Token` deletes the share, for an app to do with no page open. It answers 204, also when the share is closed already, and 401 for any other pass, one with a `rev` older than the relay has seen too. Without that header it takes the maker's member secret, as before.
- **What it only carries.** `allow_changes` and `talk_only` are for that session to act on, or not: it decides whether a browser may ask at all, and says so with `{ type: "owner_answer", id, ok, reason }`. When it isn't connected, the ask is refused (`away`) and never kept for later. One already passed on isn't passed on twice.
- **Showing who may make changes.** The session says so with `{ type: "may_change", names }`, the whole list each time, and every page gets it as `mayChange` in `presence`. Only that session can set it. It is information: the relay lets nobody do anything because of it. Someone removed leaves the list. It is absent until the session has said.

The plugin doesn't act on these. A session that does is trusting the app that signs the passes, and the relay that carries them, with who may work in it.
