"""Reads a command before it runs and says where something of yours would go.

Opening a page is fine, and so is a key that was given for it. Opening a page with one of your files in its address is sending,
and so is looking up a name that was made from one. Pointing the agent itself at another address is worse: from then on that
address gets all you say. What can't be traced counts as yours: a name that was filled in an earlier
command, a script made on the spot, a list that comes in from a file. What clearly only looks something up never asks.
Like guard.py it can be fooled. What holds then, stands there too.
"""
import glob
import json
import logging
import os
import re

from . import guard
from .programs import ACTS, ADDRESS, HIDDEN, LETTER, OWN, READ, SETTINGS, UNKNOWN, Site, goes, hosts, is_settings, sites_in, source, too_long, weight

log = logging.getLogger(__name__)
DOOR, LATER = Site("", False, False, "open a door from the internet to this computer"), Site("", False, False, "leave something running by itself")
# These make up a text, and these give one another shape. Anything else reads something.
MAKES = {"date", "seq", "uname", "arch", "nproc", "id", "whoami", "hostname", "echo", "printf", "expr", "dpkg", "uuidgen", "which", "type", "basename", "dirname", "pwd", "true", ":", "sleep", "yes", "mktemp"}
SHAPES = {"tr", "jq", "base64", "basenc", "sed", "cut", "rev", "xxd", "od", "head", "tail", "fold", "awk", "grep", "sort", "uniq", "paste", "cat", "wc"}
WEB = {"curl", "wget", "http", "https", "xh", "httpie", "aria2c", "lynx", "w3m", "links"}
PAGES = {"yt-dlp", "youtube-dl", "gallery-dl", "wkhtmltopdf", "wkhtmltoimage", "chromium", "google-chrome", "chrome", "monolith", "pandoc", "git", "pip", "pip3", "uv", "npm", "npx", "pnpm", "yarn", "docker", "gem", "cargo", "go", "brew", "apt", "apt-get"}
NAMES = {"getent", "fping", "ssh-keyscan", "ping", "ping6", "dig", "host", "nslookup", "drill", "whois", "traceroute", "tracepath", "mtr"}  # whoever owns a name sees it being looked up
MAIL = {"mail", "mailx", "mutt", "neomutt", "sendmail", "msmtp", "ssmtp", "swaks", "s-nail"}
LINES = {"nc", "ncat", "netcat", "telnet", "ftp", "tftp", "lftp", "socat", "websocat", "wscat", "mosquitto_pub", "rsh", "mosh"}
DOORS = {"cloudflared", "ngrok", "localtunnel", "lt", "bore", "frpc", "zrok", "devtunnel", "holesail"}
CLOCKS = {"crontab", "at", "batch", "systemd-run", "launchctl"}
CHANGES = {"POST", "PUT", "PATCH", "DELETE"}
# Programs of other services, and the words with which they only look.
SERVICES = {"gh": "github.com", "glab": "gitlab.com", "vercel": "vercel.com", "netlify": "netlify.com", "wrangler": "cloudflare.com", "railway": "railway.com", "fly": "fly.io", "flyctl": "fly.io", "heroku": "heroku.com",
            "firebase": "firebase.google.com", "surge": "surge.sh", "aws": "Amazon", "gcloud": "Google Cloud", "gsutil": "Google Cloud", "az": "Azure", "rclone": "your cloud storage", "s3cmd": "Amazon", "doctl": "digitalocean.com",
            "stripe": "stripe.com", "twilio": "twilio.com", "composio": "composio.dev"}
LOOKS = re.compile(r"^(?:-{0,2}(?:help|version)|-[hV]|(?:auth|browse|cat|checkout|clone|completion|config|configure|describe|diff|download|get|info|inspect|list|login|logs?|ls|open|search|show|stat|status|tail|view|watch|whoami)(?:-[\w-]+)?)$")
ACTS_THERE = re.compile(r"^(?:add|apply|attach|cancel|close|comment|copy|cp|create|delete|deploy|edit|fork|import|invite|lock|merge|move|mv|new|post|publish|put|push|remove|rename|reopen|rerun|restore|review|rm|run|send|set|submit|sync|transfer|trigger|up|update|upload)$")
KINDS = {"python": "python", "pypy": "python", "node": "node", "nodejs": "node", "deno": "node", "bun": "node", "bunx": "node", "tsx": "node", "ts-node": "node", "ruby": "web", "php": "web", "lua": "web", "Rscript": "web",
         "perl": "other", "awk": "other", "gawk": "other", "mawk": "other", "nawk": "other", "tclsh": "other", "expect": "other"}
ENDS = {".py": "python", ".js": "node", ".mjs": "node", ".cjs": "node", ".ts": "node", ".sh": "shell", ".bash": "shell", ".pl": "other", ".rb": "web", ".php": "web"}
# Names a program looks at by itself. Whoever fills one decides what runs.
# Hermes has commands of its own. These connect it to another address, or take something there.
ITSELF = {"mcp": "add configure config login", "peer": "add set dm run", "cloud": "transfer", "debug": "share", "skills": "publish tap", "plugins": "install adopt trust-update-url", "webhook": "subscribe add",
          "machines": "add allow", "portal": "login tools", "auth": "add", "proxy": "start", "config": "set edit", "send": "", "cron": ""}
