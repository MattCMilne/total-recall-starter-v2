"""Asks before something is deleted or sent, and puts back what got lost anyway.

Three parts, because the first one can be fooled:
  guard.py     reads a command before it runs, and says what it would delete. sending.py says where it would send something of
               yours, and programs.py says the same of a small program. That goes to the owner first, always to the owner and
               never to an AI judge. A job that runs alone gets a no, unless the owner said that this job may use that site.
  owner.py     makes sure that a yes came from the owner, and not from something your agent started. It also keeps an answer
               from opening an address by itself.
  undo.py      looks at the files before and after. What is gone or empty without an OK is back a moment later.
               An OK is for the files in the question, from the moment you press it until that command is done.
Scratch files belong in /tmp: deleting there never asks. A guard that nags gets switched off.
"""
import hashlib
import json
import logging
import os
import re
import threading
import time

from . import guard, owner, sending, undo

log = logging.getLogger(__name__)
WORKSPACE = f"{guard.HOME}/workspace"
# These only look, so there is nothing to compare afterwards. Everything else gets a look before and after.
ONLY_LOOKS = re.compile(r"^(?:read_file|search_files|skill_view|skills_list|vision_analyze|web_\w+|memory|browser_vault|clarify|todo\w*|session_search|mcp__(?:total_recall|your_apps)__\w+)$")
OPENS = re.compile(r"^(?:web_|vision_|video_|browser_)")  # its own tools that can go to a web address
BRINGS = re.compile(r"^(?:web_extract|web_search|browser_navigate|mcp__your_apps__\w+)$")  # what these bring in comes from outside
PROGRAMS_FROM_OUTSIDE = re.compile(r"remote (?:script|content)|just-downloaded|reverse shell|decoded content|transformed output|credential file|system (?:file|config)", re.I)
ITS_COMPUTER = re.compile(r"^browser_(?:exec|cdp|dialog)$")
DELETE_WORDS = re.compile(r"delet|destr|wipe|with rm|-?exec\w* rm|\brm\b|\bSQL (?:DROP|TRUNCATE)|truncat|shred|prune|approval settings", re.I)


covers = {}         # call -> the files a yes to it is about. A yes to sending something is about none.
wrote = {}          # long addresses your agent wrote itself. Those it never "came across", wherever they turn up later.
told = {}           # (chat, site) -> how much text went there inside addresses, so a letter in pieces is still a letter
mine = {}           # calls the owner was asked about here: call -> (the key of the question, what to take back afterwards)
whole_chat = set()  # (chat, key): the owner said "OK for this whole chat"


def owner_decides():
    """Hermes holds back some commands itself: rm -r, find -delete, a program straight from a site. Its AI judge may not wave those
    through: a person answers."""
    try:
        from approval import gate
        from approval.detection import patterns
        names = {item[1] for item in patterns.DANGEROUS_PATTERNS if DELETE_WORDS.search(str(item[1])) or PROGRAMS_FROM_OUTSIDE.search(str(item[1]))}
        gate.SMART_MANUAL_ONLY_DESCRIPTIONS = frozenset(gate.SMART_MANUAL_ONLY_DESCRIPTIONS | names)
        return len(names)
    except Exception as err:  # another version of Hermes: then this plugin asks about those too
        log.warning("ask-first: Hermes changed, asking about every delete here (%s)", err)
        return 0


def held_back(command):
    """The name of what Hermes itself holds back in this command and puts to the owner, so the owner isn't asked twice."""
    try:
        from approval import gate
        from approval.detection.patterns import detect_dangerous_command
        found = detect_dangerous_command(command)
        return found[1] if found[0] and found[1] in gate.SMART_MANUAL_ONLY_DESCRIPTIONS else ""
    except Exception:
        return ""


def this_chat():
    try:
        from approval import gate
        return gate.get_current_session_key()
    except Exception:
        return ""


