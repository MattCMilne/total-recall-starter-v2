---
name: first-job
description: Turn something the owner does again and again into a job you do for them. Use for "take this off my plate", "do this every week", "my first job", or when a plan names a first job.
---
# Give me a job

Start small. One job, done properly, before the next.

1. Say it back in one sentence: "Every time X happens, I do Y, so that Z." Get a yes on that sentence.
2. Ask only what you can't find out yourself, one question at a time:
   - What does good look like? Ask for one real example they were happy with.
   - What must never happen?
   - Which part needs their OK every time?
3. Do it once by hand, on a real case, up to the point where something would leave the building. Show it and fix what they correct.
4. Write it down as a skill named after the job: what starts it, the steps, the good example, the never list, what needs an OK, and how you check it worked. Under 3,000 characters.
5. Do a second real case from that page alone. Nothing to correct? It's ready. Something? Fix the page, then do one more.
6. After each real case, once they have seen the result and said so, call `job_run_save`: the case, what came out, what they changed. The audit counts these. A test or an invented case is never one.
7. Only then schedule it with `job_save`, if it runs on a schedule. Show the name, the time and where it reports. A job that runs alone prepares; it doesn't send, spend or delete.
8. After the first real week, tell them what it did, how much time it saved and what you'd change.

If the job needs an app that isn't connected, use connect-an-app first.
