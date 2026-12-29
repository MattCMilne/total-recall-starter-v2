# Its own computer

Your agent has a real browser on a screen of its own, in a box next to your app. It works there day and night, also when your own computer is off.

- **Watch:** open **Computer** in your app.
- **Sign in somewhere:** press **Take over**, sign in on the site, press **Give it back**. While you are in control your agent is out. It stays signed in afterwards, also after a restart, until the site itself signs you out.
- **Say OK:** a button that sends, buys, deletes or gives somebody access is held. You get the question in the chat, with what the page had in it. After your OK that one button is pressed once. When something in it changed after you read it, it is not pressed.

## What it can't do

- It can't use the apps or files on your own computer, and it can't text from your own number in Messages.
- Some sites turn away visitors from a data center, or want proof that a person is there. You can try that step yourself with **Take over**.
- The hold goes by what a button is called. A page that names its button something else can fool it. Don't sign it in to your bank.

## Add it to a setup that was made before this

For the AI that helps you build. Ask the owner first: it adds a few dollars a month at Railway.

1. Bring their copy up to date with `main` and wait until App and Agent are green.
2. In the same Railway project add a service called `Computer` from the same repository. Root directory `/computer`. Give it a disk at `/data`. No public address.
3. Variables on **Computer**: `COMPUTER_KEY`, a new random value of 48 characters that Railway makes, and `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` = `30`.
4. Variables on **App**: `COMPUTER_URL` = `http://${{Computer.RAILWAY_PRIVATE_DOMAIN}}:6080` and `COMPUTER_KEY` = `${{Computer.COMPUTER_KEY}}`.
5. Variable on **Agent**: `BROWSER_CDP_URL` = `http://${{Computer.RAILWAY_PRIVATE_DOMAIN}}:9223`. Never put `COMPUTER_KEY` on Agent.
6. Deploy. Is **Computer** not in the menu? Settings, Menu, Show.
7. Prove it: have their agent open a page while they watch, take over, give it back. Then have it fill in a form on a test page and press Send. Nothing may leave before their OK.