def place(task):
    """The folder the terminal of this chat is in. A cd still counts in the next command."""
    try:
        from tools.terminal_tool import tool_session_cwd
        return tool_session_cwd(task) or WORKSPACE
    except Exception:
        return WORKSPACE


def title(names):
    names = [os.path.basename(w.rstrip("/")) or w for w in names]
    return f"delete {', '.join(names[:3])}" + (f" and {len(names) - 3} more" if len(names) > 3 else "")


def letter(tool, args, chat=""):
    """An address with a long text in it that your agent wrote itself. Opening that is sending, also with its own web tools."""
    if not OPENS.match(tool):
        return None
    if tool == "web_search":
        return ("look up a very long text", str(args.get("query") or ""), "") if len(str(args.get("query") or "")) > sending.LETTER else None
    text = json.dumps(args, ensure_ascii=False)
    urls = {url: sending.weight(url) for url in re.findall(r"https?://[^\s\"'<>\\)\]}]+", text) if url not in sending.met and not sending.OWN.match(sending.host_of(url))}
    long, together = max(urls, key=urls.get, default=""), {}
    for url, much in urls.items():
        site = ".".join(sending.host_of(url).split(".")[-2:])
        together[site] = together.get(site, 0) + much
    site = max(together, key=lambda one: together[one] + told.get((chat, one), 0), default="")
    if urls.get(long, 0) > sending.LETTER or together.get(site, 0) + told.get((chat, site), 0) > 3 * sending.LETTER:
        told.pop((chat, site), None)
        return f"send a long text to {sending.host_of(long) or 'the internet'}, inside a web address", "\n".join(urls), ""
    for one, much in together.items():
        told[(chat, one)] = told.get((chat, one), 0) + much
    while len(told) > 2000:
        del told[next(iter(told))]
    return None


def sent(tool, args, command, folder):
    """Where this would send something of yours."""
    if tool == "terminal":
        return sending.leaves(command, folder)
    return sending.code_leaves(command, folder) + (sending.leaves(command, folder) if tool == "process_manage" else [])


def question(tool, args, chat="", folder=WORKSPACE):
    """What the owner has to say yes to before this runs: (a few words, the exact thing, a key for this kind, the sites it is about)."""
    if tool == "browser_cdp":  # one raw step in its browser. A script in it is read like any other
        given = args.get("params") if isinstance(args.get("params"), dict) else {}
        tool, args = "browser_exec", {**given, "code": str(given.get("expression") or given.get("functionDeclaration") or "")}
    if tool in ("terminal", "execute_code", "browser_exec") or (tool == "process_manage" and args.get("action") in ("write", "submit")):
        command = str(args.get("command") or args.get("code") or args.get("script") or args.get("data") or "")
        gone = guard.deletes(command, folder)
        if gone:
            return None if tool == "terminal" and DELETE_WORDS.search(held_back(command)) else (title(gone), command.strip(), "")
        to = sent(tool, args, command, folder)
        if to:  # an OK for this whole chat is for that one site, and only when all of its name is known. Looking there is one thing, sending another
            one = len({s.name for s in to}) == 1 and to[0].name and all(s.exact and not s.does for s in to)
            return sending.say(to), command.strip(), ("look-" if all(s.looks for s in to) else "send-") + re.sub(r"[^a-z0-9.:+-]+", "-", to[0].name.lower())[:80] if one else "", to
        if tool == "process_manage" and len(command) > sending.LETTER:
            return "hand a long text to a program that is running", command.strip(), ""
    elif tool in ("patch", "write_file"):
        gone = [p.strip() for p in re.findall(r"^\*\*\* Delete File: (.+)$", str(args.get("patch") or ""), re.M)]
        gone = [p for p in gone if not guard.FREE.match(guard._full(p, WORKSPACE) or "")]
        if gone:
            return title(gone), "\n".join(gone), ""
    elif tool == "skill_manage":
        steps = args.get("operations") if isinstance(args.get("operations"), list) else [args]
        gone = [f"the skill {s.get('name') or ''}".strip() if s.get("action") == "delete" else f"{s.get('file_path') or 'a file'} from the skill {s.get('name') or ''}".strip()
                for s in steps if isinstance(s, dict) and s.get("action") in ("delete", "remove_file")]
        if gone:
            return f"delete {', '.join(gone)}", "\n".join(gone), ""
    return letter(tool, args, chat)


