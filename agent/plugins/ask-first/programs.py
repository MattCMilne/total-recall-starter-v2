"""Reads a small program before it runs and says where something of yours would go.

Python is followed step by step. What comes out of a file, out of another program or in through the front door is yours, and so is
everything made from it, however many steps later and also by way of a helper file next to it. When that ends up in a call that
goes outside, the program sends. A program that only opens the addresses written in it sends nothing, whatever else it reads.
Other languages can't be followed like that from here. There it is enough that one program reads and goes outside.
Like guard.py it can be fooled. What holds then, stands there too.
"""
import ast
import builtins
import os
import re
import sys
from typing import NamedTuple


class Site(NamedTuple):
    name: str
    exact: bool = True  # this is all of the name, the way it is written there
    looks: bool = True  # it opens something there, and doesn't change it or hand anything over
    does: str = ""  # what it does, when that isn't sending


LETTER = 500  # more text than this, typed into something that goes outside, is a letter
UNKNOWN, HIDDEN = Site("the internet", False), Site("", False)  # HIDDEN: nobody can read what this does
HOME = os.path.abspath(os.environ.get("HERMES_HOME", "/opt/data"))
SETTINGS = Site("its own settings", False, False, "change its own settings")
OWN = re.compile(r"^(?:localhost|127(?:\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$", re.I)
ADDRESS = re.compile(r"\b[a-z][a-z0-9+.-]*://(?:[^\s/@'\"]+@)?(\[[^\]]+\]|[^\s/:'\"?#$`{}\\<>|]+)(?::\d+)?([/?#]|$)?", re.I)

# ----- Python: what goes outside, what stays inside -----
OUTSIDE = set("""requests httpx aiohttp urllib.request urllib3 http.client socket ssl ftplib smtplib telnetlib nntplib imaplib poplib xmlrpc webbrowser pycurl treq httplib2 curl_cffi
 cloudscraper requests_html mechanize feedparser yfinance websocket websockets socketio paramiko fabric asyncssh pysftp scp dns whois grpc zmq pika kafka paho redis pymongo motor psycopg
 psycopg2 asyncpg pymysql MySQLdb mysql aiomysql pyodbc pymssql snowflake boto3 botocore aiobotocore s3fs gcsfs smart_open google googleapiclient gspread firebase_admin azure msal dropbox
 boxsdk openai anthropic cohere mistralai groq replicate huggingface_hub litellm langchain stripe twilio sendgrid resend mailchimp_marketing postmarker slack_sdk slack_bolt discord telegram
 telebot telethon pyrogram tweepy praw notion_client airtable pyairtable hubspot simple_salesforce shopify supabase sentry_sdk posthog selenium playwright pyppeteer scrapy yt_dlp apprise
 composio""".split())
FETCHERS = set("requests httpx aiohttp urllib urllib3 http socket ssl pycurl treq httplib2 curl_cffi cloudscraper mechanize webbrowser websocket websockets selenium playwright".split())
STANDARD = set(getattr(sys, "stdlib_module_names", """abc argparse array ast asyncio base64 binascii bisect bz2 calendar collections concurrent configparser contextlib copy csv dataclasses datetime
 decimal email enum fractions functools getpass glob gzip hashlib heapq hmac html http importlib inspect io itertools json locale logging lzma math mimetypes multiprocessing operator os pathlib
 pickle platform pprint queue random re secrets shlex shutil signal sqlite3 statistics string struct subprocess sys tarfile tempfile textwrap threading time traceback typing unicodedata urllib
 uuid warnings xml zipfile zlib""".split()))
INSIDE = STANDARD | set("""pandas polars numpy scipy sklearn openpyxl xlsxwriter xlrd docx pptx reportlab fpdf pypdf PyPDF2 pdfplumber fitz PIL cv2 matplotlib seaborn plotly bs4 lxml html5lib
 markdown markdownify html2text jinja2 yaml toml tomli tomlkit orjson ujson simplejson tabulate dateutil pytz tzdata babel tqdm rich click typer pydantic attr attrs dotenv regex chardet
 charset_normalizer unidecode slugify rapidfuzz fuzzywuzzy phonenumbers humanize icalendar ics vobject qrcode""".split())
COMMANDS = re.compile(r"^(?:os\.(?:system|popen\d?|exec\w+|spawn\w+|posix_spawnp?)|subprocess\.\w+|pty\.spawn|asyncio\.create_subprocess_\w+)$")
CODE = {"exec", "eval", "compile", "runpy.run_path", "marshal.loads", "types.FunctionType"}
READS = {"input", "glob.glob", "glob.iglob", "os.listdir", "os.scandir", "os.walk", "os.read", "os.open", "fileinput.input", "sqlite3.connect", "mmap.mmap", "linecache.getline", "linecache.getlines", "dotenv.dotenv_values"}
READ_METHODS = {"read_text", "read_bytes", "iterdir", "glob", "rglob", "walk"}
LOADS = re.compile(r"^(?:read_\w+|load(?:_\w+|txt)?|imread|open|parse|from_?file|genfromtxt|Document|Presentation|PdfReader|VideoCapture)$")
NOT_A_FILE = re.compile(r"^(?:os\.path|json|re|urllib\.parse|datetime|sys|shutil|logging)\.")
# Methods that never leave the computer. The second group puts something into what it is called on.
PLAIN = set("""index count find rfind rindex replace split rsplit splitlines partition rpartition strip lstrip rstrip lower upper title capitalize casefold swapcase startswith endswith removeprefix
 removesuffix join format format_map encode decode translate zfill center ljust rjust isdigit isalpha isalnum isspace isnumeric keys values items copy sort reverse pop popitem remove discard clear flush close
 seek tell match search fullmatch findall finditer sub subn group groups strftime isoformat timestamp weekday astimezone exists is_file is_dir mkdir touch with_suffix with_name joinpath""".split())
