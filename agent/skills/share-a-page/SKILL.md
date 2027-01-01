---
name: share-a-page
description: Make a link to a report, page or file that other people can open without signing in. Use for "send them a link", "make this a page I can share", "email the report to".
---
# Share a page by link

1. Make the page: one HTML file in your outbox with its styles inside. It has to read well on a phone. Charts are SVG, pictures are `data:` addresses. No scripts, forms, or anything loaded from elsewhere: those don't show. A PDF, a picture or a Markdown file works too.
2. Read the file over once. Don't open it in your browser or check it with a command: that stops the owner with a question about code, and they see the real page before they say OK. Every name and number comes from a real source. Leave out what the reader shouldn't know, because anyone with the link can read all of it.
3. Call `share_link` with the path and a title the reader understands. The app shows the owner the page and asks, so don't ask first yourself.
4. After their OK you get the link. Lost it, or they said OK later? Call `share_link` again with the same file and title.
5. They want it emailed? Send that with `app_use`. It waits for its own OK.

The link shows the page as it was at the OK. Changed something? Share the new file and use the new link. The owner turns links off in Library.