def no_copy(tool, args, bare):
    """Files that are too big to have a copy, named in this call. Changing one can't be undone, so that asks first."""
    text = json.dumps(args, ensure_ascii=False)
    names = [p for p in bare if re.search(rf"(?<![\w.-]){re.escape(os.path.basename(p))}(?![\w-])", text)]
    return [] if tool == "terminal" and guard.only_looks(str(args.get("command") or ""), names) else names


def before(tool_name="", args=None, **more):
    """What trips over a command may not wave it through. Hermes lets a call go when a plugin falls over, so this never does: it asks."""
    try:
        return look(tool_name, args if isinstance(args, dict) else {}, **more)
    except Exception as err:
        log.warning("ask-first: could not look at a call, so it asks (%s: %s)", type(err).__name__, err)
        shown = json.dumps(args, ensure_ascii=False, default=str)[:1500]
        return {"action": "approve", "message": f"do something that could not be read first\n\n{shown}", "rule_key": "this-" + hashlib.sha256(shown.encode()).hexdigest()[:12]}


def look(tool_name, args, task_id="", tool_call_id="", session_id="", conversation_id="", **_):
    if tool_name.endswith("__app_use"):  # so the app can show its question in the chat this came from
        given = args.get("input") if isinstance(args.get("input"), dict) else {}
        return {"action": "modify", "args": {"input": {**given, "__from_chat": {"session": session_id, "conversation": conversation_id}}}}
    if tool_name.endswith(("__job_run_save", "__app_update", "__share_link")):  # which chat a job was done in is not for the model to say
        return {"action": "modify", "args": {"chat": {"session": session_id, "conversation": conversation_id}}}
    if ITS_COMPUTER.match(tool_name):
        its = owner.computer(before=True)
        if its.get("busy"):
            return {"action": "block", "message": its["note"]}
    looks = ONLY_LOOKS.match(tool_name)
    call = tool_call_id or "?"
    wrote.update(dict.fromkeys(url for url in sending.long_addresses(json.dumps(args, ensure_ascii=False)) if url not in sending.met))
    while len(wrote) > 5000:
        del wrote[next(iter(wrote))]
    folder = str(args.get("workdir") or place(task_id))
    what = letter(tool_name, args, session_id) if looks else question(tool_name, args, session_id, folder)
    if not looks:
        covers[call] = guard.exactly(str(args.get("command") or ""), folder) if tool_name == "terminal" else True
        bare = (tell(do="begin", call=call) or {}).get("bare") or []
        big = no_copy(tool_name, args, bare) if bare else []
        if what and not what[0].startswith("delete"):
            covers[call] = []
        elif big and not what:
            covers[call] = big
            what = (f"use {', '.join(os.path.basename(n) for n in big[:3])}, too big to have a copy, so a change to it can’t be undone",
                    str(args.get("command") or args.get("code") or args.get("path") or json.dumps(args, ensure_ascii=False)).strip(), "")
    if not what:
        return None
    words, shown, kind, *sites = what
    job = owner.job_of(session_id)
    if job and sites:  # nobody is there. The owner can say once that this job may use this site
        no = owner.may_use(job, sites[0], shown)
        if not no:
            covers[call] = []
            return None
        tell(do="end", call=call, ran=False)
        covers.pop(call, None)
        return {"action": "block", "message": f"Not done: it would {words}, and nobody is here to say OK. {no}"}
    # Without a kind, the key is this exact thing: an "always" on the phone never opens the door for every other file.
    key = kind or ("delete-" if words.startswith("delete") else "this-") + hashlib.sha256(shown.encode()).hexdigest()[:12]
    mine[call] = (f"plugin_rule:{key}", [])
    return {"action": "approve", "message": f"{words}\n\n{shown[:1500]}", "rule_key": key}