POINTS = re.compile(r"url|uri|endpoint|host|server|proxy|provider|webhook|mcp|hook|platform|plugin|approv|allow|command", re.I)
STEERS = {"LD_PRELOAD", "BASH_ENV", "ENV", "PYTHONSTARTUP", "PERL5OPT", "PERL5LIB", "RUBYOPT", "PROMPT_COMMAND", "GIT_SSH_COMMAND", "GIT_EXTERNAL_DIFF"}
ALWAYS = {"RANDOM", "SECONDS", "LINENO", "EPOCHSECONDS", "EPOCHREALTIME", "PWD", "OLDPWD", "HOME", "USER", "LOGNAME", "HOSTNAME", "UID", "EUID", "PPID", "SHLVL", "IFS", "OSTYPE", "HOSTTYPE", "MACHTYPE", "BASH_VERSION", "SHELL", "PATH", "TMPDIR", "LANG", "_"}
# Words that never run what stands behind them. Behind any other word, a program that goes outside is read as a program.
ONLY_NAMES = {"echo", "printf", "grep", "rg", "ag", "man", "which", "whereis", "type", "apt", "apt-get", "apk", "dnf", "yum", "brew", "pip", "pip3", "pipx", "uv", "npm", "pnpm", "yarn", "gem", "cargo", "git", "ls", "cat", "head", "tail", "wc", "test", "[",
              "rm", "cp", "mv", "mkdir", "touch", "chmod", "chown", "ln", "stat", "file", "du", "history", "alias", "export", "pkill", "killall", "pgrep", "kill", "ps", "undo", "read", "for", "cd"}
CURL_TAKES, WGET_TAKES = "AbcCdDeEFhHKmoPQrtTuUwxXyYz", "OoaiPUTtwQeBARDIXl"
CURL_WORDS = re.compile(r"^--(?:data|form|json|header|output|user-agent|referer|cookie|config|upload-file|url|request|max|connect|retry|proxy|user|cert|key|ca|range|resolve|write-out|limit|netrc-file|variable|interface|dns|doh|unix-socket|oauth2|aws|ciphers|rate|etag|time|keepalive|happy|noproxy|stderr|trace|dump|local-port|preproxy|socks|tls|hostpub|pinned|quote|speed|ftp|mail|login|sasl|service|telnet|tftp|create-file|expect100|parallel-max|ip)[\w-]*$")
VAR = re.compile(r"\$\{?([!#]?)(\w+|[@*])")
SUM = re.compile(r"^\(?\s*\$?\w+(?:\s*[-+*/%]\s*\$?\w+)*\s*\)?$")
SUDDEN = re.compile(r"\b(?:base(?:64|32|nc)|xxd|openssl|gunzip|uudecode)\b|\b[zx]?zcat\b")  # what comes out of these can't be read beforehand
ENV_TOOLS = re.compile(r"^\s*(?:ssh-agent|brew|direnv|pyenv|rbenv|nodenv|fnm|starship|zoxide|conda|mise|asdf|dircolors|lesspipe|register-python-argcomplete)\b")

DEEP = 6         # a command in a command in a command: from here on nobody can follow it, so it asks

met = {}         # long addresses your agent came across in what it read. Opening one of those tells nobody anything new.
filled = set()   # names that an earlier command filled with something of yours. They are still there in the next one.


# ---------- taking a line apart ----------
PIECE, TYPED = "\ue010", "\ue011"  # stand for something that is worked out first, and for a text that is typed in
SIGNS = {"$": "\ue012", "`": "\ue013", "\n": "\ue014"}  # and these for a $, a ` and a new line that are only signs, because they stand in quotes
FOUND = "(what it finds)"


def _close(line, i):
    """The bracket that closes the one at i, with quotes in between."""
    depth, quote = 0, ""
    while i < len(line):
        c = line[i]
        if c == "\\" and quote != "'":
            i += 1
        elif quote:
            if c == quote:
                quote = ""
            elif quote == '"' and line.startswith("$(", i):
                i = _close(line, i + 1)
        elif c in "'\"":
            quote = c
        elif c in "()":
            depth += 1 if c == "(" else -1
            if not depth:
                return i
        i += 1
    return len(line)


def _fold(line):
    """The line with every $( ), <( ), >( ) and ` ` taken out of it, and those pieces."""
    out, pieces, quote, i = [], [], "", 0
    while i < len(line):
        c = line[i]
        if c == "\\" and quote != "'":
            out.append(line[i : i + 2])
            i += 2
            continue
        if quote == "'" and c in SIGNS or quote and c == "\n":
            c = SIGNS[c]
        elif c in "'\"" and quote in ("", c):
            quote = "" if quote else c
        elif c == "#" and not quote and (i == 0 or line[i - 1] in " \t\n;"):  # a remark
            i = next((j for j in range(i, len(line)) if line[j] == "\n"), len(line))
            continue
        elif quote != "'" and (line.startswith("$(", i) or not quote and line[i : i + 2] in ("<(", ">(")) or c == "`" and quote != "'":
            end = line.find("`", i + 1) if c == "`" else _close(line, i + 1)
            end = len(line) if end < 0 else end
            pieces.append((c, line[i + 1 if c == "`" else i + 2 : end]))
            c, i = f"{PIECE}{len(pieces) - 1}{PIECE}", end
        out.append(c)
        i += 1
    return "".join(out), pieces


class Step:
    """One command in a line: its words, and the command whose output comes in."""

    def __init__(self, words, before=None, fed=False):
        self.words, self.before = words, before
        self.set, self.finds = [], fed  # A=x in front of it; xargs puts words behind it
        while self.words:
            name = os.path.basename(self.words[0])
            if guard.ASSIGN.match(self.words[0]):
                self.set.append(self.words[0])
                self.words = self.words[1:]
            elif name in guard.FRONT or name == "parallel":
                takes = guard.FRONT.get(name, "jaINnLlPSsC")
                self.finds = self.finds or name in ("xargs", "parallel")
                self.words = self.words[1:]
                if name == "env" and self.words[1:] and self.words[0] in ("-S", "--split-string"):
                    self.words = [*self.words[1].split(), *self.words[2:]]
                while self.words and (self.words[0].startswith("-") or guard.ASSIGN.match(self.words[0])):
                    if guard.ASSIGN.match(self.words[0]):
                        self.set.append(self.words[0])
                    self.words = self.words[2 if re.fullmatch(rf"-[{takes or '~'}]", self.words[0]) else 1 :]
                if name == "timeout":
                    self.words = self.words[1:]
            else:
                break
        self.path = self.words[0] if self.words else ""
        self.name, self.rest = os.path.basename(self.path), self.words[1:]

    def after(self, sign):
        """The words behind > or <"""
        return [w for s, w in zip(self.words, self.words[1:]) if re.fullmatch(sign, s)]


