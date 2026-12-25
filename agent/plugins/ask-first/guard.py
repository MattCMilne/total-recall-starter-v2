"""Reads a command before it runs and says what it would delete, and whether it would send something out.

Opening a page is fine. Opening a page with one of your files in its address is sending, and so is looking up a name that
was made from one. This is the polite part: it recognizes the usual ways, so you are asked before and not after. It can be
fooled. What holds when it misses something: undo.py puts lost files back, and your connected apps do nothing without
your OK, whatever runs in here.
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


# ---------- sending ----------
CHANGES = {"POST", "PUT", "PATCH", "DELETE"}
MAIL = {"mail", "mailx", "mutt", "neomutt", "sendmail", "msmtp", "ssmtp", "swaks", "s-nail"}
LINES = {"nc", "ncat", "netcat", "telnet", "ftp", "lftp", "socat"}
# Programs of other services, and the words with which they only look.
LOOKS = r"^(?:-{0,2}(?:help|version)|-[hV]|auth|browse|cat|completion|config|describe|diff|download|get|info|inspect|list|login|logs?|ls|open|show|stat|status|tail|view|whoami)$"
SERVICES = {"gh", "glab", "vercel", "netlify", "wrangler", "railway", "fly", "flyctl", "heroku", "firebase", "surge", "aws", "gcloud", "gsutil", "az", "rclone", "s3cmd", "doctl", "stripe", "twilio", "composio"}
OWN = re.compile(r"^(?:localhost|127(?:\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$", re.I)
SEND_CODE = re.compile(
    r"\b(?:requests|httpx|axios|session|client|http)\.(?:post|put|patch|delete)\(|\burlopen\([^)]*\bdata\s*=|\bRequest\([^)]*(?:\bdata\s*=|,\s*(?:json\.dumps|body|payload|data)\b)"
    r"|\bmethod\s*[:=]\s*['\"](?:POST|PUT|PATCH|DELETE)|\.request\(\s*['\"](?:POST|PUT|PATCH|DELETE)|\bsmtplib\b|\bnodemailer\b|\bparamiko\b|\.sendmail\(", re.I)


def _host(text):
    match = re.search(r"\bhttps?://(?:[^\s/@'\"]+@)?(\[[^\]]+\]|[^\s/:'\"?#$`{}]+)", text)
    return match.group(1).lower() if match else ""


def _web(name, rest):
    """curl, wget and the like: true when they send something and don't just fetch."""
    text = " ".join(rest)
    if name == "curl":
        if re.search(r"(?:^|\s)(?:-[a-zA-Z]*G|--get)(?:\s|$)", text):
            return False
        return bool(re.search(r"(?:^|\s)(?:-[a-zA-Z#]*[dFT]\S*|--(?:data|form|json|upload-file|mail-)\S*)(?:\s|=|$)", text) or re.search(r"(?:^|\s)(?:-[a-zA-Z]*X\s*|--request[\s=])['\"]?(?:POST|PUT|PATCH|DELETE)\b", text, re.I))
    if name == "wget":
        return bool(re.search(r"--(?:post|body)-(?:data|file)|--method[\s=](?:POST|PUT|PATCH|DELETE)", text, re.I))
    return any(w.upper() in CHANGES or re.match(r"^[\w.\[\]-]+(?::=|=(?!=)|@)\S", w) for w in rest if not w.startswith("-") and "://" not in w)


# ---------- something of yours that travels along ----------
WEB = {"curl", "wget", "http", "https", "xh", "httpie", "aria2c", "lynx", "w3m", "links"}
NAMES = {"ping", "ping6", "dig", "host", "nslookup", "drill", "whois", "traceroute", "tracepath", "mtr"}  # whoever owns a name sees it being looked up
# These make up a text, and these give one another shape. Anything else in a $( ) counts as reading something.
MAKES = {"date", "seq", "uname", "arch", "nproc", "id", "whoami", "hostname", "echo", "printf", "expr", "dpkg", "uuidgen", *WEB}
SHAPES = {"tr", "jq", "base64", "basenc", "sed", "cut", "rev", "xxd", "od", "head", "tail", "fold", "awk", "grep", "sort", "uniq", "paste", "cat", "wc"}
VAR = re.compile(r"\$\{?[!#]?(\w+)")
SUM = re.compile(r"\(\s*\$?\w+(?:\s*[-+*/%]\s*\$?\w+)*\s*\)")
LONG = 600  # an address with more than this behind the name of the site carries a text
ACTS = re.compile(r"https?://(?:hooks?\.[\w.-]+|[\w.-]*webhook[\w.-]*\.\w+|(?:\w+\.)?discord(?:app)?\.com/api/webhooks|maker\.ifttt\.com/trigger|api\.telegram\.org/bot[^/\s]+/(?!get)|[^\s'\"?]*/send[\w-]*\?)", re.I)
CURL_FILE = re.compile(r"(?:^|\s)(?:-[a-zA-Z#]*K|--config|-[a-zA-Z#]*T|--upload-file)|(?:^|\s)(?:-[a-zA-Z#]*[dFH]|--(?:data(?:-ascii|-binary|-urlencode)?|json|form|(?:proxy-)?header|url|url-query|variable))[\s=]*(?:[\w.%\[\]-]+=)?@\S"
                       r"|(?:^|\s)--(?:data-urlencode|url-query|variable)[\s=]+[\w.%-]+@\S")
