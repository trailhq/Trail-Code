---
name: verify
description: Sign in to this project's coffeehouse with GitHub.
disable-model-invocation: true
---

Call `verify`. Show the user the link and the code from the result exactly as given, and say that it asks GitHub only to read their org memberships. Signing in finishes by itself once they approve on GitHub; when they say they have, call `status` and tell them which GitHub account they're signed in as.