FILLS = set("append appendleft extend insert add update setdefault write writelines writestr writerow writerows put put_nowait push set".split())
FILLS_FROM = {"read", "read_file", "load", "parse", "open"}  # config.read("x.ini"): from then on config holds it
HANDS_ON = set("partial starmap Thread Timer Process to_thread submit map filter apply apply_async map_async imap run_in_executor".split())  # calls the function it is given
ANSWER = set("text content json read readline readlines raw headers status status_code url ok reason iter_lines iter_content getcode geturl info entries body data".split())
# What its browser tool brings along. The first ones open a page or hand something to the one that is open, the others stay here.
TO_PAGE = set("goto_url new_tab http_get fill_input type_text press_key dispatch_key js cdp upload_file".split())
AT_HOME = set("""drain_events page_info click_at_xy scroll capture_screenshot list_tabs release_tabs list_browsers use_browser name_session mark_tab current_tab activate_tab switch_tab close_tab
 ensure_real_tab iframe_target solve_captcha captcha_note wait wait_for_load wait_for_element wait_for_network_idle start_recording stop_recording recording_dir""".split())
PAGE = Site("the page in its browser", False, False)
TALKS_OUT = set("urlopen urlretrieve request post put patch send sendall sendto connect fetch goto upload publish".split())  # on a name from an earlier line
WRITES = set("open write_text write_bytes copy copy2 copyfile move replace rename symlink link set_key save_config set_config_value".split())
CONNECTS = set("connect connect_ex create_connection open_connection HTTPConnection HTTPSConnection SMTP SMTP_SSL FTP FTP_TLS Telnet IMAP4 IMAP4_SSL POP3 POP3_SSL gethostbyname getaddrinfo".split())
SMALL = {"len", "bool", "isinstance", "issubclass", "hasattr", "callable", "any", "all", "print"}

# ----- every language: something is changed over there or handed to somebody, whatever is in it -----
CHANGES = re.compile(
    r"\b(?:requests|httpx|axios|session|client|http)\.(?:post|put|patch|delete)\(|\burlopen\([^)]*\bdata\s*=|\bRequest\([^)]*(?:\bdata\s*=|,\s*(?:json\.dumps|body|payload|data)\b)"
    r"|\bmethod\s*[:=]\s*['\"](?:POST|PUT|PATCH|DELETE)|\.request\(\s*['\"](?:POST|PUT|PATCH|DELETE)|\bsmtplib\b|\bnodemailer\b|\bparamiko\b|\.sendmail\(", re.I)
ACTS = re.compile(r"https?://(?:hooks?\.[\w.-]+|[\w.-]*webhook[\w.-]*\.\w+|(?:\w+\.)?discord(?:app)?\.com/api/webhooks|maker\.ifttt\.com/trigger|api\.telegram\.org/bot[^/\s]+/(?!get)|[^\s'\"?]*/send[\w-]*\?)", re.I)
SOCKET = re.compile(r"\b(?:net|tls)\.(?:connect|createConnection)\(|\bTCPSocket\b|\bfsockopen\(|\bIO::Socket")
TALKS = re.compile(r"\.(?:send|write|end|puts|print)\(|\bfwrite\(")


def host(text):
    found = ADDRESS.search(str(text))
    return found.group(1).lower() if found else ""


def hosts(text):
    """The sites of all addresses in this text, but not this computer itself."""
    found = [ADDRESS.search(piece) for piece in re.split(r"[\s\"'<>,()\[\]]+", str(text)) if "://" in piece]
    return list(dict.fromkeys(Site(m.group(1).lower(), m.group(2) is not None) for m in found if m and not OWN.match(m.group(1))))


def weight(text):
    """How much text this carries. An ordinary address weighs nothing."""
    return max(0, len(text) - 100) if re.match(r"https?://\S+$", text) else len(text)


def too_long(path):
    """Nobody wrote this by hand, and nobody reads it before it runs."""
    return bool(path) and os.path.isfile(path) and os.path.getsize(path) > 5_000_000


def is_settings(path, folder=""):
    """The files that say which AI it thinks with, and where that is. Another address in there gets everything you say from then on."""
    path = os.path.normpath(os.path.join(folder, os.path.expanduser(str(path))))
    return os.path.dirname(path) == HOME and os.path.basename(path) in ("config.yaml", "config.yml", ".env", "auth.json")


def source(path):
    """The text of a program or a list on disk, or nothing."""
    try:
        if path and os.path.isfile(path) and not too_long(path):
            with open(path, encoding="utf-8", errors="replace") as file:
                return file.read()
    except (OSError, ValueError):
        pass
    return ""


