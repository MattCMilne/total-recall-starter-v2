---
name: bring-in-recordings
description: Put meeting recordings and call transcripts into the library, from a recorder app (Fathom, Fireflies, Otter, Granola, Plaud, Pocket ...) or from files. Use when the owner wants their meetings remembered.
---
# Bring in recordings

1. Ask which recorder they use and whether everyone on those calls knows they are recorded.
2. Connect it (use connect-an-app). Reading only.
3. Bring in ONE meeting first. `library_save` with kind "meeting", the real date, the recorder's own id as `external_id`, and as text two or three lines on what it was about and what was decided, then the full transcript. The title says who and what ("Dana Whitfield: pergola size and price"), never "Recording 14". Show the owner the result and search for something said in it.
4. On a yes, bring in the rest, newest first, about 20 at a time. Report counts: found, saved, already there, failed.
5. Keep it fed: offer a job every few hours that saves only new ones, with `feed` set to the recorder's name. If the recorder stops delivering, the home screen shows it.
6. After each new meeting: promises become `task_save` with due dates, and new things about people go to `person_save`.

Never save a summary without the transcript under it. A call nobody can find by its subject is a call that never happened.
