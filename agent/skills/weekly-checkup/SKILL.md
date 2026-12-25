---
name: weekly-checkup
description: A weekly health check of yourself, so problems are found before the owner notices them. Used by the scheduled weekly job, or when asked "are you working properly".
---
# Weekly checkup

Look, don't assume. For each line run the check and note what you saw.
1. `system_check`: everything it lists, with the fix.
2. Library: `library_search` for something recent. Does it come back?
3. Tasks: anything open, past due and untouched for a week?
4. `jobs_list`: which ones failed or didn't run this week, and why?
5. Disk: `df -h /opt/data`. Over 80% full, say what is using it. Delete nothing without a yes.
6. Your notes (memory): anything out of date, or that belongs in the library instead? Fix your own notes.
7. Skills you wrote yourself and never used in 60 days: list them. Remove none without a yes.
8. Connections that failed this week, and what the owner has to click.

If all is well, send one line: "Checked everything this week. All good." Otherwise send only what needs the owner, most important first, each with the one thing to do.
