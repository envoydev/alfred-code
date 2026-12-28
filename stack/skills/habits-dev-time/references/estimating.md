# Estimating - two worked examples

How the four numbers of a ticket come about. The numbers are examples, never a factor to copy.

## Contents

- The pieces of work
- Example 1 - a small fix with a long search
- Example 2 - a story with three sub-tickets
- Before you print

## The pieces of work

| Piece | What it holds | What AI help does to it |
|---|---|---|
| Find | reading the code, reproducing, the root cause | shortens it a little |
| Design | choosing the way, the contract | shortens it a little |
| Write | the code | shortens it most |
| Test | writing and running tests | shortens the writing, not the run |
| Review and fix | reading the own diff, a reviewer's points | shortens it a little |
| Document | docs, tickets, comments | shortens it most |
| Wait | a build, a pipeline, an answer | nothing |

A piece with no trace in the diff or the session gets no time. A wait counts only where the person could do nothing else.

## Example 1 - a small fix with a long search

A list showed old rows after a filter change. The diff has 6 changed lines and one new test. The session shows four wrong ideas before the root cause, a cache key without the filter.

| Piece | Without AI | 25% | 50% | 75% |
|---|---|---|---|---|
| Find | 1h 45m | 1h 30m | 1h 15m | 1h |
| Write | 15m | 15m | 10m | 5m |
| Test | 30m | 25m | 20m | 15m |
| Review and fix | 15m | 15m | 15m | 15m |
| Sum, rounded | 2h 45m | 2h 30m | 2h | 1h 30m |

Drivers: the search took most of the time, since the fault showed far from its cause. The fix itself is small.

Not 2h 45m times 0.25 for the last column: the search and the review stay with the person. A developer new to this project would need more for the search, and the same for the six lines.

## Example 2 - a story with three sub-tickets

The story ABC-200 has its own work - the contract and the final check - and three sub-tickets.

| Ticket | Without AI | 25% | 50% | 75% |
|---|---|---|---|---|
| ABC-200, own work | 1h 30m | 1h 30m | 1h 15m | 1h |
| ABC-201 | 6h | 5h | 4h | 3h |
| ABC-202 | 3h 15m | 2h 45m | 2h 15m | 1h 45m |
| ABC-203 | 45m | 45m | 30m | 30m |
| Sum | 11h 30m | 10h | 8h | 6h 15m |

The sum comes from `total-time.js`, once for each column. For the first one its lines are:

```
1 ABC-200 (1h 30m) - Agreed the contract and checked the whole story.
2 ABC-201 (6h) - Added the import service.
3 ABC-202 (3h 15m) - Added the import page.
4 ABC-203 (45m) - Documented the import.
```

- Without the first line the log would miss the story's own work. With the sum as a line of its own it would count everything twice.
- The sum is not rounded again.
- Push order: ABC-201 before ABC-202, since the page calls the service.

## Before you print

- Each estimate is lower than the one before it, or equal to it.
- Each ticket's time is a step of 15 minutes, or of 30 minutes from 4 hours up. The sum is not rounded again.
- Investigation, documents and tickets have their time.
- The log's total equals the story's sum in the picked column.
