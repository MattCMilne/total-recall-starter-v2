---
name: connect-imessage
description: Give the owner a number they can text over iMessage, through Photon. Use when they ask for iMessage or blue bubbles.
---
# iMessage through Photon

Good to know, tell them first in one or two lines:
- They get a number to text. It works without a Mac.
- On the free plan you can only write to someone after they have texted that number first, and new conversations are limited each day. So keep Telegram or email as the way you reach the owner first.

Steps:
1. Ask for their mobile number, with country code.
2. In the background run `hermes photon setup --phone +1XXXXXXXXXX` and read its output. It prints a sign-in page and a code. Give both to the owner and wait until they say it's done.
3. Read the output again. It ends with the number they should text. If it says no line was assigned, run it once more.
4. Set `PHOTON_ALLOWED_USERS` to their number, so nobody else can talk to you.
5. Ask the owner to restart you from System check. Then have them text the number and answer them there.
6. Proof: their text arrived and your answer showed up on their phone. Until then it is not connected.
