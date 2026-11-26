# FPL availability history

Point-in-time records of what the public Fantasy Premier League API reported about each player's
availability. FPL publishes only the current state, so a history exists only if it is saved at the time.

This repository holds public FPL data. It is not affiliated with the Premier League or Fantasy Premier League.

## Files

`captures/{season}/gw{next gameweek}/{UTC time}.json.gz`

| Field | Meaning |
|---|---|
| `capturedAt` | collector's clock, UTC |
| `serverDate` | FPL's HTTP `Date` header (null for imported files) |
| `label`, `reasons` | why it was stored: `first`, `changed`, `interval`, `deadline-window`, `pre-kickoff`, `manual`, `import` |
| `source` | URLs and SHA-256 of the raw responses |
| `currentEvent`, `nextEvent`, `nextDeadline` | gameweek context at capture time |
| `players[]` | `id` (stable within a season), `code` (stable across seasons), team, position, `status`, both chance-of-playing fields, news, news time, selectability, scout risks |
| `fixtures[]` | ids, gameweek, kickoff, teams, started / finished flags |
| `missingFields` | fields FPL did not send (stored as null) |

## How to read it

- A capture says what FPL reported **at that moment**. It says nothing about later.
- A **deadline status** is the last capture before a deadline: `deadline` if at most 3 hours old, `early` if at most 24, otherwise none.
- A **pre-match status** must come from a capture taken before that kickoff.
- **Line-ups are not recorded.** Who started is only known after a match.
- Doubtful players, absent players, missing captures and gameweeks other than the current or next are **unknown**. Unknown is never counted as available.
- `status: a` means FPL reported the player available. It is not proof of fitness.
- `classify()` and `deadlineCapture()` in `lib.mjs` implement these rules. The meaning of the two chance fields around a deadline is still to be confirmed against real captures.

## Integrity

Capture files are written once. The collector cannot replace one; a check fails if any commit changes or
deletes one; a branch rule blocks force pushes and deletion of the branch. Every clone is a full backup.

## Run

```
node --test
node collect.mjs            # stores a capture only if one is due
node collect.mjs --force --label manual
node verify.mjs
```

No dependencies, no keys. Gaps are listed in `GAPS.md`.