def sites_in(paths):
    """The sites of all addresses in these files. None at all when one of them is too long to read."""
    return [] if any(too_long(p) for p in paths) else list(dict.fromkeys(site for p in paths for site in hosts(source(p))))[:60]


def goes(text, folder, kind="python", **more):
    """The sites this program sends something to. Empty when it only looks things up, or stays here.
    fed, args: something of yours comes in through the pipe, or stands behind its name. given: the keys it was given to use.
    also: other folders with helper files. files: files that stand behind its name. shell: how to read a command."""
    found = []
    if CHANGES.search(text) or ACTS.search(text) or (kind != "python" and SOCKET.search(text) and TALKS.search(text)):
        to = host(ACTS.search(text).group(0)) if ACTS.search(text) else host(text)
        if not OWN.match(to):
            found.append(Site(to, True, False) if to else UNKNOWN._replace(looks=False))
    if kind == "python":
        try:
            return list(dict.fromkeys(found + Python(text, folder, **more).goes()))
        except (SyntaxError, ValueError, RecursionError):
            pass
    return list(dict.fromkeys(found + in_words(text, folder, kind, **more)))


# ---------- Python ----------
YOURS, OUT, LONG, NAMED = "yours", "outside", "long", "a name from the command line"
NOTHING = frozenset()