# A text that is unpacked and handed to a shell. Nobody can read what it does, you neither.
HIDDEN = re.compile(r"(?:\bbase(?:64|32|nc)\b[^|;&\n]*\s(?:-d|-D|--decode)\b|\bxxd\b[^|;&\n]*\s-\w*r|\bopenssl\s+(?:enc|base64)\b[^|;&\n]*\s-d\b|\b(?:z|gz|bz|xz)cat\b|\bgunzip\b|\brev\b)[^|;&\n]*\|\s*(?:sudo\s+)?(?:\S*/)?"
                    r"(?:(?:ba|z|da|k)?sh\b|(?:python[\d.]*|node|perl|ruby)\s*(?:-\s*)?(?:$|[;&|\n]))|\beval\b[^;\n]*(?:base64|xxd)|\b(?:ba|z|da|k)?sh\b[^;|\n]*<\([^)]*(?:base64|xxd)|\bexec\([^\n]*(?:b64decode|fromhex|unhexlify|decompress)", re.M)


def _inside(line):
    """What stands in $( ), <( ) or backticks, each with everything in it."""
    out = re.findall(r"`([^`]*)`", line)
    for start in re.finditer(r"[$<]\(", line):
        depth, end = 0, len(line)
        for i in range(start.end() - 1, len(line)):
            depth += {"(": 1, ")": -1}.get(line[i], 0)
            if not depth:
                end = i
                break
        out.append(line[start.end(): end])
    return out


READ_CODE = re.compile(r"\bopen\(|\.read_(?:text|bytes)\(|readFile|\bsubprocess\b|\bos\.|\bglob\b|\bPath\(|file_get_contents|\b(?:File|IO)\.|execSync|environ|process\.env|\bstdin\b")


def _made_up(inner, folder, filled):
    """Is this only a text made up right there: a date, a number, a few words? Then nothing of yours is in it."""
    if SUM.fullmatch(inner):
        return True
    if re.search(r"(?<!<)<(?!<)|file:", inner) or filled & set(VAR.findall(inner)):
        return False
    parts = list(commands(inner))
    for i, (name, rest, _) in enumerate(parts):
        if INTERPRETERS.match(name):
            code = _inline(rest)
            if READ_CODE.search(code) or (not code and any(not w.startswith("-") for w in rest)):
                return False
        elif name not in MAKES and (i == 0 or name not in SHAPES or re.search(r"[;&\n]", inner)):
            return False
        elif name not in ("echo", "printf") and any(re.match(r"~|\.{0,2}/", w) or os.path.exists(_full(w, folder) or "/not/here") for w in rest if w and "://" not in w):
            return False
    return bool(parts)


def _filled(line, folder):
    """The names in this line that hold something read from this computer:  X=$(cat file)   while read X   for X in $(cat file)"""
    names = set()
    for found in re.finditer(r"\bread\b((?:\s+-[a-zA-Z]+(?:\s+\d+)?)*)((?:\s+[A-Za-z_]\w*)*)|\b(?:mapfile|readarray)\b(?:\s+-\w+)*\s+(\w+)", line):
        names.update((found.group(3) or found.group(2) or "REPLY").split())
    for _ in range(2):  # one name may be made from another
        for found in re.finditer(r"(?:^|[\s;&|(])(\w+)=(?=(\S.*))|\bfor\s+(\w+)\s+in\s+([^;\n]*)", line):
            name, value = (found.group(1), _value(found.group(2))) if found.group(1) else (found.group(3), found.group(4))
            if _reads_here(value, folder, names):
                names.add(name)
    return names


def _reads_here(value, folder, names):
    return bool(names & set(VAR.findall(value))) or any(not _made_up(x, folder, names) for x in _inside(value))


def _value(text):
    """What a name gets: up to the first space that is not in quotes or brackets."""
    depth, quote = 0, ""
    for i, c in enumerate(text):
        if quote:
            quote = "" if c == quote else quote
        elif c in "'\"`":
            quote = c
        elif c in "()":
            depth += 1 if c == "(" else -1
        elif depth <= 0 and c in " \t;&|\n":
            return text[:i]
    return text


