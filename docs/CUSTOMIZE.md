# Make it yours

## Without touching code

- **Name, letters, color, time zone, the order of the menu:** Settings. The letters follow the name until you choose your own. Both are on top of the menu, where you sign in, and on the icon.
- **How it talks and your rules:** Setup, step 3. Every version is kept, so you can go back.
- **A page of your own in the menu:** Settings, Add a page. A note, or a link.
- **Cards on Home:** ask your agent. "Put a card on my home screen with this week's open quotes, and update it every morning."
- **Something new it should know how to do:** ask your agent to write it down as a skill. "Turn what we just did into a skill called quote-chaser."

## With code

You need your own copy on GitHub first. On Railway, open the App service, then Settings, then Source, and press **Eject**. Railway makes a private copy in your GitHub account. From then on, a change on `main` goes live by itself in about three minutes.

Then open Claude or Codex (the desktop app) in that copy and say what you want. It reads [AGENTS.md](../AGENTS.md) and knows the rest. Good first changes:

- a new screen: copy `public/pages/projects.js`, add it to `public/app.js` and `server/settings.js`
- a new skill for your agent: a folder in `agent/skills/`
- a new thing your agent can look up: a tool in `server/mcp.js`
- a plugin for your agent: a folder in `agent/plugins/`, and its name under `plugins: enabled` in `agent/managed/config.yaml`. One that isn't in there doesn't load, and neither does a hook, so nothing can slip in past the part that asks you first.

## Getting updates

When a new version comes out, Railway shows it on your project. With your own copy on GitHub it opens a pull request there. Your data is not part of the code, so an update never touches it.