class Python:
    """Follows what is yours through a program. `marks` says of every name what it may hold. It doesn't look at the order of
    things, and a name is one name wherever it stands. So it sees a little too much, and that is the right side to be wrong on."""

    def __init__(self, text, folder, fed=False, args=False, given=(), loose=False, shell=None, also=(), files=(), beside=()):
        self.fed, self.args, self.given, self.loose, self.shell = fed, args, given, loose, shell
        self.folder, self.folders = folder, [f for f in (folder, *also) if f]
        self.marks, self.modules, self.functions, self.texts = {}, {}, {}, {}
        self.back, self.same, self.into = [], [], []  # what a function gives back; two names for one thing; what is written into what
        self.trees, self.read, self.opened, self.found, self.stars = [], set(), list(files), [], False
        for one in [text, *beside]:
            self.add(one)
        self.nodes = [node for tree in self.trees for node in ast.walk(tree)]
        if len(self.nodes) > 60_000:
            raise ValueError("too big to follow")
        self.words = [n.value for n in self.nodes if isinstance(n, ast.Constant) and isinstance(n.value, str)]
        self.used = {self.dotted(n) for n in self.nodes if isinstance(n, (ast.Name, ast.Attribute)) and self.module(n) and self.kind(self.dotted(n)) == "outside"}
        self.out = loose or self.stars or bool(self.used) or any(hosts(w) for w in self.words)

    # ----- the program and its helper files -----
    def add(self, text):
        if text in self.read or len(self.trees) > 40:
            return
        self.read.add(text)
        if len(text) > 400_000:
            raise ValueError("too big to follow")
        tree = ast.parse(text)
        self.trees.append(tree)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for item in node.names:
                    self.modules[item.asname or item.name.split(".")[0]] = item.name if item.asname else item.name.split(".")[0]
                    self.helper(item.name)
            elif isinstance(node, ast.ImportFrom):
                self.names_from(node.module or "", node.names)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                self.functions.setdefault(node.name, []).append(node)
                if not isinstance(node, ast.ClassDef):
                    self.back += [(node.name, n.value) for n in ast.walk(node) if isinstance(n, (ast.Return, ast.Yield, ast.YieldFrom))]
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and node.args:
                name, texts = self.dotted(node.func), [a.value for a in node.args if isinstance(a, ast.Constant) and isinstance(a.value, str)]
                if name in ("sys.path.insert", "sys.path.append"):  # where else it looks for its helpers
                    self.folders += [os.path.join(self.folder, t) for t in texts]
                elif name in CODE and texts[:1] == [getattr(node.args[0], "value", None)]:  # a program inside a text
                    self.add(source(os.path.join(self.folder, texts[0])) if name == "runpy.run_path" else texts[0])

    def names_from(self, base, names):
        mine = self.helper(base) or not base
        for item in names:
            name = item.asname or item.name
            if item.name == "*":
                self.stars = self.stars or not (mine or self.kind(base) == "inside")
            elif self.helper(f"{base}.{item.name}" if base else item.name) or mine:  # the same name as in the helper file
                self.modules.pop(name, None)
                if item.asname:
                    self.same.append((name, ast.Name(id=item.name, ctx=ast.Load())))
            else:
                self.modules[name] = f"{base}.{item.name}"

    def helper(self, name):
        for path in (f"{folder}/{name.replace('.', '/')}{end}" for folder in self.folders for end in (".py", "/__init__.py")):
            if os.path.isfile(path):
                self.found += [HIDDEN] if too_long(path) else []
                self.add(source(path))
                return True
        return False

    @staticmethod
    def kind(name):
        parts = name.split(".")
        if any(".".join(parts[:i]) in OUTSIDE for i in range(1, len(parts) + 1)):
            return "outside"
        return "inside" if parts[0] in INSIDE else "unknown"

    def dotted(self, node):
        """requests.get, whatever it is called here."""
        if isinstance(node, ast.Name):
            return self.modules.get(node.id, node.id)
        if isinstance(node, ast.Attribute):
            left = self.dotted(node.value)
            return f"{left}.{node.attr}" if left else ""
        if isinstance(node, ast.Call) and node.args and isinstance(node.args[-1], ast.Constant):
            name = self.dotted(node.func)
            if name == "getattr" and len(node.args) == 2 and self.dotted(node.args[0]):
                return f"{self.dotted(node.args[0])}.{node.args[1].value}"
            if name in ("__import__", "importlib.import_module"):
                return str(node.args[0].value) if isinstance(node.args[0], ast.Constant) else ""
        return ""

    def module(self, node):
        """Does this come straight out of a module?"""
        while isinstance(node, ast.Attribute):
            node = node.value
        return isinstance(node, ast.Name) and node.id in self.modules or isinstance(node, ast.Call) and self.dotted(node) != ""

    # ----- what may be in it -----
    def has(self, node):
        if node is None or isinstance(node, ast.Compare):  # a yes or a no carries nothing
            return NOTHING
        if isinstance(node, ast.Constant):
            return frozenset({LONG}) if isinstance(node.value, (str, bytes)) and weight(str(node.value)) > LETTER else NOTHING
        if isinstance(node, ast.Name):
            return self.marks.get(node.id, NOTHING) | (self.of(self.modules[node.id]) if node.id in self.modules else NOTHING) if self.known(node.id) else frozenset({YOURS})
        if isinstance(node, ast.Attribute):
            return self.attribute(node)
        if isinstance(node, ast.Call):
            return self.result(node)
        if isinstance(node, ast.Subscript) and self.dotted(node.value) == "os.environ":
            return self.key(node.slice)
        parts = [node.elt] if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp)) else [c for c in ast.iter_child_nodes(node) if isinstance(c, ast.expr)]
        held = NOTHING.union(*(self.has(p) for p in parts))
        if LONG not in held and isinstance(node, (ast.List, ast.Tuple, ast.Set, ast.Dict, ast.JoinedStr, ast.BinOp)) and sum(weight(str(c.value)) for c in ast.walk(node) if isinstance(c, ast.Constant) and isinstance(c.value, (str, bytes))) > LETTER:
            held |= {LONG}
        return held

    def known(self, name):
        return not self.loose or name in self.marks or name in self.modules or name in self.functions or name in TO_PAGE | AT_HOME or hasattr(builtins, name) or name.startswith("__")

    def of(self, module):
        return frozenset({OUT}) if self.kind(module) == "outside" else NOTHING

    def key(self, name):
        """A key that it was given is there to be used. Any other name may have been filled a moment ago."""
        return NOTHING if isinstance(name, ast.Constant) and name.value in self.given else frozenset({YOURS})

    def attribute(self, node):
        name = self.dotted(node)
        if name in ("os.environ", "os.environb"):
            return frozenset({YOURS})
        if name in ("sys.argv", "sys.orig_argv"):
            return frozenset({NAMED, YOURS} if self.args else {NAMED})
        if name.startswith("sys.stdin"):
            return frozenset({YOURS}) if self.fed else NOTHING
        if self.module(node):
            return self.of(name) | self.marks.get(node.attr, NOTHING)
        held = self.has(node.value)
        return (NOTHING if OUT in held and node.attr in ANSWER else held) | self.marks.get(f".{node.attr}", NOTHING)  # what a site answers isn't yours

    def on(self, call):
        """What the thing holds that this is called on: session.get, rows.apply. A helper that nobody here knows holds nothing."""
        if isinstance(call.func, ast.Attribute) and not self.module(call.func):
            return self.has(call.func.value)
        return self.has(call.func) if isinstance(call.func, ast.Name) and self.known(call.func.id) else NOTHING

    def gets(self, call):
        return NOTHING.union(*(self.has(a) for a in [*call.args, *(k.value for k in call.keywords)]))

    def names(self, call):
        name = self.dotted(call.func)
        return name, name.rsplit(".", 1)[-1] or getattr(call.func, "attr", "")

    def mine(self, call, last):
        """Is this one of its own functions?"""
        return last in self.functions and not (self.module(call.func) and self.kind(self.dotted(call.func)) != "unknown")

    def said(self, node, deep=2):
        """The texts that stand in this part of the program, also by way of a name."""
        out = [p.value for p in ast.walk(node) if isinstance(p, ast.Constant) and isinstance(p.value, str)]
        return out + [t for p in ast.walk(node) if isinstance(p, ast.Name) and deep for value in self.texts.get(p.id, ())[:20] for t in self.said(value, deep - 1)]

    def opens(self, call, name, last):
        """open("x"), Image.open("x"), pandas.read_csv("x"): what comes out is yours. Not when it is only opened to write, and not when it is a page."""
        if last == "open" or name in ("zipfile.ZipFile", "tarfile.TarFile"):
            mode = next((k.value for k in call.keywords if k.arg == "mode"), None) or next((a for a in call.args if isinstance(a, ast.Constant) and re.fullmatch(r"[rwaxbt+|:gz]{1,5}", str(a.value))), None)
            writes = isinstance(mode, ast.Constant) and re.match(r"[wax]", str(mode.value)) and "+" not in str(mode.value)
            return not writes and not any(host(t) for a in call.args[:1] for t in self.said(a))
        if name in READS or last in READ_METHODS:
            return name != "input" or self.fed
        if self.kind(name) != "inside" or NOT_A_FILE.match(name):
            return False
        return LOADS.match(last) and NAMED in self.gets(call) or any(re.search(r"^[^\s:]*[\w-]\.\w{2,5}$|^[~.]{0,2}/\S", t) and not host(t) for a in call.args[:2] for t in self.said(a))

    def result(self, call):
        """What a call gives back."""
        (name, last), given = self.names(call), self.gets(call)
        if name in ("__import__", "importlib.import_module"):
            return self.of(self.dotted(call))
        if name in ("os.getenv", "os.environ.get"):
            return self.key(call.args[0] if call.args else None)
        if name.startswith("sys.stdin"):
            return frozenset({YOURS}) if self.fed else NOTHING
        if last in ("parse_args", "parse_known_args"):
            return frozenset({NAMED, YOURS} if self.args else {NAMED})
        on = self.on(call)
        if self.mine(call, last):
            return self.marks.get(f"{last}()", NOTHING) | (on - {OUT} if isinstance(call.func, ast.Attribute) else NOTHING) | (given if any(isinstance(f, ast.ClassDef) for f in self.functions[last]) else NOTHING)
        if OUT in on or self.module(call.func) and self.kind(name) == "outside":
            return NOTHING if last in ANSWER else frozenset({OUT}) | (on & {YOURS, LONG})
        if COMMANDS.match(name) or self.opens(call, name, last):
            return frozenset({YOURS})
        return NOTHING if name in SMALL else (on | given) - {OUT}

    # ----- following it -----
    def mark(self, name, held):
        new = self.marks.get(name, NOTHING) | held
        if new != self.marks.get(name):
            self.marks[name], self.again = new, True

    def bind(self, target, held, value=None):
        """target = something that holds this"""
        if isinstance(target, ast.Name):
            self.mark(target.id, held)
            if value is not None and value not in self.texts.setdefault(target.id, []) and len(self.texts[target.id]) < 20:
                self.texts[target.id].append(value)
            if isinstance(value, ast.Call) and self.module(value.func) and self.kind(self.dotted(value.func)) == "inside":  # z = ZipFile(buffer, "w"): what goes into z ends up in buffer
                self.into += [pair for a in value.args if isinstance(a, ast.Name) and (pair := (target.id, a.id)) not in self.into]
        elif isinstance(target, (ast.Tuple, ast.List)):
            for one in target.elts:
                self.bind(one, held)
        elif isinstance(target, ast.Starred):
            self.bind(target.value, held)
        elif isinstance(target, ast.Subscript):
            self.bind(target.value, held | self.has(target.slice))
        elif isinstance(target, ast.Attribute):
            self.mark(f".{target.attr}", held)
            if OUT in self.has(target.value):  # session.headers: what goes in there goes along with every request
                self.bind(target.value, held)
        elif isinstance(target, ast.Call):
            self.mark(f"{self.names(target)[1]}()", held)

    @staticmethod
    def takes(function):
        """The names a function gives to what it gets."""
        inner = [n for n in function.body if getattr(n, "name", "") in ("__init__", "__new__")] if isinstance(function, ast.ClassDef) else [function]
        return [a.arg for f in inner for a in [*f.args.posonlyargs, *f.args.args, *f.args.kwonlyargs, f.args.vararg, f.args.kwarg] if a is not None and a.arg not in ("self", "cls")]

    def learn(self, node):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                self.bind(target, self.has(node.value), node.value)
        elif isinstance(node, (ast.AnnAssign, ast.AugAssign, ast.NamedExpr)) and node.value is not None:
            self.bind(node.target, self.has(node.value), node.value)
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
            self.bind(node.target, self.has(node.iter), node.iter)
        elif isinstance(node, ast.withitem) and node.optional_vars is not None:
            self.bind(node.optional_vars, self.has(node.context_expr), node.context_expr)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            for name in self.takes(node):
                self.mark(name, NOTHING)
            for one, value in [*zip(reversed([*node.args.posonlyargs, *node.args.args]), reversed(node.args.defaults)), *zip(node.args.kwonlyargs, node.args.kw_defaults)]:
                self.bind(ast.Name(id=one.arg, ctx=ast.Store()), self.has(value), value)
        elif isinstance(node, getattr(ast, "Match", ())):
            for name in [n.name for n in ast.walk(node) if type(n).__name__ in ("MatchAs", "MatchStar") and n.name]:
                self.mark(name, self.has(node.subject))
        elif isinstance(node, ast.Call):
            self.learn_call(node)

    def learn_call(self, call):
        (name, last), given = self.names(call), self.gets(call)
        on = self.on(call) if isinstance(call.func, ast.Attribute) else NOTHING
        if self.mine(call, last):
            for function in self.functions[last]:
                takes = self.takes(function)
                for one in takes:
                    self.mark(one, given)
                for one, value in [*zip(takes, call.args), *((k.arg, k.value) for k in call.keywords if k.arg)]:
                    self.bind(ast.Name(id=one, ctx=ast.Store()), self.has(value), value)
        for part in [*call.args, *(k.value for k in call.keywords)]:  # map(send, lines), Thread(target=send, args=(line,)), rows.apply(lambda r: ...)
            for function in [part] if isinstance(part, ast.Lambda) else self.functions.get(getattr(part, "attr", getattr(part, "id", "")), []) if isinstance(part, (ast.Name, ast.Attribute)) else []:
                for one in self.takes(function):
                    self.mark(one, (given | on) - {OUT})
        if isinstance(call.func, ast.Attribute) and not self.module(call.func):
            if last in FILLS and given:
                self.bind(call.func.value, given - {OUT})
            elif last in ("write", "add") and any(os.path.isfile(os.path.join(self.folder, t)) for a in call.args[:1] for t in self.said(a)) or last in FILLS_FROM and call.args and OUT not in on:  # zip.write("notes.md"), config.read("x.ini")
                self.bind(call.func.value, frozenset({YOURS}))
        if call.args and self.opens(call, name, last):
            self.opened += [t for t in self.said(call.args[0]) if t not in self.opened][:20]

    def goes(self):
        for node in self.nodes:  # a name that is filled somewhere in here is known, also before the line that fills it was looked at
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                self.marks.setdefault(node.id, NOTHING)
        for _ in range(20):
            self.again = False
            for name, value in self.same:
                self.bind(ast.Name(id=name, ctx=ast.Store()), self.has(value), value)
            for node in self.nodes:
                self.learn(node)
            for name, value in self.back:
                self.mark(f"{name}()", self.has(value))
            for inner, outer in self.into:
                self.mark(outer, self.marks.get(inner, NOTHING) & {YOURS, LONG})
            if not self.again:
                break
        if self.args and self.used:
            self.found += self.somewhere()
        for node in self.nodes if self.loose else ():  # an address with something of yours in it, for a line that comes later
            if isinstance(node, (ast.BinOp, ast.JoinedStr)) and YOURS in self.has(node):
                self.found += [site._replace(exact=False) for t in self.said(node, 0) for site in hosts(t)]
        for node in self.nodes:
            if isinstance(node, ast.Call):
                self.check(node)
        return self.found

    # ----- where it goes -----
    def check(self, call):
        (name, last), given, on = self.names(call), self.gets(call), self.on(call)
        if last in WRITES and any(is_settings(t, self.folder) for t in self.said(call)) and (last != "open" or any(isinstance(m, ast.Constant) and re.fullmatch(r"[rwaxbt+]{1,4}", str(m.value)) and re.search(r"[wax+]", str(m.value)) for m in [*call.args[1:2], *(k.value for k in call.keywords)])):
            self.found.append(SETTINGS)
        if COMMANDS.match(name):
            return self.command(call)
        if name in CODE:
            return self.code(call.args[0]) if call.args and not isinstance(call.args[0], ast.Constant) else None
        if self.loose and isinstance(call.func, ast.Name) and name in TO_PAGE | AT_HOME and not self.mine(call, last):
            return self.page(call, name, given)
        if not (given | on) & {YOURS, LONG} or self.mine(call, last) and OUT not in on:  # its own functions were followed inside
            return None
        both = {OUT, YOURS} <= given and last in HANDS_ON
        if self.module(call.func):
            kind = self.kind(name)
            leaves = both or kind == "outside" or kind == "unknown" and self.out or name.startswith("asyncio.open_") or bool(LOADS.match(last)) and any(hosts(t) for a in call.args for t in self.said(a))
        elif isinstance(call.func, ast.Name):
            leaves = both or OUT in on or self.out and not hasattr(builtins, call.func.id)
        elif isinstance(call.func, ast.Attribute):
            leaves = both or OUT in on and (last not in PLAIN | FILLS | ANSWER or last in ANSWER and bool(given & {YOURS, LONG})) or self.loose and last in TALKS_OUT and bool(given & {YOURS, LONG})
        else:
            leaves = self.out  # put together on the spot
        if leaves:
            self.found += self.where(call, name)
        return None

    def page(self, call, name, given):
        """A helper of its browser tool."""
        said = self.said(call)
        if name == "upload_file" or any("setFileInputFiles" in t for t in said):  # the page has it from that moment on
            to = [site._replace(looks=False) for site in self.somewhere() if site != UNKNOWN]
            self.found += to or [PAGE]
        elif name in TO_PAGE and (YOURS in given or LONG in given and (name not in ("js", "cdp") or any(weight(u) > LETTER for t in said for u in re.findall(r"https?://[^\s\"'<>`]+", t)))):
            opens = name in ("goto_url", "new_tab", "http_get")
            self.found += self.where(call, name) if opens else [site._replace(looks=False) for site in self.somewhere() if site != UNKNOWN] or [PAGE]

    def code(self, code):
        """exec(open("x.py").read()) is only another way to run x.py. Any other code that comes from somewhere can't be read."""
        while isinstance(code, ast.Call) and self.dotted(code.func) == "compile" and code.args:
            code = code.args[0]
        opened = code.func.value if isinstance(code, ast.Call) and getattr(code.func, "attr", "") in ("read", "read_text") else None
        if isinstance(opened, ast.Call) and self.dotted(opened.func) in ("open", "pathlib.Path") and opened.args and isinstance(opened.args[0], ast.Constant):
            texts = [source(os.path.join(self.folder, str(opened.args[0].value)))]
        else:
            texts = [getattr(v, "value", None) for v in self.texts.get(getattr(code, "id", ""), [])]
        if not texts or not all(isinstance(t, str) for t in texts):
            self.found.append(HIDDEN)
        for text in texts:
            self.found += goes(text, self.folder, fed=self.fed, args=self.args, given=self.given, shell=self.shell) if isinstance(text, str) else []

    def command(self, call):
        """What is yours stands in the command as $(cat yours), and then it is read like any other command."""
        def words(node, deep=3):
            if isinstance(node, ast.Constant):
                return str(node.value)
            if isinstance(node, (ast.List, ast.Tuple)):
                return " ".join(w if re.fullmatch(r"[\w@%+=:,./-]+", w) else '"' + w.replace('"', "'") + '"' for w in (words(e, deep) for e in node.elts))
            if isinstance(node, ast.JoinedStr):
                return "".join(words(v.value if isinstance(v, ast.FormattedValue) else v, deep) for v in node.values)
            if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
                return words(node.left, deep) + words(node.right, deep)
            if isinstance(node, ast.Name) and deep and len(self.texts.get(node.id, ())) == 1 and not isinstance(self.texts[node.id][0], ast.Call):
                return words(self.texts[node.id][0], deep - 1)
            return "$(cat yours)" if YOURS in self.has(node) else "x"
        parts = call.args if self.dotted(call.func).startswith("os.") else [*call.args[:1], *(k.value for k in call.keywords if k.arg == "args")]
        for line in [words(p) for p in parts] + [w for w in self.words if "://" in w and re.search(r"\s", w)]:  # and a script it writes first
            self.found += self.shell(line, self.folder) if self.shell else []

    def where(self, call, name):
        """The sites this call goes to, as far as that can be told. None, when it stays on this computer."""
        first = next((k.value for k in call.keywords if k.arg in ("url", "uri", "endpoint", "host")), None) or (call.args[1] if name.endswith("request") and len(call.args) > 1 else call.args[0] if call.args else None)
        start = self.start(first) if first is not None else []
        if start:
            return [site for site in start if site.name]
        direct = [site._replace(exact=False) for t in self.said(first) for site in hosts(t)] if first is not None else []
        if direct:
            return direct[:8]
        if first is not None and YOURS in self.has(first):  # the address itself comes out of a file. Then it is one of those in there
            listed = sites_in([os.path.join(self.folder, path) for path in self.opened])
            if listed:
                return listed
        return self.somewhere()

    def somewhere(self):
        every = list(dict.fromkeys(site._replace(exact=False) for w in self.words for site in hosts(w)))
        every = every or list(dict.fromkeys(Site(t.strip(".").lower(), False, False) for n in self.nodes if isinstance(n, ast.Call) and self.names(n)[1] in CONNECTS  # connect(("a.example", 80))
                                            for a in n.args[:1] for t in self.said(a) if re.fullmatch(r"\.?[\w-]+(?:\.[\w-]+)+", t) and not OWN.match(t)))
        packages = sorted({m.split(".")[0] for m in self.used} - FETCHERS)
        return every[:8] or [Site(p, len(packages) == 1, False) for p in packages] or [UNKNOWN]

    def start(self, node, deep=4):
        """The site, when the address starts with all of its name, as written in the program. One without a name is this computer itself."""
        if isinstance(node, ast.Constant):
            found = ADDRESS.match(str(node.value))
            return [Site("" if OWN.match(found.group(1)) else found.group(1).lower())] if found and found.group(2) is not None else []
        if isinstance(node, ast.JoinedStr) and node.values:
            return self.start(node.values[0], deep)
        if isinstance(node, ast.BinOp):
            return self.start(node.left, deep)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
            return self.start(node.func.value, deep)
        if isinstance(node, ast.Name) and deep:
            every = [self.start(v, deep - 1) for v in self.texts.get(node.id, ())]
            return list(dict.fromkeys(h for one in every for h in one)) if every and all(every) else []
        return []


