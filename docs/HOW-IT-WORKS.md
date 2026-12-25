# How it works

Three pieces, one project, one login.

```
 you ── app (public address, your login)
          │   private network, no public door
          ├── agent (Hermes)      thinks, uses tools, texts you
          └── database (Postgres) chats, library, people, tasks
```

**The app** (`server/`, `public/`) is what you see. It is plain Node and plain JavaScript. There is no build step: change a file, restart, done.

**The agent** (`agent/`) is the official Hermes image plus the settings and skills in that folder. Its own memory lives on a disk at `/opt/data`.

**The database** holds everything you would miss. The app creates and updates its own tables when it starts.

## What happens when you send a message

1. The app saves your message first, then hands it to your agent. If your phone locks or the app restarts, the answer still arrives and is still there when you come back.
2. Your agent reads its personality (`SOUL.md`) and your rules (`HERMES.md`). Both are written by step 3 of Setup, kept under 7,000 characters, and reread before every answer. That is why they stay short.
3. It looks things up in your library through one door, `/mcp`. The same door can be opened for Claude, ChatGPT and Codex.
4. If it wants to do something that can't be undone, it stops and asks you. A command waits for you in the app or on your phone. Something in a connected app always waits in the app, and your phone gets a link to it.

## Finding things

A search looks for meaning first ("who does my books" finds "Priya starts the bookkeeping job Monday"), then gives extra weight to rare words like names and numbers. Dated facts come back on their own and beat older notes. The search model is small, free and runs inside the app, so your history never goes to a search company.

## Connected apps

Gmail, Calendar and the rest come in through your own Composio account. Looking things up and writing drafts just works. Anything else is written down in `server/oks.js`, word for word, and waits. Only a signed-in owner can press OK, and what runs then is the copy you read.

## What is a lock, and what is a guard

- **Lock:** connected apps. The Composio key and the OK live in the app. Your agent can ask. Nothing on its computer can answer.
- **Lock:** its files. A separate service with its own rights keeps copies for 30 days that your agent can't touch, and puts back what got lost (`agent/plugins/ask-first/undo.py`). Your OK is for the files in the question, and nothing else that gets lost at that moment. Files over 1 GB have no copy: it asks before it touches one.
- **Lock:** answers, in the app and in email. A picture from another site is a link, and your browser refuses to load it, so reading an answer sends nothing. On your phone your agent does the same (`owner.py`).
- **Guard:** commands. `guard.py` reads a command before it runs and holds back what deletes or sends, also one of your files inside a web address. It knows the usual ways, not every way. In a job that runs alone the answer is no.
- **Guard:** your yes to a command. It counts when you press it signed in to the app, or from your own account on your phone, and your agent checks it with the app (`owner.py`). Its own settings, hooks and plugins can't switch the questions off (`agent/managed/`), and System check turns red when it runs without them.
- **Only a rule:** websites. It is told to ask before it presses Send on a page. Nothing holds that click back.

Where the guards end: commands run with the same rights as your agent. A program made to break into it could get past a question, and use what is on that computer: its library key, its sign-ins, the accounts you signed its browser in to. The locks still hold. It can't send through your connected apps, and it can't reach the copies of your files.

## Where to look

| Folder or file | What it does |
|---|---|
| `server/setup.js` | The ten steps, and what each one can see from here |
| `server/audit/` | The audit of every step: `tests.js` holds the real tests, `index.js` runs them and lets Claude or Codex sign off |
| `agent/plugins/ask-first/` | Asks before a command deletes or sends, and puts lost files back |
| `server/health.js` | System check |
| `server/chat.js`, `hermes.js` | Sending, following and stopping answers, OK requests |
| `server/library/` | Saving, cutting, searching, importing |
| `server/mcp.js`, `oauth.js` | The door for your agent and your other AIs |
| `server/apps.js`, `oks.js` | Connected apps, and the OK that only you can give |
| `server/when.js` | Turns "tomorrow at 9am" into a schedule, or says why it can't |
| `server/room.js`, `undo.js` | Is there room left, and did anything have to be put back |
| `server/builder.js` | The door for the AI that helps you build |
| `server/plan.js` | Turns your answers into `SOUL.md` and `HERMES.md` |
| `server/jobs.js`, `backup.js` | Quiet work and nightly copies |
| `public/pages/` | One file per screen |
| `agent/skills/` | What your agent knows how to do |
| `agent/managed/config.yaml` | Safety settings the agent can't switch off |
