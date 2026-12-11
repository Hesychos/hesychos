"""Post-build AES-256-GCM encryptor for Self-talking pages (zero external deps).

Usage:
    python -m zensical build -f mkdocs.yml
    python scripts/encrypt_site.py

Reads password from env var SELF_TALKING_PASSWORD, or from local `.hx-secret` file.
Encrypts all HTML pages under site/self-talking/ and strips self-talking from site/search.json.
"""

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_DIR = ROOT / "site"
TARGET_DIR = SITE_DIR / "self-talking"
SEARCH_JSON = SITE_DIR / "search.json"
SECRET_FILE = ROOT / ".hx-secret"
PBKDF2_ITERS = 100_000

# ---------------- Pure-Python AES-256-GCM (NIST SP 800-38D) ----------------

SBOX = (
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
)
RCON = (0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36)


def _xtime(a: int) -> int:
    return ((a << 1) ^ 0x1B) & 0xFF if (a & 0x80) else (a << 1)


def _expand_key_256(key: bytes) -> list[list[int]]:
    assert len(key) == 32
    w = [list(key[i : i + 4]) for i in range(0, 32, 4)]
    for i in range(8, 60):
        t = list(w[i - 1])
        if i % 8 == 0:
            t = [SBOX[t[1]] ^ RCON[i // 8], SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]
        elif i % 8 == 4:
            t = [SBOX[b] for b in t]
        w.append([w[i - 8][j] ^ t[j] for j in range(4)])
    return [[w[r * 4 + c][row] for c in range(4) for row in range(4)] for r in range(15)]


def _aes256_encrypt_block(block: bytes, rkeys: list[list[int]]) -> bytes:
    s = [block[i] ^ rkeys[0][i] for i in range(16)]
    for rnd in range(1, 15):
        # SubBytes + ShiftRows
        s = [
            SBOX[s[0]],  SBOX[s[5]],  SBOX[s[10]], SBOX[s[15]],
            SBOX[s[4]],  SBOX[s[9]],  SBOX[s[14]], SBOX[s[3]],
            SBOX[s[8]],  SBOX[s[13]], SBOX[s[2]],  SBOX[s[7]],
            SBOX[s[12]], SBOX[s[1]],  SBOX[s[6]],  SBOX[s[11]],
        ]
        if rnd != 14:
            # MixColumns
            for c in range(0, 16, 4):
                a0, a1, a2, a3 = s[c], s[c + 1], s[c + 2], s[c + 3]
                t = a0 ^ a1 ^ a2 ^ a3
                s[c]     ^= t ^ _xtime(a0 ^ a1)
                s[c + 1] ^= t ^ _xtime(a1 ^ a2)
                s[c + 2] ^= t ^ _xtime(a2 ^ a3)
                s[c + 3] ^= t ^ _xtime(a3 ^ a0)
        rk = rkeys[rnd]
        s = [s[i] ^ rk[i] for i in range(16)]
    return bytes(s)


def _gf_mul(x: int, y: int) -> int:
    z = 0
    v = x
    for i in range(127, -1, -1):
        if (y >> i) & 1:
            z ^= v
        if v & 1:
            v = (v >> 1) ^ (0xE1 << 120)
        else:
            v >>= 1
    return z


def _ghash(h: int, data: bytes) -> int:
    y = 0
    for i in range(0, len(data), 16):
        blk = data[i : i + 16]
        if len(blk) < 16:
            blk += b"\x00" * (16 - len(blk))
        y = _gf_mul(y ^ int.from_bytes(blk, "big"), h)
    return y


def aes256_gcm_encrypt(key: bytes, iv: bytes, plaintext: bytes) -> bytes:
    """Returns ciphertext || 16-byte authentication tag (Web Crypto format)."""
    assert len(key) == 32 and len(iv) == 12
    rkeys = _expand_key_256(key)
    h = int.from_bytes(_aes256_encrypt_block(b"\x00" * 16, rkeys), "big")

    j0 = iv + b"\x00\x00\x00\x01"
    ctr = 2
    out = bytearray()
    for i in range(0, len(plaintext), 16):
        chunk = plaintext[i : i + 16]
        ks = _aes256_encrypt_block(iv + ctr.to_bytes(4, "big"), rkeys)
        out.extend(a ^ b for a, b in zip(chunk, ks))
        ctr += 1

    ct = bytes(out)
    pad = (-len(ct)) % 16
    ghash_in = ct + (b"\x00" * pad) + (0).to_bytes(8, "big") + (len(ct) * 8).to_bytes(8, "big")
    s = _ghash(h, ghash_in)
    e_j0 = int.from_bytes(_aes256_encrypt_block(j0, rkeys), "big")
    tag = (s ^ e_j0).to_bytes(16, "big")
    return ct + tag


def encrypt_html_fragment(html_text: str, password: str) -> dict:
    salt = os.urandom(16)
    iv = os.urandom(12)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERS, dklen=32)
    ct_and_tag = aes256_gcm_encrypt(key, iv, html_text.encode("utf-8"))
    return {
        "v": 1,
        "iter": PBKDF2_ITERS,
        "salt": base64.b64encode(salt).decode("ascii"),
        "iv": base64.b64encode(iv).decode("ascii"),
        "ct": base64.b64encode(ct_and_tag).decode("ascii"),
    }


# ---------------- Site HTML & Search Index Processing ----------------

LOCK_UI = """<div class="hx-lock" data-hx-lock>
  <div class="hx-lock-card">
    <svg class="hx-lock-svg" viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">
      <path class="hx-lock-ln" d="M21 29 V21 C21 13 43 13 43 21 V29"/>
      <rect class="hx-lock-ln hx-lock-body" x="14" y="29" width="36" height="26" rx="6"/>
      <circle class="hx-lock-dot" cx="32" cy="40" r="3.5"/>
      <path class="hx-lock-ln" d="M32 43 V49"/>
    </svg>
    <h2 class="hx-lock-title">Self-talking</h2>
    <p class="hx-lock-sub">this room is locked — enter password</p>
    <form class="hx-lock-form" data-hx-lock-form autocomplete="off">
      <input class="hx-lock-input" type="password" data-hx-lock-input placeholder="password..." aria-label="password" required>
      <button class="hx-lock-btn" type="submit">unlock</button>
    </form>
    <p class="hx-lock-err" data-hx-lock-err role="alert"></p>
  </div>
  <script type="application/json" data-hx-cipher>{payload}</script>
</div>"""

ARTICLE_RE = re.compile(
    r'(<article\s+class="md-content__inner\s+md-typeset"[^>]*>)(.*?)(</article>)',
    re.S,
)
PAGE_BAR_RE = re.compile(r'(<div\s+class="hx-page-bar">.*?</div>)', re.S)
TOC_LIST_RE = re.compile(
    r'(<div\s+class="md-sidebar\s+md-sidebar--secondary"[^>]*>.*?<ul\s+class="md-nav__list"[^>]*>)(.*?)(</ul>)',
    re.S,
)


def load_password() -> str:
    pw = os.environ.get("SELF_TALKING_PASSWORD", "").strip()
    if pw:
        return pw
    if SECRET_FILE.exists():
        pw = SECRET_FILE.read_text(encoding="utf-8").strip()
        if pw:
            return pw
    print("ERROR: No password found. Set SELF_TALKING_PASSWORD or create .hx-secret", file=sys.stderr)
    sys.exit(1)


def encrypt_page(html_path: Path, password: str) -> bool:
    src = html_path.read_text(encoding="utf-8")
    if "data-hx-cipher" in src:
        return False

    m = ARTICLE_RE.search(src)
    if not m:
        return False

    inner = m.group(2)
    bar_match = PAGE_BAR_RE.search(inner)
    if bar_match:
        prefix = inner[: bar_match.end()]
        secret_html = inner[bar_match.end() :]
    else:
        prefix = ""
        secret_html = inner

    payload_json = json.dumps(encrypt_html_fragment(secret_html, password), separators=(",", ":"))
    locked_inner = prefix + "\n" + LOCK_UI.replace("{payload}", payload_json) + "\n"
    out = src[: m.start(2)] + locked_inner + src[m.end(2) :]

    # Clear secondary TOC items so subheadings don't leak before unlock (keep scrollwrap for Zensical JS)
    out = TOC_LIST_RE.sub(r"\1\3", out)

    html_path.write_text(out, encoding="utf-8")
    return True


def strip_search_index() -> int:
    if not SEARCH_JSON.exists():
        return 0
    data = json.loads(SEARCH_JSON.read_text(encoding="utf-8"))
    removed = 0
    if isinstance(data, dict) and "items" in data and isinstance(data["items"], list):
        before = len(data["items"])
        data["items"] = [
            it for it in data["items"]
            if not str(it.get("location", "")).startswith("self-talking")
        ]
        removed = before - len(data["items"])
    elif isinstance(data, dict) and "docs" in data and isinstance(data["docs"], list):
        before = len(data["docs"])
        data["docs"] = [
            it for it in data["docs"]
            if not str(it.get("location", "")).startswith("self-talking")
        ]
        removed = before - len(data["docs"])
    if removed:
        SEARCH_JSON.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return removed


# ---------------- Automatic Sub-section Word Cloud Generator ----------------

STOPWORDS = {
    "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "一个", "上", "也",
    "很", "到", "说", "要", "去", "你", "会", "着", "没有", "看", "好", "自己", "这", "那",
    "里", "中", "对", "把", "被", "让", "给", "从", "向", "与", "及", "或", "但", "但是",
    "如果", "因为", "所以", "可以", "这个", "那个", "什么", "怎么", "为什么", "以及", "一些",
    "用来", "展示", "这里", "就是", "还是", "或者", "虽然", "然后", "已经", "比较", "非常",
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
    "not", "but", "you", "your", "into", "about", "def", "return", "int", "str", "true", "false",
}
DOCS_DIR = ROOT / "docs"
MD_CODE_RE = re.compile(r"```.*?```|`[^`]*`", re.S)
MD_LINK_RE = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
MD_ATTR_RE = re.compile(r"\{:[^}]*\}")
EN_WORD_RE = re.compile(r"[A-Za-z][A-Za-z0-9_-]{1,20}")
ZH_SEG_RE = re.compile(r"[\u4e00-\u9fff]{2,}")


ZH_SPLIT_RE = re.compile(r"[的了是在我有和就不都一个这那与及或把被给对从向也很到说要去你会着而且但为之用来吗呢吧啊呀哦嗯]+")
ZH_QUOTED_RE = re.compile(r"[《「“【]([^》」”】]{2,14})[》」”】]")


def _extract_terms(md_text: str) -> Counter:
    """Clean zero-dependency Chinese + English keyword extractor (no fragmented n-grams)."""
    counts: Counter = Counter()
    # Extract frontmatter tags if present, then strip frontmatter
    if md_text.startswith("---"):
        end = md_text.find("---", 3)
        if end != -1:
            fm = md_text[3:end]
            for tm in re.finditer(r"^\s*-\s+(.+)$", fm, re.M):
                tag = tm.group(1).strip().strip("\"'")
                if 2 <= len(tag) <= 16:
                    counts[tag] += 5
            md_text = md_text[end + 3 :]

    md_text = MD_CODE_RE.sub(" ", md_text)
    md_text = MD_ATTR_RE.sub(" ", md_text)
    md_text = MD_LINK_RE.sub(r" \1 ", md_text)
    md_text = re.sub(r"<[^>]+>", " ", md_text)

    # Boost headings, bold/mark phrases, and quoted titles (《...》 / 「...」)
    boosted: list[str] = []
    for m in re.finditer(r"^\s{0,3}#{1,4}\s+(.+)$", md_text, re.M):
        boosted.append(m.group(1))
    for m in re.finditer(r"\*\*([^*]{2,20})\*\*|==([^=]{2,20})==", md_text):
        boosted.append(m.group(1) or m.group(2))
    for m in ZH_QUOTED_RE.finditer(md_text):
        boosted.append(m.group(1))

    def add_text(txt: str, weight: int) -> None:
        for w in EN_WORD_RE.findall(txt):
            lw = w.lower()
            if lw not in STOPWORDS and len(lw) >= 2:
                counts[w if w[0].isupper() else lw] += weight
        for seg in ZH_SEG_RE.findall(txt):
            # Split long Chinese clauses on function words so we only keep clean semantic phrases
            for chunk in ZH_SPLIT_RE.split(seg):
                chunk = chunk.strip()
                if 2 <= len(chunk) <= 6 and chunk not in STOPWORDS:
                    counts[chunk] += weight

    add_text(md_text, 1)
    for b in boosted:
        add_text(b, 3)

    return counts


def inject_wordclouds() -> int:
    """Inject automatic word clouds into every section/subsection index page (excluding self-talking)."""
    if not DOCS_DIR.exists() or not SITE_DIR.exists():
        return 0

    injected = 0
    for idx_md in sorted(DOCS_DIR.rglob("index.md")):
        rel_dir = idx_md.parent.relative_to(DOCS_DIR)
        parts = rel_dir.parts
        # Skip root homepage and private self-talking section
        if not parts or parts[0] in ("self-talking", "study"):
            continue
        # Only inject into subsection index pages (depth >= 2) or Study (which holds notes directly)
        note_files = [
            p for p in sorted(idx_md.parent.rglob("*.md"))
            if p.name != "index.md"
        ]
        # Only show cloud container on leaf/subsection pages (depth >= 2) or sections with direct notes
        direct_notes = [p for p in idx_md.parent.glob("*.md") if p.name != "index.md"]
        if len(parts) < 2 and not direct_notes:
            continue

        site_html = SITE_DIR / rel_dir / "index.html"
        if not site_html.exists():
            continue

        total_counts: Counter = Counter()
        word_href: dict[str, str] = {}
        for nf in note_files:
            txt = nf.read_text(encoding="utf-8", errors="ignore")
            c = _extract_terms(txt)
            rel_note = nf.relative_to(idx_md.parent).with_suffix("")
            href = "/".join(rel_note.parts) + "/"
            for w, n in c.items():
                total_counts[w] += n
                if w not in word_href:
                    word_href[w] = href

        items = [
            {"w": w, "c": n, "href": word_href.get(w, "")}
            for w, n in total_counts.most_common(32)
        ]

        src = site_html.read_text(encoding="utf-8")
        if "data-hx-wordcloud" in src:
            continue
        m = ARTICLE_RE.search(src)
        if not m:
            continue

        payload = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
        cloud_html = (
            '\n<section class="hx-cloud-wrap" data-hx-wordcloud aria-label="notes word cloud">'
            f'<script type="application/json" data-hx-cloud-data>{payload}</script>'
            '</section>\n'
        )
        out = src[: m.end(2)] + cloud_html + src[m.end(2) :]
        site_html.write_text(out, encoding="utf-8")
        injected += 1
    return injected


TZ_CN = timezone(timedelta(hours=8))


def _fmt_dt(dt: datetime) -> tuple[str, str]:
    local = dt.astimezone(TZ_CN)
    return local.strftime("%Y-%m-%d"), local.strftime("%Y-%m-%d %H:%M")


def _parse_iso_or_date(val: str) -> tuple[str, str] | None:
    s = val.strip().strip("\"'")
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=TZ_CN)
        return _fmt_dt(dt)
    except ValueError:
        pass
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?", s)
    if m:
        d = m.group(1)
        t = f"{d} {m.group(2)}" if m.group(2) else d
        return d, t
    return None