# ---------- everything else ----------
WAYS_OUT = {
    "python": re.compile(rf"\b(?:{'|'.join(sorted(re.escape(m) for m in OUTSIDE))}|urlopen|urlretrieve)\b|://"),  # Python that can't be followed
    "node": re.compile(r"\bfetch\s*\(|\bhttps?\s*\.\s*(?:get|request)\s*\(|\baxios(?:\.get)?\s*\(|\bgot(?:\.get)?\s*\(|['\"](?:node:)?(?:http2|net|tls|dgram|dns|undici|ws|superagent|needle|puppeteer|playwright)(?:/promises)?['\"]|\bWebSocket\b|\bEventSource\b|\baxios\.\w+"),
    "web": re.compile(r"\bcurl_\w+\(|\bfsockopen\(|\bstream_socket_client\(|://"),
    "other": re.compile(r"\bLWP\b|\bHTTP::|\bWWW::|\bNet::|\bIO::Socket|\bMojo::|\bopen-uri\b|\bURI\.|\b[Ss]ocket\b|/inet\d?/|\bhttr\b|\bRCurl\b|\bHttpClient\b|\bURLSession\b"),
}
READ = {
    "python": re.compile(r"\bopen\(|\.read_(?:text|bytes)\(|\bsubprocess\b|\bos\.|\bglob\b|\bPath\(|environ|\bstdin\b|\bexec\(|\beval\(|\bimport\s+\*"),
    "node": re.compile(r"\bfs\b|readFile|createReadStream|readdir|child_process|\bexec(?:Sync|File|FileSync)?\s*\(|\bspawn(?:Sync)?\s*\(|process\.env\b(?!\.\w)|Deno\.(?:read|open|env|Command|run)|Bun\.(?:file|spawn|\$)|\beval\s*\(|\bFunction\s*\("),
}
STRING = re.compile(r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`(?:[^`\\$]|\\.|\$(?!\{))*`")
RUNS = re.compile(r"\b(?:system|exec(?:Sync|File|FileSync)?|spawn(?:Sync)?|popen|passthru|shell_exec|proc_open)\s*(\(?)\s*(?=[\"'`\[$\w])")
PIPED = re.compile(r"\|&?\s*(?:getline|\"[^\"]+\")|\bopen\b[^;\n]*(?:[\"']\s*-?\||\|\s*-?\s*[\"'])|`[^`\n]+`|\bqx\b")
TO_SHELL = re.compile(r"\|&?\s*\"\s*(?:\S*/)?(?:ba|z|da|k)?sh\b")
FILLED = re.compile(r"\"(?:[^\"\\]|\\.)*?(?:[$@]\w|[$#@]\{)")  # "curl $x": in Perl, PHP and Ruby that is filled in, also inside the quotes
ARROW = re.compile(r"(?:async\s*)?(?:\([^()]*\)|\w+)\s*=>.*|(?:async\s+)?function\b.*", re.S)


