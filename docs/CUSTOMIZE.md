# Make it yours

## Ask your agent

Say it in a chat: “Make the buttons green”, “Add a page with my open quotes”, “This list should be sorted by date”. Colors, name, menu and simple pages change right away. For anything else it writes the code, shows you what changes, and waits for your OK. A version that doesn't start is taken out by itself, and Settings, **Changes to this app**, takes you back. It can't replace the files that guard your OK, your sign-in and your keys. But code you say OK to runs inside your app and can reach everything in it, so only say OK to a change you asked for.

## Without touching code

- **Name, logo, colors, time zone, the order of the menu:** Settings. Add your logo and the app takes its colors from it, or type the exact codes for your main color, second color and background. Without a logo, your letters stand in for it. It is on top of the menu, where you sign in, and on the icon.
- **Menu and chats** · Use the dots, right-click or hold an item on your phone. Star it to keep it on top. Archive it to put it away. Restore pages in Settings under Archived, including pages you hid before. Only there can you delete a page you added. Restore chats in Archived chats.
- **Menu size** · Drag either divider or use its arrow keys. Double-click or press Enter to reset it.
- **Chat names and projects** · A chat can rename itself as the subject changes. Rename it once to keep your name. The project button lets you start a project, move the chat or take it out. The chat menu can start another chat in the same project, or find a message.
- **Projects** · Each one has a goal, how your agent should work on it, a to-do list, its chats and its files. “Find what’s left to do in my chats” reads them and shows what is open. Only what you tick goes on the list.
- **Library** · Files you send, and files your agent makes in a chat, land there by themselves. Open one to work on it in a new chat, send it, or move it to a project. Add links yourself, or ask your agent to keep one.
- **On this device** · Press Aa at the top right for text size. It is in Settings too. Close the latest update with its cross and bring it back in Settings. Your text size, menu size and update choice stay in this browser.
- **How it talks and your rules:** Setup, step 3. Every version is kept, so you can go back.
- **A page of your own in the menu:** Settings, Add a page. A note, or a link.
- **Cards on Home:** ask your agent. "Put a card on my home screen with this week's open quotes, and update it every morning."
- **Something new it should know how to do:** ask your agent to write it down as a skill. "Turn what we just did into a skill called quote-chaser."

- **Messages** · Use again puts an earlier question in the box for you to edit. Nothing goes out until you press Send. Draft text stays on this device. Home has your three most recent chats under Continue a chat.

## With code

You need your own copy on GitHub first. On Railway, open the App service, then Settings, then Source, and press **Eject**. Railway makes a private copy in your GitHub account. From then on, a change on `main` goes live by itself in about three minutes.

Then open Claude or Codex (the desktop app) in that copy and say what you want. It reads [AGENTS.md](../AGENTS.md) and knows the rest. Good first changes:

- a new screen: copy `public/pages/projects.js`, add it to `public/app.js` and `server/settings.js`
- a new skill for your agent: a folder in `agent/skills/`
- a new thing your agent can look up: a tool in `server/mcp.js`
- a plugin for your agent: a folder in `agent/plugins/`, and its name under `plugins: enabled` in `agent/managed/config.yaml`. One that isn't in there doesn't load, and neither does a hook, so nothing can slip in past the part that asks you first.

## Getting updates

When a new version comes out, Railway shows it on your project. With your own copy on GitHub it opens a pull request there. Your data is not part of the code, so an update never touches it.