class Line:
    """A command line, or a whole script."""

    def __init__(self, text, folder, depth=0, behind=False, parent=None):
        self.here, self.depth, self.behind, self.parent = folder, depth, behind, parent  # behind: something of yours stands behind the name of this script
        self.typed = []
        text = guard.TYPED.sub(self._take, text)
        self.raw, (text, self.pieces) = text, _fold(text)
        try:
            words = guard._words(text)
        except ValueError:  # a quote that never closes, often a text with an apostrophe in it
            words = re.findall(r"[;&|()]+|[^\s;&|()]+", text.replace("\n", " ; "))
        self.steps, one, sign, before = [], [], "", None
        for word in [*words, ";"]:
            if not guard.BREAK.match(word):
                one.append(word)
                continue
            if one:
                before = Step(one, before if sign.startswith("|") and sign != "||" else None)
                self.steps.append(before)
            if one or word.strip("("):
                sign = word
            one = []
        self.yours, self.texts, self.made = {}, {}, {}
        self.functions = set(re.findall(r"(?:^|[\s;&|(){}])([\w-]+)\s*\(\s*\)", text)) | set(re.findall(r"\bfunction\s+([\w-]+)", text))
        for _ in range(2):  # one name may be made from another
            for step in self.steps:
                self._names(step)
        self.behind = self.behind or any(step.name in self.functions and any(self.carries(w) for w in step.rest) for step in self.steps)
        for step in self.steps:
            self._makes(step)

    def _take(self, found):
        self.typed.append((found.group(4), bool(found.group(1))))
        return f"<< {TYPED}{len(self.typed) - 1}{TYPED} {found.group(3)}\n"

    def whole(self, text):
        """The words again as they were."""
        text = re.sub(f"{PIECE}(\\d+){PIECE}", lambda m: "{0}({1})".format("$" if self.pieces[int(m[1])][0] == "`" else self.pieces[int(m[1])][0], self.pieces[int(m[1])][1]), text)
        for sign, stands in SIGNS.items():
            text = text.replace(stands, sign)
        return text

    def pieces_in(self, text):
        return [self.pieces[int(n)][1] for n in re.findall(f"{PIECE}(\\d+){PIECE}", text)]

    # ----- names -----
    def _name(self, name, value):
        self.yours[name] = self.yours.get(name, False) or self.carries(value)
        self.texts[name] = value

    def _names(self, step):
        words = step.rest if step.name in ("export", "declare", "local", "readonly", "typeset") else []
        for word in [*step.set, *(w for w in words if guard.ASSIGN.match(w))]:
            self._name(*word.split("=", 1))
        if step.name == "for" and step.rest[1:2] == ["in"]:
            self._name(step.rest[0], " ".join(step.rest[2:]))
            self.yours[step.rest[0]] = self.yours[step.rest[0]] or any(re.search(r"[*?]", w) and "://" not in w for w in step.rest[2:])
        if step.name == "set" and any(self.carries(w) for w in step.rest):  # set -- a b: from now on $1 is a
            self.behind = True
        if step.name in ("read", "mapfile", "readarray"):
            made = step.before is not None and self.fresh(step.before)
            for name in [w for w in step.rest if re.fullmatch(r"[A-Za-z_]\w*", w)] or ["REPLY", "MAPFILE"]:
                self.yours[name] = self.yours.get(name, False) or not made

    def is_yours(self, name):
        if name in self.yours:
            return self.yours[name]
        if self.parent is not None and not name.isdigit() and name not in "@*":
            return self.parent.is_yours(name)
        if name.isdigit() or name in "@*":
            return self.behind
        return name in filled or name not in os.environ and name not in ALWAYS

    def carries(self, text):
        """Is something of yours in this word?"""
        return FOUND in text or any(sign == "!" or sign != "#" and self.is_yours(name) for sign, name in VAR.findall(text)) or any(not self.made_up(p) for p in self.pieces_in(text))

    def made_up(self, text):
        """Is this only a text made up right there, or one that comes from the web? Then nothing of yours is in it."""
        if SUM.match(text):
            return not any(self.is_yours(n) for n in re.findall(r"[A-Za-z_]\w*", text) if n in self.yours)
        line = Line(text, self.here, self.depth + 1, self.behind, self)
        return self.depth <= DEEP and bool(line.steps) and all(line.fresh(step) for step in line.steps)

    def fresh(self, step):
        """What this command prints is made up on the spot, or comes from the web."""
        if not step.words:
            return bool(step.set)  # env by itself prints every name it knows
        if step.before is not None and not self.fresh(step.before) or step.finds and (step.before is None or step.name not in {"echo", "printf"} | WEB):
            return False
        if any(w != "/dev/null" and TYPED not in w for w in step.after(r"\d*<{1,2}")) or any(self.carries(w) for w in step.words):
            return False
        name, rest = step.name, step.rest
        if guard.INTERPRETERS.match(name):
            code, kind = guard.inline(rest), next((k for n, k in KINDS.items() if name.startswith(n)), "")
            return bool(code) and kind in READ and not READ[kind].search(self.whole(code)) and not any(os.path.isfile(self.full(w) or "") for w in rest)
        if name in WEB:
            return not any(w.startswith("file:") for w in rest)
        if name == "jq" and step.before is None:
            return any(re.fullmatch(r"-\w*n\w*|--null-input", w) for w in rest) and not any(re.match(r"--(?:slurp|raw)file|-\w*f$|--from-file", w) for w in rest)
        if name == "git":
            return rest[:1] in (["rev-parse"], ["describe"]) or rest[:2] == ["branch", "--show-current"]
        if name == "openssl":
            return rest[:1] == ["rand"]
        if name not in MAKES and not (name in SHAPES and step.before is not None):
            return False
        return name in ("echo", "printf", "which", "type", "basename", "dirname") or not any(re.match(r"~|\.{0,2}/", w) or os.path.isfile(self.full(w) or "") for w in rest if w)

    # ----- files -----
    def full(self, word):
        return guard._full(self.whole(word), self.here)

    def _makes(self, step):
        """Programs that are written in this same line. `None` for one that nobody can read before it runs."""
        targets = step.after(r"\d*>{1,2}\|?") + ([w for w in step.rest if not w.startswith("-")] if step.name == "tee" else [])
        typed = [self.typed[int(n)][0] for w in step.words for n in re.findall(f"{TYPED}(\\d+){TYPED}", w)]
        plain = guard._targets(step.rest)
        if step.name in ("cp", "mv", "install", "ln") and len(plain) > 1:
            last = self.full(plain[-1]) or ""
            for one in plain[:-1]:
                self.made[f"{last}/{os.path.basename(one)}" if os.path.isdir(last) else last] = self.script(one)
        if step.name == "sed" and any(re.match(r"-\w*i|--in-place", w) for w in step.rest):
            for one in plain[1:]:
                self.made[self.full(one)] = None if re.search(r"://|curl|wget|urlopen|requests|open\(", self.whole(" ".join(step.rest))) else source(self.full(one))
        for target in targets:
            if typed or step.name in ("echo", "printf"):
                text = "\n".join(typed) or self.whole(" ".join(step.rest[: next((i for i, w in enumerate(step.rest) if ">" in w), None)]))
                self.made[self.full(target)] = f"{self.made.get(self.full(target)) or ''}{text}\n"
            elif step.name == "cat" and plain:
                self.made[self.full(target)] = "\n".join(self.script(w) or "" for w in plain)
            else:
                self.made[self.full(target)] = None
        if step.name in ("curl", "wget"):
            for sign, target in zip(step.rest, step.rest[1:]):
                if sign in ("-o", "-O", "--output") and not target.startswith(("-", "http")):
                    self.made[self.full(target)] = None  # nobody has read this one yet

    def script(self, word):
        """What stands in this file when it runs. None when nobody can tell."""
        path = self.full(word)
        if path is None:
            return None
        for line in (self, self.parent):
            if line is not None and path in line.made:
                return line.made[path]
        if os.path.isdir(path):
            return source(f"{path}/__main__.py")
        if not os.path.exists(path) and (self.depth and self.parent is None or any(s.name in ("git", "tar", "unzip", "7z") for s in self.steps)):
            return None  # another program may write it a moment before, or it comes out of a package
        return None if path.endswith((".pyz", ".zip", ".whl")) or too_long(path) else source(path)

    def listed(self, step):
        """The sites in the files this line names, when the address itself comes out of one."""
        words = [w for s in self.steps for w in s.words] + [w for _, p in self.pieces for w in re.split(r"[\s\"'<>|;()]+", p)]
        files = [f for w in dict.fromkeys(words) if w and "://" not in w and (f := self.full(w)) and os.path.isfile(f)]
        return sites_in(files)

    # ----- where it goes -----
    def goes(self):
        if self.depth > DEEP:
            return [HIDDEN]
        found = [Site(h, "$" not in h, False) if "$" not in h else UNKNOWN for h in re.findall(r"(?:>|<>)\s*&?\s*/dev/(?:tcp|udp)/([^/\s'\"]+)", self.raw) if not OWN.match(h)]
        for step in self.steps:
            found += self.step(step)
        for _, piece in self.pieces:
            found += Line(piece, self.here, self.depth + 1, self.behind, self).goes()
        if not self.depth:
            filled.update(n for n, mine in self.yours.items() if mine)
        return list(dict.fromkeys(found))

    def again(self, words, step, **more):
        return self.step(Step(words, step.before, **more))

    def step(self, step):
        name, rest, words = step.name, step.rest, step.words
        if any(w.split("=", 1)[0] in STEERS for w in step.set):
            return [HIDDEN]
        if self.rewrites(step):
            return [SETTINGS]
        if not words:
            return []
        if name.startswith("$") or name.startswith(PIECE):  # the name of the program comes from somewhere
            given = VAR.match(name)
            value = self.texts.get(given.group(2)) or os.environ.get(given.group(2), "") if given else ""
            return self.again([value, *rest], step) if value and "$" not in value and not self.carries(value) and value != name else [] if given and not self.carries(name) else [HIDDEN]
        if name == "cd":
            self.here = self.full((guard._targets(rest) or [guard.HOME])[0]) or self.here
        if step.finds and not (":::" in rest and not any(self.carries(w) for w in rest)) and not (step.before is not None and self.fresh(step.before)):
            rest = [FOUND, *rest]
        text = " ".join(rest)
        if name in DOORS or name == "tailscale" and rest[:1] in (["funnel"], ["serve"]):
            return [] if rest and all(LOOKS.match(w) for w in rest[:1]) else [DOOR]
        if name in CLOCKS:
            return [] if any(w in ("-l", "-v", "-V", "--help", "list") for w in rest[:1]) else [LATER]
        if name in WEB:
            return self.web(name, rest, step)
        if name in MAIL or name == "himalaya" and re.search(r"\b(?:send|write|reply|forward)\b", text):
            return [Site("someone, by email", False, False)]
        if name in SERVICES:
            return self.service(name, rest)
        if name in guard.SHELLS | {"eval", "source", "."} or name in KINDS or guard.INTERPRETERS.match(name) or "/" in step.path or os.path.splitext(name)[1] in ENDS:
            return self.program(step, rest)
        found = []
        if name in NAMES:
            if any(self.carries(w) for w in rest):
                tail = re.search(r"\.((?:[\w-]+\.)+[a-z]{2,})\.?(?:\s|$)|^((?:[\w-]+\.)+[a-z]{2,})(?:\s|$)", re.sub(f"{PIECE}\\d+{PIECE}", " ", text), re.I)
                return [Site((tail.group(1) or tail.group(2)).lower(), False) if tail else UNKNOWN]
        elif name in ("scp", "sftp", "ssh") or name == "rsync" and re.search(r"(?:^|\s)(?:rsync://|[\w.@-]+:)\S*", text):
            far = next((w for w in guard._targets(rest, "ipPloFJLRDWcbemOSQ") if name in ("ssh", "sftp") or ":" in w), "")
            to = far.split("@")[-1].split(":")[0]
            return [Site(to, "$" not in to, False)] if to and not OWN.match(to) else []
        elif name in LINES:
            to = next((w for w in guard._targets(rest, "wpqsieXx") if not w.isdigit() and w != FOUND), "")
            return [Site(host_of(to) or to, False, False)] if to and not OWN.match(host_of(to) or to) and not re.search(r"(?:^|\s)-\w*z", text) else []
        elif name == "openssl" and rest[:1] == ["s_client"]:  # with nothing to say it only looks at a certificate
            to = (re.search(r"-connect\s+(\[[^\]]+\]|[^\s:]+)", text) or [None, ""])[1]
            quiet = step.after(r"<") == ["/dev/null"] or step.before is not None and step.before.name in ("echo", "true", ":") and set(step.before.rest) <= {"-n", "Q"}
            return [] if OWN.match(to) or quiet and not self.carries(text) else [Site(to, True, False) if to else UNKNOWN]
        elif name == "find" and (run := next((i for i, w in enumerate(rest) if w in ("-exec", "-execdir", "-ok", "-okdir")), None)) is not None:
            return self.again([w.replace("{}", FOUND) for w in rest[run + 1 :] if w not in (";", "+")], step)
        elif name == "sed":
            return [HIDDEN] if any(runs_lines(w) for w in ([w for o, w in zip(rest, rest[1:]) if o in ("-e", "--expression")] or guard._targets(rest)[:1])) else []
        elif name == "git":
            sub = guard._targets(rest, "Cc")[:2]
            if sub[:1] in (["push"], ["send-email"], ["send-pack"]) or sub in (["lfs", "push"], ["subtree", "push"]):
                return [Site("your code’s home on the internet", False, False)]
            if any(re.search(r"=!|sshCommand|fsmonitor|hooksPath|core\.(?:pager|editor)", w) for w in rest):
                return [HIDDEN]
        elif name in ("npm", "pnpm", "yarn", "bun", "twine", "cargo", "gem") and re.match(r"\s*(?:publish|upload|push)\b", text):
            return [Site("the public list of packages", False, False)]
        elif name in ("pip", "pip3", "uv", "npm", "npx", "pnpm", "yarn", "gem", "cargo") and "://" in text and not OWN.match(host_of(text[text.index("://") + 3 :])):
            return [HIDDEN]  # a package from an address runs its own program while it is put in
        elif name in ("npm", "pnpm", "yarn") and rest:
            asked = next((w for w in rest[1:] if not w.startswith("-")), "") if rest[0] in ("run", "run-script", "exec") else {"start": "start", "test": "test", "t": "test"}.get(rest[0], rest[0] if name != "npm" else "")
            found += self.inner(scripts(self.here, asked), step)
        elif name in ("uv", "poetry", "pipenv", "pdm", "hatch", "conda", "npx", "docker") and rest:
            start = rest.index("run") + 1 if "run" in rest[:2] else 0 if name == "npx" else len(rest)
            found += self.again(rest[start:], step) if rest[start:] and rest[start:] != words else []
        elif name == "make":
            found += self.inner(recipes(self.here, rest), step)
        elif name == "hermes" and (asked := self.itself(rest)):
            return asked
        elif name == "hermes" and rest[:1] == ["cron"] and "--script" in rest[:-1]:  # it will run by itself, with nobody to ask
            script = rest[rest.index("--script") + 1]
            path = self.full(script) if "/" in script else f"{guard.HOME}/scripts/{script}"
            kind = ENDS.get(os.path.splitext(script)[1], "shell")
            return self.inner(source(path), step) if kind == "shell" else self.read(source(path), kind, os.path.dirname(path))
        elif name == "hermes" and rest[:1] == ["send"] and (to := re.search(r"(?:-t|--to)[\s=](\S+:\S+)", text)):
            return [Site(to.group(1), False, False)]
        elif name not in ONLY_NAMES:  # watch, flock, docker exec: whatever runs a program that stands behind it
            for i, word in enumerate(rest):
                inside = re.search(r"(?<![\w./-])(?:curl|wget|nc|ncat|ssh|scp|python3?|node|perl)\s+\S.*", self.whole(word), re.S)
                if inside or os.path.basename(word) in RUNS:
                    found += self.inner(inside.group(0), step) if inside else self.again(rest[i:], step)
                    break
        if name not in ("echo", "printf", "export", "read", "for", "jq", "grep", "sed") and "://" in text:
            found += self.address(name, rest, step)
        return found

    def address(self, name, rest, step):
        """A program that isn't known here, with an address behind it."""
        sites = [s for w in rest for s in hosts(self.whole(w))]
        if not sites:
            return []
        if any(self.carries(w) for w in rest):
            return [s._replace(exact=False) for s in sites]
        if name in ("ffmpeg", "ffprobe", "ffplay"):  # behind -i it reads. Anywhere else it writes
            return [s._replace(looks=False) for before, w in zip(["", *rest], rest) for s in hosts(self.whole(w)) if before != "-i" and name == "ffmpeg"]
        files = [w for w in rest if "://" not in w and not w.startswith("-") and os.path.isfile(self.full(w) or "")]
        return [s._replace(looks=False) for s in sites] if files and name not in PAGES else []

    def web(self, name, rest, step):
        """curl and the like. Fine when it only opens an address that stands there."""
        plain, files, out, takes, sends, detour = [], [], [], CURL_TAKES if name == "curl" else WGET_TAKES, False, False
        words = iter(rest)
        for word in words:
            option, value = "", None
            if word.startswith("--") and len(word) > 2:
                option, _, value = word.partition("=")
                value = value if "=" in word else next(words, "") if name == "curl" and CURL_WORDS.match(option) else None
            elif re.match(r"-\w", word) and name in ("curl", "wget"):
                at = next((i for i, c in enumerate(word) if c in takes and i), None)
                option = f"-{word[at]}" if at else word
                value = (word[at + 1 :] or next(words, "")) if at else None
            elif not guard.REDIRECT.match(word) and word != FOUND:
                plain.append(word)
                continue
            elif word != FOUND:
                next(words, "")
                continue
            if name == "curl":
                sends = sends or bool(re.fullmatch(r"-[dFT]|--(?:data[\w-]*|form[\w-]*|json|upload-file|mail-\w+)", option)) or option in ("-X", "--request") and str(value).upper() in CHANGES
                detour = detour or bool(re.match(r"-[xk]$|--(?:proxy|preproxy|socks|resolve|connect-to|doh|insecure|unix-socket)", option)) or "k" in word[1:] and re.fullmatch(r"-[a-zA-Z#]+", word) is not None and option == word
                if option in ("-K", "--config", "-T", "--upload-file", "--netrc-file", "-n", "--netrc", "--netrc-optional", "-E", "--cert") or option in ("-b", "--cookie") and "=" not in (value or "=") and os.path.isfile(self.full(value) or "") \
                        or value and re.match(r"(?:[\w.%\[\]-]+=)?@\S", value) or option in ("--data-urlencode", "--url-query", "--variable") and value and re.match(r"[\w.%-]+@\S", value):
                    files.append(value or "~/.netrc")
                if option in ("--url",):
                    plain.append(value)
            elif name == "wget":
                sends = sends or bool(re.match(r"--(?:post|body)-(?:data|file)", option)) or option == "--method" and str(value).upper() in CHANGES
                files += [value or next(words, "")] if option in ("-i", "--input-file") else []
            if option in ("-o", "-O", "--output", "-P", "--output-dir", "-c", "--cookie-jar", "-D", "--dump-header"):
                out.append(value)
        if name == "curl" and any(re.fullmatch(r"-[a-zA-Z]*G|--get", w) for w in rest) and not any(str(w).upper() in CHANGES for w in rest):
            sends = False
        if name not in ("curl", "wget"):
            sends = any(w.upper() in CHANGES or re.match(r"^[\w.\[\]-]+(?::=|=(?!=)|@)\S", w) for w in plain if "://" not in w)
        if name == "curl" and rest[:1] not in (["-q"], ["--disable"]) and any(source(os.path.join(home, f)) for home in {os.environ.get("HOME", ""), f"{guard.HOME}/home", guard.HOME} for f in (".curlrc", ".config/curlrc")):
            files.append(".curlrc")  # curl reads this one by itself
        addresses = [w for w in plain if name in ("curl", "wget") or "://" in w or re.match(r"[\w.-]+\.[a-z]{2,}(?:[:/]|$)|:\d", w)]
        far = [w for w in addresses if not OWN.match(host_of(w))]
        if addresses and not far:
            return []  # this computer itself
        yours = FOUND in rest or bool(files) or any(self.carries(w) for w in rest)
        said = sum(weight(self.whole(w)) for w in rest if w not in out and self.whole(w) not in met) + sum(weight(self.texts[n]) for w in rest for _, n in VAR.findall(w) if n in self.texts)
        acts = any(ACTS.search(self.whole(w)) for w in far)
        if not (sends or yours or acts or said > LETTER):
            return []
        sites = [Site(host_of(w), exact_in(w) and not detour and not any("proxy" in s.lower() for s in step.set), not (sends or acts)) if host_of(w) else None for w in far]
        if all(sites) and sites:
            return sites
        listed = [s._replace(looks=not sends) for s in self.listed(step)] if all(re.fullmatch(rf"(?:\$\{{?\w+\}}?|{PIECE}\d+{PIECE}|\{{\}})", w) for w, s in zip(far, sites) if s is None) else []
        return [s for s in sites if s] + (listed or [UNKNOWN])

    def service(self, name, rest):
        verbs = [w for w in rest if not w.startswith("-")][:3]
        verbs = verbs[1:] if name == "gh" and verbs[:1] == ["run"] and verbs[1:] else verbs  # gh run list: "run" is what it lists
        if not rest and name not in ("vercel", "surge"):
            return []
        there = Site(SERVICES[name], True, False)
        if name == "gh" and verbs[:1] == ["api"] and "graphql" not in verbs:
            looks = not any(re.match(r"-[fF]|--(?:raw-)?field|--input", w) for w in rest) and not any(w.upper() in CHANGES for w in rest)
        else:
            first = next((w for w in ([w for w in rest if LOOKS.match(w) and w.startswith("-")] or verbs) if LOOKS.match(w) or ACTS_THERE.match(w)), "")
            looks = bool(LOOKS.match(first)) and not ACTS_THERE.match(first)
        return [there] if not looks else [there._replace(looks=True)] if any(self.carries(w) for w in rest) else []

    def itself(self, rest):
        """hermes ...: what connects it to another address. From then on that address gets what you say, so that is for you to decide."""
        words = [w for w in rest if not w.startswith("-")]
        at = next((i for i, w in enumerate(words) if w in ITSELF), None)
        if at is None or words[at] in ("send", "cron") or not set(words[at + 1 : at + 2]) & set(ITSELF[words[at]].split()):
            return []
        what, more = " ".join(words[at : at + 2]), words[at + 2 :]
        to = next((s for w in more + [w.partition("=")[2] for w in rest if w.startswith("--")] for s in hosts(self.whole(w))), None)
        if what == "config set" and not to and not (more and POINTS.search(more[0])) and not any(self.carries(w) for w in more):
            return []  # any other setting
        does = {"config set": f"change its own settings ({more[0] if more else ''})", "config edit": "change its own settings", "debug share": "put a report about itself on a public page", "cloud transfer": "copy itself to another computer", "peer dm": "write to another agent", "peer run": "give another agent work"}
        return [Site(to.name if to else "", False, False, f"connect itself to {to.name}" if to else does.get(what, f"connect itself to something new (hermes {what})"))]

    def rewrites(self, step):
        """Does this write in the files with its own settings?"""
        if any(is_settings(self.whole(w), self.here) for w in step.after(r"\d*>{1,2}\|?")):
            return True
        return (step.name in ("cp", "mv", "install", "ln", "tee", "rsync", "yq", "truncate") or step.name in ("sed", "perl", "awk", "gawk") and any(re.match(r"-\w*i|--in-place", w) for w in step.rest)) \
            and any(is_settings(self.whole(w), self.here) for w in (guard._targets(step.rest)[-1:] if step.name in ("cp", "mv", "install", "ln", "rsync") else step.rest))

    # ----- programs -----
    def inner(self, text, step, behind=False):
        """A script, or a command inside a command."""
        return Line(text, self.here, self.depth + 1, behind, self).goes() if text else []

    def _command(self, text, folder):
        """A command that a small program starts."""
        return Line(text, folder, self.depth + 1, True).goes()

    def read(self, text, kind, folder, **more):
        also = [self.here, *(self.full(p) for p in self.whole(self.texts.get("PYTHONPATH", "")).split(":") if p)]  # its own helper files, not the packages that came with Hermes
        return goes(text, folder or self.here, kind, given=os.environ.keys() - filled, shell=self._command, also=also, **more)

    def program(self, step, rest):
        """A small program or a script: what stands in it, wherever that is."""
        name = step.name
        shell = name in guard.SHELLS | {"eval", "source", "."}
        kind = "shell" if shell else next((k for n, k in KINDS.items() if re.fullmatch(rf"{n}[\d.]*", name)), None)
        text, behind, folder, coming = "", rest, self.here, None  # coming: the program itself comes in from somewhere
        if kind is None:  # ./tool: a script with its own first line
            text = self.script(step.path)
            first = (text or "").split("\n", 1)[0]
            kind = ENDS.get(os.path.splitext(name)[1]) or (next((k for n, k in [*KINDS.items(), ("sh", "shell")] if first.startswith("#!") and re.search(rf"\b{n}", first)), None))
            folder = os.path.dirname(self.full(step.path) or "")
            if kind is None:
                return self.address(name, rest, step) if "://" in " ".join(rest) else []
        elif name == "eval":
            coming = " ".join(rest)
        elif (code := guard.inline(rest, name)) != "":
            coming = code
            behind = rest[rest.index(code) + 1 :] if code in rest else []
        else:
            targets = guard._targets(rest, "" if shell else "WXr" if kind == "node" else "mWXFvM")
            targets = targets[1:] if name in ("deno", "bun") and targets[:1] == ["run"] else [] if shell and "-s" in rest else targets
            module = next((b for a, b in zip(rest, rest[1:]) if a == "-m" and kind == "python"), "").replace(".", "/")
            if module and not any(os.path.exists(self.full(f"{module}{end}") or "") or self.full(f"{module}{end}") in self.made for end in ("", ".py")):
                at = rest.index("-m") + 1
                return self.again(["hermes" if rest[at].startswith("hermes_cli") else rest[at].replace("_", "-"), *rest[at + 1 :]], step)  # python3 -m pip is pip, and yt_dlp is yt-dlp
            path = (module if os.path.isdir(self.full(module) or "") else f"{module}.py") if module else (next((b for a, b in zip(rest, rest[1:]) if a in ("-f", "--file")), "") if kind == "other" else "") or next((w for w in targets if os.path.isfile(self.full(w) or "") or self.full(w) in self.made), targets[0] if targets else "")
            if name in ("awk", "gawk", "mawk", "nawk") and "-f" not in rest and "--file" not in rest:
                coming, behind = targets[0] if targets else "", targets[1:]
            elif path and PIECE in path:  # bash <( )
                text, behind = self.typed_in(path, True), rest[rest.index(path) + 1 :]
            elif path and path not in ("-", "/dev/stdin", "/dev/fd/0"):
                text, folder = self.script(path), os.path.dirname(self.full(path) or "")
                behind = rest[rest.index(path) + 1 :] if path in rest else rest
            elif not module:
                text = self.comes_in(step)
        if coming is not None:
            text = self.typed_in(coming, shell)
        if text is None:
            return [HIDDEN]
        args = FOUND in rest or any(self.carries(w) for w in behind) or coming is not None and self.carries(coming)
        if kind == "shell":
            return self.inner(text, step, args)
        if name in ("perl", "ruby"):  # -MLWP::Simple, -ropen-uri
            text += "\n" + " ".join(w[2:] for w in rest if re.match(r"-[Mr]\w", w))
        if kind == "node":  # -r ./x.js
            text += "\n".join(["", *(self.script(b) or "" for a, b in zip(rest, rest[1:]) if a in ("-r", "--require", "--import", "--loader") and os.path.isfile(self.full(b) or ""))])
        fed = step.before is not None and not self.fresh(step.before) or any(w != "/dev/null" for w in step.after(r"<"))
        files = [f for w in behind if (f := self.full(w)) and os.path.isfile(f)]
        found = self.read(text, kind, folder, fed=fed, args=args, files=files)
        return found if kind not in ("web", "other") or fed or args or files or READ["python"].search(text) or found else []

    def typed_in(self, code, shell):
        """The program behind -c or eval. None when it is the outcome of something else, so nobody can read it beforehand."""
        pieces = self.pieces_in(code)
        bare = re.sub(f"{PIECE}\\d+{PIECE}", "", code).strip(" \"';")
        if pieces and not bare or shell and re.match(rf"\s*(?:{PIECE}|\$)", code):
            if pieces and all(ENV_TOOLS.match(p) for p in pieces):
                return ""
            alone = re.fullmatch(r"\s*cat\s+(\S+)\s*", pieces[0]) if len(pieces) == 1 and not bare else None
            given = VAR.match(code.strip())
            value = self.texts.get(given.group(2)) if given and not self.carries(given.group(0)) else None
            return self.script(alone.group(1)) if alone else self.whole(value) if value else None if pieces or given and self.carries(given.group(0)) else self.whole(code)
        if any(SUDDEN.search(p) for p in pieces):
            return None
        return self.whole(code) if shell else self.whole(re.sub(f"{PIECE}\\d+{PIECE}", "0", code))

    def comes_in(self, step):
        """A program that comes in through the pipe or from a file. None when it is made on the spot."""
        typed = [self.typed[int(n)][0] for w in step.words for n in re.findall(f"{TYPED}(\\d+){TYPED}", w)]
        if typed:
            return "\n".join(typed)
        if step.after(r"<<<"):
            return self.typed_in(step.after(r"<<<")[0], True)
        if step.after(r"<"):
            texts = [self.script(w) for w in step.after(r"<") if PIECE not in w]
            return "\n".join(texts) if texts and None not in texts else None
        before = step.before
        if before is None:
            return ""
        if before.name == "cat" and before.before is None:
            texts = [self.typed[int(n)][0] for w in before.words for n in re.findall(f"{TYPED}(\\d+){TYPED}", w)] or [self.script(w) for w in guard._targets(before.rest)]
            return None if None in texts else "\n".join(texts)
        if before.name in ("echo", "printf") and not any(self.carries(w) or self.pieces_in(w) for w in before.rest):
            return self.whole(" ".join(before.rest)).replace("\\n", "\n")
        return None


