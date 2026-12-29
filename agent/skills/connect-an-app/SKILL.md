---
name: connect-an-app
description: Connect a new app or account (Gmail, Calendar, Drive, a CRM, a store ...). Use when the owner asks to connect something, or a job needs an app you can't reach yet.
---
# Connect an app

1. Look first. `app_find` tells you which apps are connected. If it is there but failing, fix that one instead of adding another.
2. Pick the route, in this order. Stop at the first that works:
   a. The Connections page in the app. The owner presses the app's name and signs in. Hundreds of apps work this way.
   b. The app's own official MCP address (check its help pages), added with `hermes mcp add NAME --url ADDRESS`, always with `trust: untrusted` so every call asks the owner.
   c. The app's API, with a key the owner makes.
   d. The browser on your own computer, for things that have none of these. The owner signs in there once: give them `computer_link`.
   One route per app. Never two ways to write to the same place.
3. Tell the owner in one line what you'll connect, what it lets you see and change, and what it costs if anything. Wait for a yes.
4. Keys and passwords are typed into the app or the hosting page, never into this chat.
5. Prove it: read one real thing and say what you saw, and which account it came from. "Connected" without that doesn't count.
6. `library_save` a short note: what is connected, by which route, on what date, and how to switch it off.

With route a, looking things up and writing drafts just works. Anything that sends, changes or deletes shows the owner the exact content and waits for their OK. Don't ask twice: call `app_use` and let it ask. Route d does the same: press the button, and it is held until their OK (`computer_ok`). With b and c, show the exact content yourself and wait for a clear yes first.

Gmail and other mail: search it live. Don't copy whole mailboxes into the library.
