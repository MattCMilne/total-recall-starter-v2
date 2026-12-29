# The one-click template

For whoever maintains this. Students never see this page.

`.railway/railway.ts` describes the four pieces. Build one project from it, test it, then turn that project into the template.

## First time

1. Install the Railway CLI (5.42.1 or newer) and sign in: `railway login`.
2. In this folder: `npm i --no-save railway`, then `railway init` for an empty project called **Total Recall**.
3. `railway config plan` shows what will be made: Database, App, Agent, Computer and three disks. Then `railway config apply`.
4. On the App service: Variables, fill in `OWNER_EMAIL` and `OWNER_PASSWORD`. Settings, Networking, **Generate domain**, port `3000`.
5. Wait until all four are green. Open the address, sign in, and go through all ten steps as if you were a student.
6. In the project: Settings, **Generate Template from Project** (or `railway templates create`). Check these before you save:
   - App: public address on, port 3000. Health check `/healthz`, 300 seconds.
   - Agent: root directory `/agent`, no public address, disk at `/opt/data`.
   - Computer: root directory `/computer`, no public address, disk at `/data`. Its `COMPUTER_KEY` goes to App and never to Agent.
   - Database: image `pgvector/pgvector:pg17`, no public address, disk at `/var/lib/postgresql/data`, and `PGDATA` one folder further in (`/var/lib/postgresql/data/pgdata`). A fresh disk is never quite empty, and Postgres refuses to start on that.
   - Every value that says `secret(...)` in `.railway/railway.ts` is a generated value in the template too, not the one from your own project.
   - `OWNER_EMAIL` and `OWNER_PASSWORD` are empty and have their description.
7. Deploy the template once into a new project with a different email. Only when that one goes green on its own is it ready for students.

## Changing it later

- A merge to `main` shows up as an available update for everyone who deployed. Merge finished, tested things only.
- Changed a service, a disk or a variable? Change `.railway/railway.ts` and the template. Existing projects don't get new variables by themselves, so the app must keep working without them.
- New Hermes version: change the first line of `agent/Dockerfile`, run the tests, then go through “Give it a brain”, “Put it on your phone” and “Set up your mornings” (steps 2, 5 and 9) on a test project before you merge. Those lean on Hermes the most.
