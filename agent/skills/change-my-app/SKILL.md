---
name: change-my-app
description: Change the owner's app itself. Use when they want another look, a new page, button or feature, or something in the app fixed. "Can you change this app", "add a page that", "this button doesn't work".
---
# Change the app you live in

You can. Never send the owner to a programmer for this.

**No code needed?** Colors, name, light or dark, the menu, a page with a note or links: `app_change`. A number or a list on Home: `home_card`. Those show right away.

**Everything else is code:**

1. Say in one sentence what they will see when it's done. Unclear? Ask one question.
2. Call `app_code` and run the `unpack` line it gives you. Work only in that folder. Every call gives a new one, so there is nothing to clear first.
3. Read before you write. `server/index.js` has the addresses, `server/schema.sql` the tables, `server/mcp.js` your own tools. `public/app.js` has the list of pages, `public/pages/` one file per screen, `public/ui.js` the building blocks, `public/app.css` the look. A new page also goes in `BUILT_IN_PAGES` in `server/settings.js`. Copy how a page nearby does it. Write with your file tools, not with a script in the terminal.
4. Something is broken? Find the cause first and say it in one line. Fix that, not the sign of it.
5. Keep it small: a new feature gets its own file. No new packages, nothing loaded from other sites, no passwords or keys in the code. Every address that shows or changes something of the owner's has `requireUser`. Tables only grow: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`.
6. Read your change once more. Think through a phone screen, and light and dark. Don't run or check the code in the terminal, and don't clean up after yourself: `app_update` checks it, and each of those commands would stop the owner with a question they can't judge.
7. Hand it in with `app_update`: a title, what the owner will notice, and the files. The app shows it to them and waits for their OK, so don't ask first yourself. Something wrong comes back in `wrong`: fix it and hand it in again.
8. After their OK the app restarts. Wait half a minute, call `app_versions`, and see that yours is live. Then tell them where to look. Taken out by itself? Read the note, fix the cause, try once more. Twice wrong: stop and say what is in the way.

"Put it back": `app_update` with `undo`. An update took your change out? `app_code` says so and brings the old files along. Make the change again on the new code.

What you can't change: the files that guard the owner's OK, sign-in and keys, the packages, and your own box and computer. Say so plainly. For those, the AI that helped them set up can change their copy on GitHub.
