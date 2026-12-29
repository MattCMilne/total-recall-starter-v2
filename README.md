# Total Recall

Your own AI operator. It remembers everything you bring it, knows your people, texts you in the morning, and does real jobs. It runs on your accounts, and it belongs to you.

## Start here

1. Start in AI Command Center. Complete the interview or review your existing blueprint before Step 1. The lessons and progress checklist live there.
2. Choose one builder, **Claude or Codex, in the desktop app**, to build and test your operator’s first job. Use that same builder throughout.
3. For a new setup, follow Step 1 to deploy your starter on Railway. Sign in to your app, check the pairing code and connect AI Command Center to track progress. If you already have an app, check with the team before deploying another one.
4. Connect your operator’s AI account separately in Step 2. Use your blueprint in Step 3. Run each step’s audit in your app.
5. In Step 10, “Give it a real job”, copy the builder prompt into your chosen builder. Verify the app address, permissions and pairing code before allowing access. Have your builder save the skill, then use **Start with my agent** to test it. Review and record two different real cases, correct and retest until the latest needs no changes, then audit the job together.

If a step is stuck, open **System check** in the app. Keep passwords and keys out of chat.

## What you get

| | |
|---|---|
| **An app** | Chat, library, people, tasks and a home screen. Works on your phone. |
| **An agent** | [Hermes](https://github.com/NousResearch/hermes-agent), running day and night, with skills for mornings, people, connecting apps and your first job. |
| **A memory** | Your ChatGPT and Claude history, notes and documents, searchable by meaning. Claude, ChatGPT and Codex can use the same memory. |

What it costs you each month: about $12 to $25 at Railway for the four pieces, plus the AI account you connect in step 2.

## The rules it keeps

- **In your connected apps** (Gmail, calendar, files), looking and drafting just works. Anything that sends, changes or deletes waits until you press OK. You see it word for word, an OK counts once, and only you can give it: signed in to your app. Your agent holds no key that does. This is a lock.
- **Its own files:** it asks before it deletes. A file that gets lost or emptied without your OK is put back within a minute, and older versions are kept for 30 days. A very big one has no copy: more than about a tenth of its disk, or more than 1 GB. Then it asks before it touches that file, and if it does get lost, it tells you.
- **Commands:** one that deletes or sends is held back until you say yes, also when it hides one of your files in a web address or in a small program. It knows the usual ways, not every way, so this is a guard, not a lock.
- **Websites:** a button that sends, buys, deletes or gives somebody access is held on its computer until you press OK. It goes by what the button is called, so a page can still fool it. Don't sign it in to your bank.
- **Jobs that run while you sleep** can look things up and prepare things. What they want to do in a connected app waits for you in the app. A command that sends or deletes gets a no. A job that needs something of yours to look something up, like a key in a web address, asks you once: may this job use this site? You can take that back under Connections.
- **Answers** open nothing by themselves. A picture from somewhere else is a link you can press.
- Passwords and keys are taken out of everything you save.
- A copy of your app and your agent is made every night. You can download both, and load them into a new one. System check tries them out for you in a second, empty app.

## For the curious

- [How it works](docs/HOW-IT-WORKS.md)
- [Change how it looks and what it does](docs/CUSTOMIZE.md)
- [Every setting](docs/ENV.md)
- [Moving in an agent or an app you already have](docs/MOVING-IN.md)
- [A business text line](docs/TEXTING.md)
- [Making the one-click template](docs/RAILWAY-TEMPLATE.md) (for whoever maintains this)

Changing the code with an AI? It should read [AGENTS.md](AGENTS.md) first.