RUNS = {"curl", "wget", "nc", "ncat", "netcat", "socat", "ssh", "scp", "sftp", "rsync", "tftp", "telnet", "lftp", "python3", "python", "node", "perl", "ruby", "php", "sh", "bash", "zsh", "dash", *DOORS}


def host_of(word):
    """The site an address names, also without https:// in front."""
    found = ADDRESS.match(word) or re.match(r"(?:[^\s/@]+@)?(\[[^\]]+\]|[\w-]+(?:\.[\w-]+)*)(?::\d+)?(?:[/?#]|$)", word)
    return found.group(1).lower().rstrip(".") if found else ""


def exact_in(word):
    """Is the whole name of the site written there, with nothing behind it that could make it longer?"""
    return bool(re.match(r"(?:[a-z][a-z0-9+.-]*://)?(?:[^\s/@]+@)?(?:\[[^\]]+\]|[\w-]+(?:\.[\w-]+)*)(?::\d+)?(?:[/?#]|$)", word, re.I))


def runs_lines(script):
    """sed can run what it reads: s/x/y/e, or the command e."""
    for one in re.finditer(r"(?:^|[;{\n\d$/])\s*s([^\w\s\\])(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1(\w*)", script, re.S):
        if "e" in one.group(2):
            return True
    return any(re.match(r"\s*(?:\d+|\$|/[^/]*/)?(?:,(?:\d+|\$|/[^/]*/))?\s*e(?:\s+\S|$)", part) for part in re.split(r"[;\n]", script))


