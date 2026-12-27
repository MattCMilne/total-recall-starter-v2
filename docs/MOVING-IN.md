# Moving in what you already have

Deploy a fresh one first and finish step 1 and 2. Then bring your things over. Nothing old is changed or removed, so you can compare before you switch.

## After a bad day: everything back from your own two copies

Is the project on Railway gone, or broken beyond repair? You have the two files you downloaded on System check.

1. Deploy a fresh one and finish step 1 and 2 of Setup.
2. System check, Backups, **Load a copy**. First the copy of your app (`.gz`, or `.ndjson` when Safari unpacked it). Your chats, library, people and tasks are there again.
3. In the same place, load the copy of your agent (`.zip`). It restarts once, with its memory, personality, skills and jobs. Connect its AI account again in Setup, step 2.
4. Connect your phone, your apps and its email address again. Their keys are in neither copy, on purpose.
5. Go through “The whole audit” on System check.

Try your copies before you need them: on System check, under Backups, **Do your copies work?** It loads them into a second, empty app next to yours, finds your newest note there, and throws the second one away.

## An agent you already run (Hermes)

1. On the machine it runs on now: `hermes backup`. It makes one zip.
2. In the new app: System check, Backups, **Load a copy**, then **Load a Hermes backup** and choose the zip.
3. The new agent restarts once. Its memory, personality, skills, jobs and chats are there. It keeps the new keys, so connect its AI account again in Setup, step 2.
4. **Switch the old one off** before you connect your phone. Two agents on one Telegram bot fight over every message.

## An agent on OpenClaw

Hermes can read it: `hermes claw migrate --dry-run` shows what comes over, without changing anything. Do that on the machine OpenClaw runs on, then follow the steps above with the result.

## An app from version 1 of this starter

Version 2 reads the old tables. Copy them into the new database:

```
pg_dump "$OLD_DATABASE_URL" --schema=tr_app --no-owner --no-privileges -Fc -f old-app.dump
pg_restore --clean --if-exists --no-owner --no-privileges -d "$NEW_DATABASE_URL" old-app.dump
```

Do this **before** you add anything to the new app, because it replaces what is there. Then restart the App on Railway. Your old login keeps working, and your old chats show up in search within a few minutes.

## Your own app, not from this starter

Keep it running. Bring over the content, not the code: chats and notes as text files, dropped into Library. Then rebuild the one or two screens you really use as a page in this app, with Claude Code or Codex.