def _get_note_dates(md_path: Path) -> tuple[tuple[str, str], tuple[str, str]]:
    """Return ((created_date, created_full), (updated_date, updated_full)) using frontmatter -> git history -> mtime."""
    fm_created = None
    fm_updated = None
    txt = md_path.read_text(encoding="utf-8", errors="ignore")
    if txt.startswith("---"):
        end = txt.find("---", 3)
        if end != -1:
            fm = txt[3:end]
            for line in fm.splitlines():
                m = re.match(r"^\s*(date|created|updated)\s*:\s*(.+?)\s*$", line, re.I)
                if not m:
                    continue
                key = m.group(1).lower()
                parsed = _parse_iso_or_date(m.group(2))
                if not parsed:
                    continue
                if key in ("date", "created") and fm_created is None:
                    fm_created = parsed
                elif key == "updated" and fm_updated is None:
                    fm_updated = parsed

    rel_posix = md_path.relative_to(ROOT).as_posix()
    git_dates: list[tuple[str, str]] = []
    try:
        res = subprocess.run(
            ["git", "log", "--follow", "--format=%aI", "--", rel_posix],
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        )
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                p = _parse_iso_or_date(line)
                if p:
                    git_dates.append(p)
    except Exception:
        pass

    mtime_pair = _fmt_dt(datetime.fromtimestamp(md_path.stat().st_mtime, tz=TZ_CN))

    is_dirty = False
    try:
        st = subprocess.run(
            ["git", "status", "--porcelain", "--", rel_posix],
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        )
        is_dirty = bool(st.stdout.strip())
    except Exception:
        pass

    if git_dates:
        created = fm_created or git_dates[-1]
        updated = fm_updated or (mtime_pair if is_dirty else git_dates[0])
    else:
        created = fm_created or mtime_pair
        updated = fm_updated or mtime_pair

    return created, updated