def _along(name, rest, line, folder, filled):
    """Does something of yours travel along, in the address, in a header, or in a file that says where to go?"""
    text = " ".join(rest)
    if name in WEB | NAMES and "(what it finds)" in rest:
        return True
    if filled & set(VAR.findall(text)):
        return True
    if (re.search(r"\$\(|`|<\(", text) or any(w.endswith(("$", "<")) for w in rest)) and any(not _made_up(x, folder, filled) for x in _inside(line)):
        return True
    return bool(name == "curl" and CURL_FILE.search(text) or name == "wget" and re.search(r"(?:^|\s)(?:-[a-zA-Z]*i|--input-file)(?:[\s=]|$)", text))


def long_addresses(text):
    """Addresses that carry a text. One that your agent came across is fine, one that it wrote itself is a letter."""
    return [url for url in re.findall(r"https?://[^\s\"'<>\\)\]}]+", str(text)) if len(url) - len(url.split("/", 3)[2]) > LONG]


def goes_out(command):
    return any(name in WEB or name == "git" or name in SHELLS or INTERPRETERS.match(name) for name, _, _ in commands(command))


def hidden(command):
    return bool(HIDDEN.search(command))


# ---------- small programs ----------
READS = r"\bopen\([^)\n]*\)\s*\.\s*read\w*\(|\.read_(?:text|bytes)\(|\breadFile(?:Sync)?\(|\bfile_get_contents\(\s*(?!['\"]https?:)|\b(?:File|IO)\.read\(|\bgetoutput\(|\bcheck_output\(|\bos\.popen\(|\bexecSync\("
OPENED = re.compile(r"\bopen\([^)\n]*\)\s+as\s+(\w+)|\b(\w+)\s*=\s*open\(")
PARSED = re.compile(r"\bjson\.loads?\(|JSON\.parse\(|\bcsv\.|\byaml\.|\btoml|configparser|\.splitlines\(|\.split\(")  # a list to go through or a settings file, not a letter
GETS = re.compile(r"\b(?:urlopen|urlretrieve|Request|gethostbyname|getaddrinfo|fetch|got|(?:requests|httpx|session|client|aiohttp|axios|https?|conn\w*)\.\w+|axios|request)\s*\(")
SHELLS_OUT = re.compile(r"\b(?:os\.(?:system|popen)|subprocess\.\w+|getoutput|check_output|exec(?:Sync|File|FileSync)?|spawn(?:Sync)?|system|shell_exec|passthru)\s*\(")
SOCKET = re.compile(r"\bsocket\.(?:socket|create_connection)\(|\b(?:net|tls)\.(?:connect|createConnection)\(|\bTCPSocket\b|\bfsockopen\(|\bIO::Socket")


def _inline(rest):
    return next((rest[i + 1] for i, w in enumerate(rest[:-1]) if re.fullmatch(r"-\w*[ceE]|--eval|-p|--print", w)), "")


def _args(text, start):
    depth = 1
    for i in range(start, len(text)):
        depth += {"(": 1, ")": -1}.get(text[i], 0)
        if not depth:
            return text[start:i]
    return text[start:]


def _reads_and_asks(text):
    """A program that reads a file and puts what it read in an address."""
    held = [a or b for a, b in OPENED.findall(text)]
    read = re.compile(READS + (rf"|\b(?:{'|'.join(held)})\.read\w*\(" if held else ""))
    names = set()
    for _ in range(3):
        for name, value in re.findall(r"(?m)(?:^|;)[ \t]*(?:const |let |var |my )?\$?(\w+)\s*=(?!=)\s*([^;\n]+)", re.sub(r":\s*(?=\w+\s*=\s*\w+\.read)", ":;", text)):
            if not PARSED.search(value) and (read.search(value) or names & set(re.findall(r"\w+", value))):
                names.add(name)
    calls = [_args(text, call.end()) for call in GETS.finditer(text)]
    return any(read.search(a) or names & set(re.findall(r"\w+", a)) for a in calls)


def _code(text, folder="", depth=0):
    """A small program that sends something. Its own address on this machine doesn't count."""
    raw = SOCKET.search(text) and re.search(r"\.(?:send|sendall|sendto|write|end|puts|print)\(|\bfwrite\(", text)
    if raw or SEND_CODE.search(text) or ACTS.search(text) or _reads_and_asks(text):
        near = re.search(r"\(\s*\(?\s*['\"]([\w.:-]+)['\"]\s*,\s*\d+", text) if raw else None
        host = _host(text) or (near.group(1) if near else "")
        if not OWN.match(host):
            return host or "the internet"
    for call in SHELLS_OUT.finditer(text) if depth < 2 else ():
        said = " ".join(a or b for a, b in re.findall(r"'((?:[^'\\]|\\.)*)'|\"((?:[^\"\\]|\\.)*)\"", _args(text, call.end())))
        to = sends(said, folder or HOME, depth + 1)
        if to:
            return to
    return ""