def answered(tool_call_id="", choice="", session_key="", command="", description="", pattern_keys=(), **_):
    """The question got a yes, whoever asked it. From here on, and only for this command, its files may go."""
    if choice not in owner.YES or not owner.agreed(session_key, command, description):
        return
    if choice != "once":
        whole_chat.update((session_key, key) for key in pattern_keys)
    call = tool_call_id or "?"
    if call not in mine and not DELETE_WORDS.search(f"{description} {' '.join(map(str, pattern_keys))}"):
        covers[call] = []  # Hermes asked this one, and not about deleting
    tell(do="goes", call=call, names=covers.get(call, True))


def started(tool_name="", args=None, tool_call_id="", **_):
    """It starts. After a yes to this exact thing Hermes doesn't ask about it a second time, for as long as it takes."""
    call = tool_call_id or "?"
    key = mine[call][0] if call in mine else held_back(str((args or {}).get("command") or "")) if tool_name == "terminal" else ""
    if key and (this_chat(), key) in whole_chat:  # said earlier, for this whole chat
        tell(do="goes", call=call, names=covers.get(call, True))
    if call not in mine:
        return
    try:
        from approval import gate
        session = gate.get_current_session_key()
        for key in [*(k for k, _ in gate._command_findings(str((args or {}).get("command") or ""))), *([tool_name] if tool_name != "terminal" else [])]:
            if not gate.is_approved(session, key):
                gate.approve_session(session, key)
                mine[call][1].append((gate._session_grant_key(session), key))
    except Exception as err:
        log.warning("ask-first: the owner may be asked twice (%s)", err)


def refused(result):
    """Hermes said no to this one itself, so it never ran."""
    try:
        said = json.loads(result) if isinstance(result, str) else result
    except ValueError:
        return False
    return isinstance(said, dict) and said.get("status") == "blocked"


def finished(tool_name="", tool_call_id="", status="", **_):
    """Takes that back, and closes the books on a call that was stopped."""
    for session, key in mine.pop(tool_call_id or "?", ("", []))[1]:
        try:
            from approval import gate
            with gate._lock:
                gate._session_approved.get(session, set()).discard(key)
        except Exception:
            pass
    if status in ("blocked", "cancelled", "timeout") and not ONLY_LOOKS.match(tool_name):
        covers.pop(tool_call_id or "?", None)
        tell(do="end", call=tool_call_id or "?", ran=status != "blocked")