def inject_note_dates() -> int:
    """Inject created/updated date footer into every note page (excluding index.md and self-talking)."""
    if not DOCS_DIR.exists() or not SITE_DIR.exists():
        return 0

    cal_svg = (
        '<svg class="hx-date-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
        '<rect x="2" y="3.2" width="12" height="10.8" rx="2"/>'
        '<path d="M5 1.8V4.2M11 1.8V4.2M2 6.6H14"/>'
        '</svg>'
    )
    edit_svg = (
        '<svg class="hx-date-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
        '<circle cx="8" cy="8" r="6"/>'
        '<path d="M8 4.6V8.2L10.4 9.8"/>'
        '</svg>'
    )

    injected = 0
    for md_file in sorted(DOCS_DIR.rglob("*.md")):
        if md_file.name == "index.md":
            continue
        rel = md_file.relative_to(DOCS_DIR)
        if not rel.parts or rel.parts[0] == "self-talking":
            continue

        site_html = SITE_DIR / rel.with_suffix("") / "index.html"
        if not site_html.exists():
            continue

        src = site_html.read_text(encoding="utf-8")
        if "data-hx-dates" in src:
            continue
        m = ARTICLE_RE.search(src)
        if not m:
            continue

        (c_date, c_full), (u_date, u_full) = _get_note_dates(md_file)
        modified_html = ""
        if u_date != c_date:
            modified_html = (
                '<span class="hx-date-sep" aria-hidden="true">·</span>'
                f'<span class="hx-date-item" title="修改时间：{u_full}">'
                f'{edit_svg}<span>修改于 <time datetime="{u_full}">{u_date}</time></span></span>'
            )
        dates_html = (
            '\n<div class="hx-note-dates" data-hx-dates aria-label="笔记时间">'
            f'<span class="hx-date-item" title="记录时间：{c_full}">'
            f'{cal_svg}<span>记录于 <time datetime="{c_full}">{c_date}</time></span></span>'
            f'{modified_html}'
            '</div>\n'
        )
        article_body = m.group(2)
        h1_m = re.search(r"<h1\b[^>]*>.*?</h1>", article_body, re.I | re.S)
        if h1_m:
            insert_pos = m.start(2) + h1_m.end()
        else:
            bar_m = re.search(r'<div class="hx-page-bar">.*?</div>', article_body, re.I | re.S)
            insert_pos = m.start(2) + (bar_m.end() if bar_m else 0)
        out = src[:insert_pos] + dates_html + src[insert_pos:]
        site_html.write_text(out, encoding="utf-8")
        injected += 1
    return injected


def main() -> None:
    cloud_count = inject_wordclouds()
    date_count = inject_note_dates()
    password = load_password()
    if not TARGET_DIR.exists():
        print(f"Done. Injected {cloud_count} word cloud(s), {date_count} note date(s). No self-talking directory found.")
        return

    count = 0
    for html_file in sorted(TARGET_DIR.rglob("*.html")):
        if encrypt_page(html_file, password):
            count += 1
            print(f"Encrypted: {html_file.relative_to(ROOT)}")

    removed = strip_search_index()
    print(f"Done. Injected {cloud_count} word cloud(s), {date_count} note date(s); encrypted {count} page(s); removed {removed} search entry(s).")


if __name__ == "__main__":
    main()
