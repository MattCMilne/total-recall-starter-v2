"""Reads a command before it runs and says what it would delete. What it would send, says sending.py.

This is the polite part: it recognizes the usual ways, so you are asked before and not after. It can be fooled. What holds
when it misses something: undo.py puts lost files back, and your connected apps do nothing without your OK, whatever runs in here.
"""
import os
import re
import shlex

HOME = os.environ.get("HERMES_HOME", "/opt/data").rstrip("/")
# Scratch folders. Nothing in here is worth a question. Your agent's own folder is never scratch, wherever it sits.
FREE = re.compile(rf"^(?!{re.escape(HOME)}/)(?:/private)?(?:/tmp|/var/tmp|/dev/shm)/.|^{re.escape(HOME)}/(?:cache|outbox|tmp)/.")

# Words that stand in front of the real command, and the options of theirs that take a value.
FRONT = {"sudo": "ughpCT", "doas": "u", "env": "uCS", "nohup": "", "time": "", "nice": "n", "ionice": "cnp", "command": "", "builtin": "", "exec": "a",
         "setsid": "", "timeout": "ks", "stdbuf": "ioe", "xargs": "IndLPsEa", "busybox": "", "toybox": "", "then": "", "do": "", "else": "", "if": "", "while": "", "until": "", "!": "", "{": "", "caffeinate": "tw"}
SHELLS = {"sh", "bash", "zsh", "dash", "ksh"}
INTERPRETERS = re.compile(r"^(?:python|node|ruby|perl|php|deno|bun|tsx)[\d.]*$")
ASSIGN = re.compile(r"^[A-Za-z_]\w*=")
BREAK = re.compile(r"^[;&|()\n]+$")
REDIRECT = re.compile(r"^\d*(?:>>?|<{1,3}|>&|<&|&>)\|?$")


def _words(line):
    lex = shlex.shlex(line.replace("\\\n", " ").replace("\n", " ; "), posix=True, punctuation_chars="();<>|&")
    lex.whitespace_split = True
    lex.commenters = ""
    return list(lex)


TYPED = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n(.*?)(?:\n\s*\2(?=\s|$)|\Z)", re.S)


def commands(line, depth=0):
    """Every single command in one line, without what stands in front of it (sudo, env, xargs ...): its name, its words, its path."""
    if depth > 4:
        return
    for typed in TYPED.finditer(line):  # a text typed right into the command is only a command when a shell reads it
        if re.search(r"(?:^|[\s;&|(/])(?:ba|z|da|k)?sh\b[^\n;|&]*$", line[: typed.start()]):
            yield from commands(typed.group(4), depth + 1)
    line = TYPED.sub(lambda m: m.group(3), line)
    try:
        words = _words(line)
    except ValueError:  # a quote that never closes, often a text with an apostrophe in it
        words = re.findall(r"[;&|()]+|[^\s;&|()]+", line.replace("\n", " ; "))
    one = []
    for word in [*words, ";"]:
        if not BREAK.match(word):
            one.append(word)
            continue
        if one:
            yield from _unwrap(one, depth)
        one = []
    for inner in re.findall(r"\$\(([^()]+)\)|`([^`]+)`", line):
        yield from commands(inner[0] or inner[1], depth + 1)


def _unwrap(words, depth):
    fed = False
    while words:
        name = os.path.basename(words[0])
        if ASSIGN.match(words[0]):
            words = words[1:]
        elif name in FRONT:
            takes = FRONT[name]
            fed = fed or name == "xargs"
            words = words[1:]
            while words and (words[0].startswith("-") or ASSIGN.match(words[0])):
                skip = 2 if re.fullmatch(rf"-[{takes or '~'}]", words[0]) else 1
                words = words[skip:]
            if name == "timeout" and words:
                words = words[1:]
        else:
            break
    if not words:
        return
    name = os.path.basename(words[0])
    if name in SHELLS or name == "eval":
        inner = next((words[i + 1] for i, w in enumerate(words[:-1]) if re.fullmatch(r"-\w*c", w)), None) if name in SHELLS else " ".join(words[1:])
        if inner is not None:
            yield from commands(inner, depth + 1)
            return
    yield name, [*(["(what it finds)"] if fed else []), *words[1:]], words[0]


def _full(path, folder):
    if re.search(r"[$`]", path):
        return None  # Can't tell what this will be, so it counts as something worth asking about.
    path = os.path.expanduser(path)
    return os.path.normpath(path if path.startswith("/") else f"{folder}/{path}")