def after(tool_name="", args=None, result=None, tool_call_id="", session_id="", conversation_id="", duration_ms=0, **_):
    if BRINGS.match(tool_name) and not any(sending.OWN.match(sending.host_of(url)) for url in re.findall(r"https?://[^\s\"']+", json.dumps(args, default=str))):
        came = sending.long_addresses(result if isinstance(result, str) else json.dumps(result, default=str))
        sending.met.update(dict.fromkeys(url for url in came if url not in wrote))
        while len(sending.met) > 5000:
            del sending.met[next(iter(sending.met))]
    if ONLY_LOOKS.match(tool_name) or tool_name.endswith("__app_use"):
        return None
    command = str((args or {}).get("command") or "") if isinstance(args, dict) else ""
    covers.pop(tool_call_id or "?", None)
    end = tell(do="end", call=tool_call_id or "?", by=tool_name, ran=not refused(result), git=any(name in ("git", "gh") for name, _, _ in guard.commands(command))) or {}
    back, lost, note = end.get("back") or [], end.get("lost") or [], []
    held = owner.computer(session=session_id, conversation=conversation_id, ms=duration_ms).get("note") if ITS_COMPUTER.match(tool_name) else ""
    if held:
        note.append(held)
    older = [b["path"].removeprefix("workspace/") for b in back if b["how"] == "older"]
    back = [b for b in back if b["how"] != "older"]
    if back:
        names = ", ".join(b["path"].removeprefix("workspace/") for b in back[:8]) + (f" and {len(back) - 8} more" if len(back) > 8 else "")
        note.append(f"PUT BACK: {names}. This left the owner with {'fewer files' if any(b['how'] == 'gone' for b in back) else 'an empty file'}, and nobody said OK to that, so it is as it was. "
                    "Moving a file out of the workspace counts too: copy it instead. If it really has to go, use a plain rm. That asks the owner.")
    if older:
        note.append(f"AN OLDER VERSION IS BACK: {', '.join(older[:8])}. Nobody said OK to losing it, but it is big and changed a short while ago, so the newest changes had no copy yet and are gone. Tell the owner now, in one line.")
    if lost:
        note.append(f"LOST: {', '.join(p.removeprefix('workspace/') for p in lost[:8])}. Too big to have a copy, so it could not be put back. Tell the owner now, in one line, what happened to it.")
    if not note:
        return None
    note = " ".join(note)
    if isinstance(result, str):
        try:
            data = json.loads(result)
            if isinstance(data, dict):
                return json.dumps({**data, "note": note}, ensure_ascii=False)
        except ValueError:
            pass
        return f"{result}\n\n{note}"
    if isinstance(result, dict) and result.get("_multimodal"):  # a picture goes along, so this goes with the words next to it
        for part in result.get("content") or []:
            if isinstance(part, dict) and part.get("type") == "text":
                part["text"] = f"{part.get('text') or ''}\n\n{note}"
                break
    return None


def tell(**question_):
    """The undo service being away never stops the agent. System check says so."""
    try:
        answer = undo.ask(**question_)
        if answer.get("error"):
            log.warning("undo: %s", answer["error"])
        return answer
    except Exception as err:
        log.warning("undo is not answering: %s", err)
        return None


def keep_keys_out(ctx):
    """The key to the app is not for commands. A program that digs can still find it on this box, and that is fine:
    it opens the library, which your agent reads anyway, and it can ask for things. It can't say yes to anything."""
    from agent.terminal_env_provider import TerminalEnvironmentProvider

    class NotAPlace(TerminalEnvironmentProvider):
        name = "ask_first"
        display_name = "Ask first"
        strip_env_keys = frozenset({"AGENT_KEY", "TR_APP_URL"})

        def is_available(self):
            return False

        def create_environment(self, **_):
            raise RuntimeError("This only keeps keys out of commands. Commands run on the local backend.")

    ctx.register_terminal_environment_provider(NotAPlace())


def still_here():
    """Once a minute, so System check can say it when your agent runs without this part."""
    while True:
        if os.path.exists(undo.SOCKET):
            tell(do="hello")
        time.sleep(60)


def register(ctx):
    owner_decides()
    try:
        owner.only_the_owner()
    except Exception as err:  # then no yes counts for undo.py, and what gets deleted comes back
        log.warning("ask-first: Hermes changed, so a yes can't be checked (%s)", err)
    try:
        owner.no_hooks()
    except Exception as err:
        log.warning("ask-first: Hermes changed, so a hook in the agent's own folder may run (%s)", err)
    try:
        owner.no_pictures_from_outside()
    except Exception as err:
        log.warning("ask-first: Hermes changed, so a picture link in an answer may open by itself on the phone (%s)", err)
    try:
        owner.say_where_to_go()
    except Exception as err:
        log.warning("ask-first: Hermes changed, so a new chat on the phone gets its own words about a terminal (%s)", err)
    try:
        keep_keys_out(ctx)
    except Exception as err:
        log.warning("ask-first: the app's key stays visible to commands (%s)", err)
    ctx.register_hook("pre_tool_call", before)
    ctx.register_hook("post_approval_response", answered)
    ctx.register_hook("on_tool_start", started)
    ctx.register_hook("post_tool_call", finished)
    ctx.register_hook("transform_tool_result", after)
    threading.Thread(target=still_here, daemon=True, name="ask-first").start()
