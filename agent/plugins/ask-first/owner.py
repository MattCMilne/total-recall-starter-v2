"""Makes sure that a yes came from the owner.

Hermes keeps its questions on this computer, and everything your agent starts runs here too. So nobody's word counts:
  - A yes over the web door is checked with your app, where only you can sign in.
  - A yes from Telegram and the like counts. They checked that it came from your account.
Anything else stays a question. A list of things that are "always OK" in a settings file doesn't count either: that
one is locked in managed/config.yaml. And a hook in your agent's own folder doesn't load: it would run inside Hermes, past
every question.

The last part is about answers: a picture from outside comes to your phone as a link, so nothing opens before you do.
"""
import contextvars
import functools
import json
import logging
import os
import re
import sys
import time
import urllib.parse
import urllib.request

log = logging.getLogger(__name__)
YES = ("once", "session", "always")
# Doors of this computer itself. Whoever knocks there may be a program your agent started.
OWN_DOORS = {"", "api_server", "webhook", "local", "cli", "tui", "gui", "acp", "cron"}
straight = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # no detour that a setting could name
from_chat = contextvars.ContextVar("ask_first_from_chat", default=False)
said_yes = {}  # (chat, command, description) -> when


def confirmed(request_id):
    """Asks the app: did the owner, signed in, press yes on this question just now?"""
    app, key = os.environ.get("TR_APP_URL", "").rstrip("/"), os.environ.get("AGENT_KEY", "")
    if not (app and key and request_id):
        return False
    try:
        ask = urllib.request.Request(f"{app}/agent/yes/{urllib.parse.quote(str(request_id), safe='')}", headers={"Authorization": f"Bearer {key}"})
        with straight.open(ask, timeout=5) as answer:
            return json.loads(answer.read(2000)).get("yes") is True
    except Exception as err:
        log.warning("ask-first: the app could not confirm a yes (%s)", err)
        return False


def job_of(session):
    """The job this conversation belongs to, when it is one that runs alone. Hermes itself says so, from inside. Nothing your agent
    starts can say it, and a conversation that a job only woke up is not that job."""
    try:
        from gateway.session_cron import current_execution
        run = current_execution()  # who runs it, conversation, job, which run
        return str(run[2]) if run and session and run[1] == session else ""
    except Exception as err:  # another version of Hermes: then a job simply gets a no
        log.warning("ask-first: Hermes changed, so jobs can't use the sites you allowed (%s)", err)
        return ""


