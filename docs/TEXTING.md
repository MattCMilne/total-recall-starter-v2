# A business text line

This is for texting **customers** from a business number. To text with your own agent, use step 5 in Setup instead. It is free and takes two minutes.

It uses your own Telnyx account. US carriers want to know who you are before a business number may send, and that approval takes days to weeks. Receiving works right away.

1. Make an account at [telnyx.com](https://telnyx.com), buy a number, and create a messaging profile with that number in it.
2. Register your business and your use (Telnyx calls it 10DLC, or toll-free verification). Start this first. It is the slow part.
3. In the messaging profile, set the webhook address to `https://YOUR-APP/webhooks/telnyx`.
4. On Railway, open the App, then Variables, and add:

| Name | Where it comes from |
|---|---|
| `TELNYX_API_KEY` | Telnyx, API Keys |
| `TELNYX_PUBLIC_KEY` | Telnyx, Keys and Credentials, Public Key. The app uses it to refuse forged messages. |
| `TELNYX_FROM_NUMBER` | Your number, like `+13525550100` |
| `TELNYX_MESSAGING_PROFILE_ID` | Optional |
| `TELNYX_SENDING_ENABLED` | `true`, only once your registration is approved |

5. In the app, open Settings and show the **Texts** page in the menu.

Someone who texts STOP is never texted again, and the app enforces that.