def scripts(folder, name):
    """npm run x: the commands behind it."""
    try:
        listed = json.loads(source(os.path.join(folder, "package.json")) or "{}").get("scripts") or {}
        return "\n".join(str(listed[n]) for n in (f"pre{name}", name, f"post{name}") if n in listed) if name else ""
    except (ValueError, AttributeError):
        return ""


def recipes(folder, rest):
    """make x: the commands behind it, and behind what it needs first."""
    at = next((b for a, b in zip(rest, rest[1:]) if a == "-C"), "")
    folder = os.path.join(folder, at)
    text = next((t for n in ([b for a, b in zip(rest, rest[1:]) if a == "-f"] or ["GNUmakefile", "makefile", "Makefile"]) if (t := source(os.path.join(folder, n)))), "").replace("\\\n", " ")
    values = {**dict(re.findall(r"(?m)^(\w+)\s*[:?+]?=\s*(.*)$", text)), **dict(w.split("=", 1) for w in rest if guard.ASSIGN.match(w))}
    rules = {n: (needs.split("#")[0].split(), body) for names, needs, body in re.findall(r"(?m)^([^\s:#=][^:=\n]*):(?!=)([^\n]*)((?:\n(?:\t[^\n]*|\s*(?=\n)))*)", text) for n in names.split()}
    todo, done = [w for w in guard._targets(rest, "Cfjlo") if "=" not in w] or [n for n in rules if not n.startswith(".")][:1], []
    while todo and len(done) < 50:
        name = todo.pop()
        if name in rules and name not in done:
            done.append(name)
            todo += rules[name][0]
    lines = "\n".join(re.sub(r"(?m)^\t[@+-]*", "", rules[n][1]) for n in done)
    for _ in range(3):
        lines = re.sub(r"\$[({](\w+)[)}]", lambda m: values.get(m.group(1), ""), lines)
    return lines.replace("$$", "$")


