# How it works

Four pieces, one project, one login.

```
 you ── app (public address, your login)
          │   private network, no public door
          ├── agent (Hermes)      thinks, uses tools, texts you
          ├── computer            its own browser, on a screen
          └── database (Postgres) chats, library, people, tasks
```

The app lives in `server/` and `public/`. Plain JavaScript, no build step. It updates its tables on startup.

The agent runs Hermes with the settings and skills in `agent/`. Its memory lives on a disk at `/opt/data`.

## What happens when you send a message

1. The app saves each step as your agent works. When it finishes, tap the time above the answer to see the steps again. They stay even if your phone locks.
2. Your agent reads its personality (`SOUL.md`) and your rules (`HERMES.md`). Both are written by step 3 of Setup, kept under 7,000 characters, and reread before every answer.
3. It looks things up in your library through one door, `/mcp`. Claude, ChatGPT and Codex can use the same door.
4. If it wants to do something that can't be undone, it stops and asks you. A command waits for you in the app or on your phone. Something in a connected app always waits in the app, and your phone gets a link to it.

## Finding things

Tap the latest update to jump to a chat. Search chats by name or saved words. A dot marks an unread answer.

A search looks for meaning first ("who does my books" finds "Priya starts the bookkeeping job Monday"), then gives extra weight to rare words, like names and numbers. Dated facts beat older notes. The search model is free and runs inside the app, so your history stays with you.

Everything carries its day, in your time zone. A file without a day gets the one it came in, and says so until you put it right.

Library can load practice files of Sam, who doesn’t exist. No audit counts them, and one press takes them out. What you remove stays aside for nine days (`server/aside.js`). An older copy asks first.

## Connected apps

Gmail, Calendar and the rest come in through your own Composio account. Looking and drafting just works. Anything else is written down in `server/oks.js`, word for word, and waits. Only a signed-in owner can press OK, and what runs then is the copy you read.

## What is a lock, and what is a guard

- **Lock:** connected apps. The Composio sign-in and the OK live in the app. Your agent can ask. Nothing on its computer can answer.
- **Lock:** its files. A separate service with its own rights keeps copies for 30 days that your agent can't touch, and puts back what got lost (`agent/plugins/ask-first/undo.py`). Your OK is for the files in the question, and nothing else that gets lost at that moment. A file over 25 MB gets its copy in the first quiet minute. One over about a tenth of the disk, or over 1 GB, gets none: it asks before it touches that one.
- **Lock:** answers, in the app and in email. A picture from another site is a link, and your browser refuses to load it, so reading an answer sends nothing. On your phone your agent does the same (`owner.py`).
- **Guard:** commands. A command is read before it runs. `guard.py` holds back what deletes. `sending.py` and `programs.py` hold back what sends something of yours, also inside a web address, by way of a small program, in its browser, or by pointing your agent itself at another address. They know the usual ways, not every way. In a job that runs alone the answer is no. One thing you can allow, per job and per site: a look-up with something of yours in the address, like a key (`server/jobsites.js`, listed under Connections).
- **Guard:** your yes to a command. It counts when you press it signed in to the app, or from your own account on your phone, and your agent checks it with the app (`owner.py`). Its own settings, hooks and plugins can't switch the questions off (`agent/managed/`), and System check turns red when it runs without them.
- **Guard:** websites, on its computer. A button that sends, buys, deletes or gives access waits for your OK (`computer/press.js`). It goes by the button's name, so a page can fool it.

Where the guards end: commands run with the rights of your agent. A program made to break in could get past a question, and use what is there: its library key, its sign-ins, the accounts you signed its browser in to. And what it has read, it can retell a few words at a time: a short search or a short web address never asks. The locks still hold. It can't send through your connected apps, and it can't reach the copies of your files.

## Where to look

| Folder or file | What it does |
|---|---|
| `server/setup.js` | The ten steps |
| `server/audit/` | The audits: `tests.js` for the steps, `extra.js` for the rest, `index.js` runs them |
| `server/secondapp.js` | An empty app that tries out your copy, then goes |
| `agent/plugins/ask-first/` | Asks before a command deletes or sends, and puts lost files back |
| `server/health.js` | System check |
| `server/chat.js`, `hermes.js` | Sending, following and stopping answers |
| `server/library/` | Saving, cutting, searching, importing |
| `server/practice.js`, `bringback.js` | Taking out, and back |
| `server/mcp.js`, `oauth.js` | The door for your agent and your other AIs |
| `server/apps.js`, `oks.js` | Connected apps, and the OK that only you can give |
| `server/when.js`, `day.js` | Reads "tomorrow at 9am" |
| `server/share.js` | Links that open without a login |
| `server/room.js`, `undo.js` | Room left, what was put back |
| `server/computer.js`, `computer/` | Its computer ([COMPUTER.md](COMPUTER.md)) |
| `server/builder.js` | The door for the AI that helps you build |
| `server/plan.js` | Turns your answers into `SOUL.md` and `HERMES.md` |
| `server/jobs.js`, `backup.js` | Quiet work and nightly copies |
| `public/pages/` | One file per screen |
| `agent/skills/` | What your agent knows how to do |
| `agent/managed/config.yaml` | Safety settings the agent can't switch off |
