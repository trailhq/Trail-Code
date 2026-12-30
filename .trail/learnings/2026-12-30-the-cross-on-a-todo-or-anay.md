---
title: "The cross on a todo or decision clears it from that tab alone, and settles nothing"
author: Anay
date: 2026-12-30
branch: feat/dismiss-todos-decisions
id: l-0c1b4415
scope: repo
status: active
src: agent
---

## Decided
Anay asked for a cross on each row that just clears it from the view. Claude read "the view" as the tab it is pressed on: the other tab, the list and whoever asked keep the item as it is. Opening a cleared item from the other tab brings it back.

In the code: cleared rows are kept in `decHidden` under their own ids (`clearedId`: `x-todos|…`, `x-decisions|…`) and filtered in `todosModel` and `decisionsModel`, after `collect`.

## Tried and ruled out
Reusing the ids that Done and Hide already keep (ruled out from reading the code, not tried). Those mean the item is settled: a GitHub review hidden that way also moves its todo to another group, and one your Claude dealt with leaves both tabs.

## Watch out
- There is no Undo and no list of cleared items. Todos had a Hide once and it was removed; ids it left behind (`td|…`) are ignored on purpose, and a test holds that.
- `claude plugin test` takes only a folder and runs every test file in it. To run one file, copy `plugin/` elsewhere and delete the other test files from the copy.