def _script(path, folder):
    full = _full(path, folder)
    try:
        if full and os.path.isfile(full) and os.path.getsize(full) < 300_000:
            with open(full, encoding="utf-8", errors="replace") as file:
                return file.read()
    except OSError:
        pass
    return ""


def sends(command, folder, depth=0):
    """Where this command would send something, in a few words. Empty when it only looks things up."""
    here, filled = folder, _filled(command, folder)
    for host in re.findall(r"(?:>|<>)\s*&?\s*/dev/(?:tcp|udp)/([^/\s'\"]+)", command):
        if not OWN.match(host):
            return host if "$" not in host else "the internet"
    for name, rest, path in commands(command):
        if name == "cd":
            here = _full((_targets(rest) or [HOME])[0], here) or here
        text = " ".join(rest)
        if name in WEB | NAMES or "://" in text:
            host = _host(text) or next((w.split("/")[0].split(":")[0].lower() for w in _targets(rest, "XdFTHoAuem") if re.match(r"^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)|^localhost\b", w)), "")
            if not OWN.match(host) and ((name in WEB and (_web(name, rest) or ACTS.search(text))) or (name not in ("echo", "printf") and _along(name, rest, command, here, filled))):
                return host or "the internet"
        if name in WEB:
            continue
        if name in MAIL or (name == "himalaya" and re.search(r"\b(?:send|write|reply|forward)\b", text)):
            return "someone, by email"
        elif name in ("scp", "sftp", "ssh") or (name == "rsync" and re.search(r"(?:^|\s)(?:rsync://|[\w.@-]+:)\S*", text)):
            far = next((w for w in _targets(rest, "ipPloFJLRDWcbemOSQ") if name in ("ssh", "sftp") or ":" in w), "")
            host = far.split("@")[-1].split(":")[0]
            if host and not OWN.match(host):
                return host
        elif name in LINES:
            host = next((w for w in _targets(rest, "wpqsieXx") if not w.isdigit()), "")
            if host and not OWN.match(host):
                return host
        elif name == "openssl" and rest[:1] == ["s_client"]:  # with nothing to say it only looks at a certificate
            host = (re.search(r"-connect\s+(\[[^\]]+\]|[^\s:]+)", text) or [None, ""])[1]
            if not OWN.match(host) and not re.search(r"<\s*/dev/null|(?:^|[;&|(]\s*)(?:echo|true|:)(?:\s+(?:-n|Q))*\s*\|\s*(?:timeout\s+\S+\s+)?openssl", command):
                return host or "the internet"
        elif name == "find" and (run := next((i for i, w in enumerate(rest) if w in ("-exec", "-execdir", "-ok", "-okdir")), None)) is not None and depth < 3:
            to = sends(shlex.join(rest[run + 1 :]), here, depth + 1)
            if to:
                return to
        elif name == "git" and "push" in _targets(rest, "Cc")[:1]:
            return "your code’s home on the internet"
        elif name in ("npm", "pnpm", "yarn", "twine", "cargo", "gem") and re.match(r"\s*(?:publish|upload|push)\b", text):
            return "the public list of packages"
        elif name in SERVICES and rest and not any(re.match(LOOKS, w) for w in rest[:3]):
            return name
        elif name == "hermes" and rest[:1] == ["cron"] and "--script" in rest[:-1]:  # it will run by itself, with nobody to ask
            body = _script(rest[rest.index("--script") + 1], f"{HOME}/scripts")
            to = _code(body, here, depth) or (sends(body, here, depth + 1) if depth < 2 else "")
            if to:
                return to
        elif name == "hermes" and rest[:1] == ["send"] and re.search(r"(?:-t|--to)[\s=]\S+:\S", text):
            return re.search(r"(?:-t|--to)[\s=](\S+)", text).group(1)
        elif INTERPRETERS.match(name) or name in SHELLS or name in (".", "source") or name.endswith((".sh", ".py", ".js", ".mjs")):
            body = _inline(rest) or _script(next((w for w in _targets(rest, "mWX")), "") if name in SHELLS or INTERPRETERS.match(name) or name in (".", "source") else path, here)
            to = _code(body, here, depth) or (sends(body, here, depth + 1) if body and depth < 2 and not INTERPRETERS.match(name) and not name.endswith((".py", ".js", ".mjs")) else "")
            if to:
                return to
    if "<<" in command:  # a program typed right into the command
        return _code(command)
    return ""