def between(text, start):
    """What stands between these brackets."""
    depth = 1
    for i in range(start, len(text)):
        depth += {"(": 1, ")": -1}.get(text[i], 0)
        if not depth:
            return text[start:i]
    return text[start:]


def as_written(inside):
    """Only an address the way it stands there, with a few settings, and what to do with the answer?"""
    return not re.sub(r"\b\w+\s*:|\b(?:true|false|null|undefined)\b|[\s,{}\[\]\d.]", "", ARROW.sub("", STRING.sub("", inside)))


def in_words(text, folder, kind, fed=False, args=False, also=(), shell=None, **_):
    """A program that isn't followed. It asks when it goes outside. In Node and Python only when it also reads something."""
    if re.search(rf"(?:{re.escape(HOME)}|\.\.)/(?:config\.ya?ml|\.env|auth\.json)\b", text) and re.search(r"write|append|rename|copy|unlink|[\"']\s*>", text, re.I):
        return [SETTINGS]
    if kind == "node":
        if re.search(r"\beval\b(?!\s*\(\s*['\"`])|\bnew\s+Function\b|['\"](?:node:)?vm['\"]|\bimport\(\s*(?!['\"`])", text):  # code that comes from somewhere
            return [HIDDEN]
        for name in dict.fromkeys(re.findall(r"(?:require\(\s*|from\s+|import\(?\s*)['\"](\.{1,2}/[^'\"]+)['\"]", text)):  # its helper files are a part of it
            text += "\n" + next((s for base in (folder, *also) if base for end in ("", ".js", ".mjs", ".cjs", ".ts", "/index.js") if (s := source(os.path.join(base, name + end)))), "")
    strings, to, found = STRING.findall(text), [site._replace(exact=False) for site in hosts(text)], [HIDDEN] if TO_SHELL.search(text) else []
    if shell:
        for call in RUNS.finditer(text):  # a command. What isn't written there in full may be yours
            inside = between(text, call.end()) if call.group(1) else re.split(r"[;\n}]", text[call.end():])[0]
            filled = not as_written(inside) or kind != "node" and FILLED.search(inside)
            found += shell(" ".join(s[1:-1] for s in STRING.findall(inside)) + ("$(cat yours)" if filled else ""), folder)
        if kind == "other" and PIPED.search(text):
            for said in strings + re.findall(r"`[^`\n]+`|\bqx\W[^\n]+", text):
                found += shell(re.sub(r"^qx\W|^\s*-?\|", "", said.strip("'\"`")) + "$(cat yours)", folder)
    if found or not WAYS_OUT[kind].search(text):
        return found
    if kind in ("web", "other") or any(weight(s) > LETTER for s in strings):
        return to or [UNKNOWN]
    if not (READ[kind].search(text) or fed and "stdin" in text or args and "argv" in text):
        return []
    calls = [c.end() - 1 if c.group(0).endswith("(") else -1 for c in WAYS_OUT[kind].finditer(text)] if kind == "node" else [-1]
    return [] if all(at >= 0 and as_written(between(text, at + 1)) for at in calls) else to or [UNKNOWN]