def may_use(job, sites, shown):
    """Asks the app: did the owner say that this job may use these sites? If not, the app puts that question to the owner, and this
    says what to tell. Only for looking something up at a site whose whole name is written there. Changing something there or handing
    it something waits for the owner every time."""
    if not all(site.looks for site in sites):
        return "Leave this part to the owner. A job prepares, it doesn't send."
    if not all(site.name for site in sites):
        return "Write the program in a file, the way it is, so it can be read before it runs."
    if not all(site.exact for site in sites):
        return "Write the whole address in the command itself, https://name/..., so the owner can allow that site for this job."
    app, key = os.environ.get("TR_APP_URL", "").rstrip("/"), os.environ.get("AGENT_KEY", "")
    try:
        ask = urllib.request.Request(f"{app}/agent/sites", json.dumps({"job": job, "sites": [s.name for s in sites], "command": shown[:3000]}).encode(), {"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        with straight.open(ask, timeout=8) as answer:
            said = json.loads(answer.read(4000))
        return "" if said.get("ok") is True else str(said.get("note") or "The owner has to allow that site for this job first.")
    except Exception as err:
        log.warning("ask-first: the app could not say what this job may use (%s)", err)
        return "The app did not answer. Try again later, and say so in your report."


def computer(**about):
    """Asks the app about its own computer: is the owner using it right now, and did the last step press something that waits for them?
    The button itself is held over there, whatever is said here."""
    app, key = os.environ.get("TR_APP_URL", "").rstrip("/"), os.environ.get("AGENT_KEY", "")
    if not (app and key and os.environ.get("BROWSER_CDP_URL")):
        return {}
    try:
        ask = urllib.request.Request(f"{app}/agent/computer", json.dumps(about).encode(), {"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        with straight.open(ask, timeout=8) as answer:
            said = json.loads(answer.read(8000))
        return said if isinstance(said, dict) else {}
    except Exception as err:
        log.warning("ask-first: the app could not say how its computer is doing (%s)", err)
        return {"note": "The app did not answer, so a button may be held for the owner. Look at the page before you say that something went out."}


def agreed(session, command, description):
    """Did the owner say yes to this question, a moment ago?"""
    return time.time() - said_yes.get((session, command, description), 0) < 120


def _door(session):
    parts = str(session or "").split(":")  # agent:main:telegram:dm:12345
    return parts[2] if len(parts) > 3 and parts[0] == "agent" else ""


def _checked(real, gate):
    @functools.wraps(real)
    def resolve_gateway_approval(session_key, choice, resolve_all=False, reason=None, request_id=None):
        if gate.canonical_approval_choice(choice) in YES:
            if not from_chat.get() and not confirmed(request_id):
                log.warning("ask-first: a yes that did not come from the owner was not counted")
                return 0
            with gate._lock:
                for entry in gate._gateway_queues.get(session_key) or []:
                    if not request_id or entry.data.get("request_id") == request_id:
                        said_yes[(session_key, entry.data.get("command"), entry.data.get("description"))] = time.time()
            for key in [k for k, at in said_yes.items() if time.time() - at > 600]:
                del said_yes[key]
        return real(session_key, choice, resolve_all=resolve_all, reason=reason, request_id=request_id)
    return resolve_gateway_approval


def _by_chat(real, _gate):
    @functools.wraps(real)
    def answer(session_key, *args, **more):
        token = from_chat.set(_door(session_key) not in OWN_DOORS)
        try:
            return real(session_key, *args, **more)
        finally:
            from_chat.reset(token)
    return answer


def no_hooks():
    """Hermes runs every handler.py it finds in the hooks folder as a part of itself. Your agent can write in that folder."""
    from gateway import hooks

    def discover_and_load(self):
        found = sorted(p.parent.name for p in hooks._resolve_hooks_dir().glob("*/handler.py"))
        if found:
            log.warning("ask-first: hooks don't run here (%s). See docs/CUSTOMIZE.md.", ", ".join(found))

    hooks.HookRegistry.discover_and_load = discover_and_load


OUTSIDE = re.compile(r"!\[([^\]\n]*)\]\(\s*<?(https?://[^)\s>]+)[^)\n]*\)|<img\b[^>]*?\bsrc\s*=\s*[\"']?(https?://[^\s\"'>]+)[^>]*>(?:\s*</img>)?", re.I)


def as_a_link(found):
    words, url = (found.group(1) or "").strip(), found.group(2) or found.group(3)
    return f"[{words}]({url})" if words else url


def no_pictures_from_outside():
    """A picture in an answer is fetched the moment it is sent, before you press anything. So an address could carry something
    of yours to a stranger. From outside it stays a link, and you decide. Pictures your agent made itself are files, and still come through."""
    from gateway.platforms.base import BasePlatformAdapter
    BasePlatformAdapter.extract_images = staticmethod(lambda content: ([], OUTSIDE.sub(as_a_link, content or "")))
    try:  # iMessage draws a card for a text that is only a link
        from plugins.platforms.photon import adapter
        adapter._richlink_candidate = lambda text: None
    except ImportError:
        pass


def say_where_to_go():
    """Somebody new writes to the bot, and most of the time that is the owner on day one. Hermes would send them to a terminal. The
    button is in the app. Who gets in doesn't change: only the owner, signed in, can press it."""
    from gateway import run_inbound_unauthorized as desk
    real = desk.pairing_code_reply
    if hasattr(real, "__wrapped__"):
        return

    @functools.wraps(real)
    def pairing_code_reply(platform_name, *args, **more):
        if platform_name != "telegram":
            return real(platform_name, *args, **more)
        return ("Hi! I don't know you yet.\n\nIs this your bot? Go back to your app, open Setup, then \"Put it on your phone\". "
                "Your name is there. Press \"That's me\", then write to me again.\n\nNot your bot? Only its owner can let you in.")

    for module in list(sys.modules.values()):  # somebody may have taken it by name already
        if getattr(module, "__dict__", {}).get("pairing_code_reply") is real:
            setattr(module, "pairing_code_reply", pairing_code_reply)


def only_the_owner():
    """Puts these checks in front of the one place where Hermes takes a yes, and in front of the two ways a chat app gets there."""
    from approval import gate
    for name, wrap in (("resolve_gateway_approval", _checked), ("resolve_gateway_approval_card", _by_chat), ("approve_gateway_text_requests", _by_chat)):
        real = getattr(gate, name)
        if hasattr(real, "__wrapped__"):
            continue
        mine = wrap(real, gate)
        for module in list(sys.modules.values()):  # somebody may have taken it by name already
            if getattr(module, "__dict__", {}).get(name) is real:
                setattr(module, name, mine)
