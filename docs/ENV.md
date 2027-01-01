# Every setting

The one-click setup fills all of this in. You only type the first two. Values belong in Railway under **Variables**, never in a chat, a screenshot or this repository.

## App

| Name | What it is |
|---|---|
| `OWNER_EMAIL` | Your email. You sign in with it. |
| `OWNER_PASSWORD` | Your first password, 10 characters or more. Change it later in Settings. Forgot it? Change it here and redeploy. |
| `DATABASE_URL` | Where your database is. |
| `DATABASE_SSL` | `off` inside your private network. Leave it out for a database somewhere else. |
| `AGENT_KEY` | The key your agent uses to reach your library. The same value on the app and the agent. |
| `APP_SECRET` | Locks the keys you paste into the app. If it changes, you paste them again. Without it, the lock is made from `DATABASE_URL`. Never give your agent either one. |
| `HERMES_API_URL`, `HERMES_API_KEY` | Where your agent answers, and its key. |
| `HERMES_ADMIN_URL`, `HERMES_ADMIN_TOKEN` | How the app changes your agent's settings, and its key. |
| `COMPUTER_URL`, `COMPUTER_KEY` | Where your agent's computer is, and the key to its screen. Never give your agent this key. Without both there is no Computer page. |

Optional:

| Name | What it is |
|---|---|
| `APP_URL` | Your own address, like `https://recall.example.com`. Railway's address is used without it. Links you share can use a domain of their own: Settings, Your own domain. |
| `EMBEDDINGS` | `local` (the free model inside the app, the default), `openai` (needs `OPENAI_API_KEY`) or `off` (search by words only). |
| `AGENT_FROM_OUTSIDE` | `AGENT_KEY` only works inside your project. Set this to `yes` when your agent runs somewhere else and comes in through the app's public address. |
| `DATABASE_DISK_GB` | How big your database's disk is, for a database that can't say so itself. The app warns at 70% and stops big imports at 90%. |
| `DATABASE_SCHEMA` | Where the tables live. `tr_app` unless you say otherwise. |
| `HERMES_ACCESS_CLIENT_ID`, `HERMES_ACCESS_CLIENT_SECRET` | Only when your agent runs somewhere else, behind Cloudflare Access. |
| `TELNYX_…` | See [TEXTING.md](TEXTING.md). |

## Agent

| Name | What it is |
|---|---|
| `API_SERVER_KEY` | The same value as `HERMES_API_KEY` on the app. |
| `HERMES_DASHBOARD_SESSION_TOKEN` | The same value as `HERMES_ADMIN_TOKEN` on the app. |
| `AGENT_KEY` | The same value as on the app. |
| `TR_APP_URL` | Where the app is, from inside your project. |
| `BROWSER_CDP_URL` | The door to its computer, port 9223. Without it your agent uses a browser that nobody sees and that forgets every sign-in. |

## Computer

| Name | What it is |
|---|---|
| `COMPUTER_KEY` | The same value as on the app, 20 characters or more. |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `30`, so it can save your sign-ins before it stops. |

Your AI account, phone, email and connected apps are not here. You set those up inside the app.