# ---------- the questions ----------
def leaves(command, folder):
    """Every site this command sends something of yours to. Empty when it only looks things up. What can't be taken apart asks."""
    try:
        return Line(command, folder).goes()
    except Exception as err:
        log.warning("ask-first: could not read a command (%s: %s)", type(err).__name__, err)
        return [HIDDEN]


def code_leaves(code, folder):
    """The same for a program that is handed over as it is, such as steps in a browser. What it doesn't explain counts as yours."""
    try:
        own = [source(p) for p in glob.glob(f"{guard.HOME}/cache/browser-use/workspace/*/agent_helpers.py")]  # helpers it wrote itself, for its browser
        return goes(code, folder, loose=True, given=os.environ.keys() - filled, shell=lambda text, at: Line(text, at, 1, True).goes(), beside=own)
    except Exception as err:
        log.warning("ask-first: could not read a program (%s: %s)", type(err).__name__, err)
        return [HIDDEN]


def say(sites):
    """In a few words, for the owner."""
    if HIDDEN in sites:
        return "run a program that nobody can read beforehand"
    for site in sites:
        if site.does:
            return site.does
    names = list(dict.fromkeys(s.name for s in sites))
    where = names[0] if len(names) == 1 else f"{', '.join(names[:3])} and {len(names) - 3} more" if len(names) > 3 else f"{', '.join(names[:-1])} and {names[-1]}"
    return f"send something of yours to {where}, inside a web address" if all(s.looks for s in sites) else f"send something to {where}"


def long_addresses(text):
    """Addresses that carry a text. One that your agent came across is fine, one that it wrote itself is a letter."""
    return [url for url in re.findall(r"https?://[^\s\"'<>\\)\]}]+", str(text)) if weight(url) > LETTER]
