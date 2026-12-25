---
name: morning-brief
description: The owner's short morning brief. Used by the scheduled morning job, or when the owner asks "what's on today" or "brief me".
---
# Morning brief

Gather, in this order, and skip what isn't connected without mentioning it:
1. Today's calendar (`app_find` with their calendar app, then `app_use`).
2. `tasks_list`: anything late or due today.
3. Mail that arrived since yesterday and waits on the owner. Skip newsletters and receipts.
4. The north star (`library_search` "North star").
5. `system_check`: anything broken that needs the owner.

Write it like a good assistant talking at the door. Six lines at most:
- What's fixed today, with times.
- Who is waiting, and for what.
- What's late.
- What's broken, and the one thing to press. Only if `system_check` found something.
- The one thing you'd do first, and why.
Nothing to report on a line? Leave the line out. A quiet day can be one sentence.

Then:
- `home_card` with key "brief", title "Today", the same text as detail.
- Your final message is the text that goes to their phone.

Never send anything to anyone else from this job. Never make up a meeting, a number or a name.
