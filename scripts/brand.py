#!/usr/bin/env python3
"""Brand spelling: the short name is written "Si" (capital S, lower case i).

  python3 scripts/brand.py           fix every page, fragment and customer-facing string
  python3 scripts/brand.py --check   change nothing; list what is still "SI" and exit 1

THE MAP
  Text people read           Si      page text, titles, descriptions, alt text, schema, Maria's chat,
                                     cart labels, order emails, pre-filled WhatsApp messages
  Product keys               SI ...  'SI Gateway', 'SI Water', 'SI Pool', 'SI Smart Pack (n Shellys)'.
                                     Prices, stock, saved carts, Yoco metadata and SI POS match on them
                                     exactly. NEVER rename a key here: show it through a label instead.
  Device and file names      SI-...  WiFi setup name (SI-xxxx-Setup), PDF file names, serial prefixes.

Safe to run any number of times. scripts/build-page.py runs it after building a page.
"""
import pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORD = re.compile(r"\bSI\b(?!-(?![a-z]))")          # "SI", "SI's", "SI-enabled", but not "SI-Setup"
ATTR = re.compile(r'\b(content|alt|aria-label|title|data-title|placeholder)="([^"]*)"')
# JavaScript properties that only hold words for people. `product:` and `stock:` are keys, so they are not here.
JS_LABEL = re.compile(r"\b(label|cartLabel|name|line|optLabel|watchLabel)(:\s*)('[^'\n]*'|\"[^\"\n]*\")")

def fix(t):
    return WORD.sub("Si", t)

def tag(m):
    t = ATTR.sub(lambda a: f'{a[1]}="{fix(a[2])}"', m)
    return re.sub(r'https://wa\.me/[^"\s]*', lambda u: re.sub(r"(?<=%20)SI(?=%20)|(?<=text=)SI(?=%20)", "Si", u[0]), t)

def script(open_tag, body):
    if "ld+json" in open_tag:
        return fix(body)
    body = JS_LABEL.sub(lambda m: m[1] + m[2] + fix(m[3]), body)
    return body.replace('<p class="trade-in">SI installer?', '<p class="trade-in">Si installer?') \
               .replace("subject=SI Portal", "subject=Si Portal")

def page(s):
    out = []
    for part in re.split(r"(<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->|<[^>]+>)", s, flags=re.S):
        if part.startswith("<script"):
            o, b = re.match(r"(<script\b[^>]*>)(.*)", part, re.S).groups()
            out.append(o + script(o, b))
        elif part.startswith("<style") or part.startswith("<!--"):
            out.append(part)
        elif part.startswith("<"):
            out.append(tag(part))
        else:
            out.append(fix(part))
    return "".join(out)

def files():
    for p in [*sorted(ROOT.glob("*.html")), *sorted((ROOT / "scripts/fragments").glob("*.html"))]:
        yield p, page
    for f in ["maria-chat.js", "netlify/functions/trade.js", "netlify/functions/contact.js",
              "assets/products/accessories/can-rs485-splitter.svg"]:
        yield ROOT / f, fix

def main():
    check, left = "--check" in sys.argv, 0
    for p, how in files():
        old = p.read_text(encoding="utf-8")
        new = how(old)
        if new == old:
            continue
        left += 1
        if check:
            n = sum(a != b for a, b in zip(old.split("\n"), new.split("\n")))
            print(f"still SI: {p.relative_to(ROOT)} ({n} lines)")
        else:
            p.write_text(new, encoding="utf-8")
            print("Si", p.relative_to(ROOT))
    if check:
        print("All pages say Si." if not left else "Run: python3 scripts/brand.py")
        sys.exit(1 if left else 0)

if __name__ == "__main__":
    main()