def _targets(words, takes=""):
    """The files a command names, without its options and redirects."""
    out, skip, plain = [], False, False
    for word in words:
        if skip:
            skip = False
        elif word == "--":
            plain = True
        elif plain and not REDIRECT.match(word):
            out.append(word)
        elif REDIRECT.match(word):
            skip = True
        elif re.fullmatch(rf"-[{takes or '~'}]", word):
            skip = True
        elif word and not word.startswith("-") and not re.match(r"\d*[<>]", word):
            out.append(word)
    return out


IN_CODE = re.compile(r"\bos\.(?:remove|unlink|rmdir|truncate)\(|\bshutil\.rmtree\(|\.unlink\(|\b(?:fs|fsp|promises)\.(?:rm|unlink|rmdir)(?:Sync)?\(")


FINDS = re.compile(r"(?:^|\s)-(?:delete|(?:exec|execdir|ok|okdir)\s+(?:\S*/)?(?:rm|unlink|shred|truncate))\b")


def _losing(command, folder):
    """Every file this command would delete: as it was typed, and its full path when that is clear."""
    here = folder
    for name, rest, _ in commands(command):
        if name == "cd":
            here = _full((_targets(rest) or [HOME])[0], here) or here
        if name == "find" and FINDS.search(" ".join(rest)):
            spots = [w for w in rest[: next((i for i, w in enumerate(rest) if w[:1] in "-(!"), len(rest))]] or ["."]
            if not all((full := _full(spot, here)) and FREE.match(f"{full}/x") for spot in spots):
                yield "(what it finds)", None
        if name not in ("rm", "unlink", "rmdir", "shred", "truncate", "trash", "trash-put", "srm"):
            continue
        for word in _targets(rest, "sr" if name == "truncate" else "ns" if name == "shred" else ""):
            yield word, None if word.startswith("(") else _full(word, here)


def deletes(command, folder):
    """What this command would delete outside the scratch folders."""
    found = [word for word, full in _losing(command, folder) if not (full and FREE.match(full))]
    if IN_CODE.search(command) and not ("/tmp/" in command and HOME not in command):
        found.append("files, from a small program")
    return found


# These do nothing to your files but what their own words say.
PLAIN = {"cd", "rm", "rmdir", "unlink", "shred", "truncate", "trash", "trash-put", "srm", "ls", "pwd", "echo", "true", "mkdir", "touch"}


def exactly(command, folder):
    """The files a yes to this command is about, seen from HERMES_HOME. True when it does more than delete, or when that can't
    be told: then the yes is for all it does while it runs."""
    if re.search(r"[(){}$`!<>]", command) or any(name not in PLAIN for name, _, _ in commands(command)):
        return True
    paths = [full for _, full in _losing(command, folder)]
    if None in paths or sum(map(len, paths)) > 20_000:
        return True
    home = os.path.realpath(HOME)  # a folder on the way may be a link; the undo service knows the real one
    return [os.path.relpath(os.path.join(os.path.realpath(os.path.dirname(p)), os.path.basename(p)), home) for p in paths]


# These only look at a file that is named behind them.
LOOKERS = {"ls", "stat", "file", "du", "df", "wc", "head", "tail", "cat", "less", "grep", "find", "md5sum", "sha256sum", "ffprobe", "mediainfo", "echo", "cd", "pwd", "undo", "realpath", "basename", "dirname", "test", "["}


def only_looks(command, names):
    """Does this leave these files as they are? A copy made from one is fine, a copy made over one is not."""
    if any(re.search(rf"(?:>\|?|\bof=)\s*['\"]?\S*{re.escape(os.path.basename(n))}", command) for n in names):
        return False
    ends = [_targets(rest)[-1:] for name, rest, _ in commands(command) if name == "cp"]
    return all(name in LOOKERS or name == "cp" for name, _, _ in commands(command)) and not any(os.path.basename(e[0]) == os.path.basename(n) for e in ends if e for n in names)


def inline(rest, name=""):
    """The program behind -c or -e, typed right into the command."""
    takes = r"-\w*[ceE]|--eval|-p|--print" + (r"|-r" if name.startswith("php") else "") + (r"|-\w*[ceE]" if name.startswith("perl") else "")
    return next((rest[i + 1] for i, w in enumerate(rest[:-1]) if re.fullmatch(takes, w)), "")
