/* ============================================================================
   TaskCat Docs, the editor. Version 2.0.3
   https://github.com/taskcat-dev/taskcat-docs
   MIT License, copyright (c) 2026 TaskCat.

   Plain JavaScript with no dependencies. `text` (markdown) is the single source of truth and
   the page is only a drawing of it: every edit changes `text`, then the changed lines are redrawn.

     MarkdownEditor(surface, options)   one document
     MarkdownTabs(container, options)   the same editor with a list of documents beside it

   docs/reference.md lists the options, the methods and the text format.

   ----------------------------------------------------------------------------
   Icons: Lucide, https://lucide.dev

   ISC License

   Copyright (c) 2026 Lucide Icons and Contributors

   Permission to use, copy, modify, and/or distribute this software for any
   purpose with or without fee is hereby granted, provided that the above
   copyright notice and this permission notice appear in all copies.

   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
   WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
   MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
   ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
   WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
   ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
   OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

   The MIT License (MIT) (for the Lucide icons that come from the Feather project)

   Copyright (c) 2013-present Cole Bemis

   Permission is hereby granted, free of charge, to any person obtaining a copy
   of this software and associated documentation files (the "Software"), to deal
   in the Software without restriction, including without limitation the rights
   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   copies of the Software, and to permit persons to whom the Software is
   furnished to do so, subject to the following conditions:

   The above copyright notice and this permission notice shall be included in all
   copies or substantial portions of the Software.

   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   SOFTWARE.
   ============================================================================ */

  const MDE_VERSION = "2.0.3";
  const MDE_LAST_CHANGE = "Words on a highlight you pick yourself can be read in every theme: the highlight stays as you picked it and the words turn dark or light. Printing: dark themes print dark on white, ticks, bullets, quote bars and highlights print without Background graphics, and a heading stays with its text. Before that, 2.0.0: Choose a format before you type: bold, a colour, a highlight, a size. It holds until you turn it off or move away, goes on to the next line, and is still there after you delete the text that had it. Typing > or # or - in front of bold or coloured text makes the quote, heading or list instead of leaving the mark. Command+Delete stops at the start of the line you see. Themes: Sakura, 70s Snapshot, Expressive, Paper Cutout, Zine, L33T, Redline and Blueprint, a softer Dark, and Zen Dark for pure black (the swatch-book button, which also turns moving decorations off). Pro mode, in Appearance, keeps only the toolbar buttons that open something. Colours, highlights and the rest work in table cells. In Search actions, type note or question for a tinted block, or a colour: highlight #ffcc00. A blank like _____ stays on the page.";

  /* ============================================================================
     Side comments + emoji reactions — the in-document data model (MODULE scope, so
     the static MarkdownEditor.countComments/stripComments AND every editor instance
     share ONE parser). Storage lives in the markdown itself:
       anchor  : @{c:ID}…@{/c:ID}   inline atomic markers (overlap-safe; one pair PER
                 LINE for a multi-line selection, all pairs sharing the same ID).
       comment : %%mdc:ID|state|authorId|authorName|ISO|body%%   (state o=open r=resolved)
       reply   : %%mdc:ID|>PARENT|authorId|authorName|ISO|body%%  (1.12.0: state ">"+parent id; a
                 reply has no anchor of its own, so an older engine reads it as an unanchored comment
                 and hides it, and every path that hides / copies / exports %%mdc lines carries it)
       reaction: %%mdr:ID|emoji|authorId,authorName,ISO;authorId2,…%%  (one line per anchor+emoji)
     escMeta escapes so NO literal % / | / newline (and , ; inside mdr entries) survives in
     any field — the whole-line [^%]* regex then matches ANY body ("scored 50%"), and | / , / ;
     delimit fields unambiguously. The IDs use only [a-z0-9], so the marker regex is delimiter-safe.
     ============================================================================ */
  const MDC_LINE_RE = /^\s*%%mdc:([^%]*)%%\s*$/;
  const MDR_LINE_RE = /^\s*%%mdr:([^%]*)%%\s*$/;
  const CMARK_G_RE  = /@\{(\/?)c:([a-z0-9]{4,})\}/g;   // inline anchor markers (open: group1 empty; close: "/")
  function escMeta(s) {
    return String(s == null ? "" : s)
      .replace(/\\/g, "\\\\").replace(/%/g, "\\p").replace(/\|/g, "\\|")
      .replace(/\n/g, "\\n").replace(/,/g, "\\c").replace(/;/g, "\\s");
  }
  function unescMeta(s) {
    let out = "", i = 0; const str = String(s == null ? "" : s);
    while (i < str.length) {
      const c = str[i];
      if (c === "\\" && i + 1 < str.length) {
        const n = str[i + 1];
        out += n === "p" ? "%" : n === "n" ? "\n" : n === "c" ? "," : n === "s" ? ";" : n === "\\" ? "\\" : n === "|" ? "|" : n;
        i += 2; continue;
      }
      out += c; i++;
    }
    return out;
  }
  // split `str` on unescaped `delim` (a backslash escapes the next char, so "\|" never splits)
  function splitMeta(str, delim) {
    const out = []; let cur = "", i = 0; str = String(str == null ? "" : str);
    while (i < str.length) {
      const c = str[i];
      if (c === "\\" && i + 1 < str.length) { cur += c + str[i + 1]; i += 2; continue; }
      if (c === delim) { out.push(cur); cur = ""; i++; continue; }
      cur += c; i++;
    }
    out.push(cur); return out;
  }
  // Removes ALL comment/reaction syntax: inline anchor markers + whole %%mdc/%%mdr metadata lines.
  // Used for text arriving from OUTSIDE the editor (a text/plain paste can't carry a valid
  // anchor + metadata pair anyway) and by the static MarkdownEditor.stripComments. Copy/paste
  // INSIDE the editor has carried comments since 2026-09-05 — the one-ID-per-doc invariant is
  // kept by re-minting colliding ids on arrival instead (cmtClipboardPayload / importCmtPayload).
  // a %%mdc line's thread parent when it is a REPLY (state ">PARENT"), else null
  function mdcReplyParent(ln) {
    const mm = MDC_LINE_RE.exec(ln); if (!mm) return null;
    const st = splitMeta(mm[1], "|")[1] || "";
    return st[0] === ">" ? (st.slice(1) || null) : null;
  }
  function stripCmtSyntax(md) {
    return String(md == null ? "" : md)
      .replace(/@\{\/?c:[a-z0-9]{4,}\}/g, "")
      .split("\n").filter(ln => !MDC_LINE_RE.test(ln) && !MDR_LINE_RE.test(ln)).join("\n");
  }
  // "11:11 PM Today" for same-day, else "11:11 PM Jul 12".
  function fmtCmtTime(iso) {
    const d = new Date(iso); if (isNaN(d.getTime())) return "";
    const now = new Date();
    const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return sameDay ? time + " Today" : time + " " + d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  // Parse a markdown string into the comment/reaction model. Anchors are paired by ID in
  // document order (FIFO stack per ID), so multi-line (multiple pairs / ID) and even overlap
  // resolve sanely; an unpaired close is ignored. Returns {anchors:Map<id,[{a,b}]>, comments, reactions}.
  //   a = inner start (open-marker END offset); b = inner end (close-marker START offset).
  function scanCmtModel(src) {
    src = String(src == null ? "" : src);
    const openStack = new Map(), anchors = new Map();
    let m; CMARK_G_RE.lastIndex = 0;
    while ((m = CMARK_G_RE.exec(src))) {
      const id = m[2], start = m.index, end = m.index + m[0].length;
      if (m[1] !== "/") { (openStack.get(id) || openStack.set(id, []).get(id)).push(end); }
      else { const st = openStack.get(id); if (st && st.length) { const a = st.pop(); (anchors.get(id) || anchors.set(id, []).get(id)).push({ a, b: start }); } }
    }
    for (const arr of anchors.values()) arr.sort((x, y) => x.a - y.a);
    const comments = [], reactions = [];
    for (const ln of src.split("\n")) {
      let mm;
      if ((mm = MDC_LINE_RE.exec(ln))) {
        const p = splitMeta(mm[1], "|"); const id = unescMeta(p[0] || "");
        const parent = (p[1] || "")[0] === ">" ? (p[1].slice(1) || null) : null;
        if (id) comments.push({ id, parent, state: parent ? "o" : (p[1] === "r" ? "r" : "o"), authorId: unescMeta(p[2] || ""), authorName: unescMeta(p[3] || ""), ts: unescMeta(p[4] || ""), body: unescMeta(p.slice(5).join("|")) });
      } else if ((mm = MDR_LINE_RE.exec(ln))) {
        const p = splitMeta(mm[1], "|"); const id = unescMeta(p[0] || ""), emoji = unescMeta(p[1] || "");
        const users = []; const raw = p.slice(2).join("|");
        if (raw) for (const ent of splitMeta(raw, ";")) { if (!ent) continue; const f = splitMeta(ent, ","); users.push({ id: unescMeta(f[0] || ""), name: unescMeta(f[1] || ""), ts: unescMeta(f[2] || "") }); }
        if (id && emoji) reactions.push({ id, emoji, users });
      }
    }
    return { anchors, comments, reactions };
  }
  // an open comment/reaction that still has a live anchor is "visible"; count open comments for badges.
  function countOpenComments(src) {
    const m = scanCmtModel(src); let n = 0;
    for (const c of m.comments) if (c.state === "o" && m.anchors.has(c.id) && m.anchors.get(c.id).length) n++;
    return n;
  }

  /* Side-comment rail stacking (1.23.2), pure so a Node test can drive it. items: [{ y, h, pos,
     seq }] where y is the anchor's top and h the card's measured height (any one coordinate
     space), pos the anchor's offset in the text and seq the card's creation order. Returns a top
     per item, in input order. Cards go in TEXT order (pos, then seq), never creation order, and
     each sits at its anchor unless the card above it is in the way, then just below that card.
     Nothing is clamped to the viewport: a card whose anchor scrolled off the top stays off the
     top (1.23.1 clamped every such card to the rail's top, so a long doc stacked all of them
     there and pushed the visible ones below the fold). With a focused item, that card sits
     exactly at its anchor; the cards after it stack below it and the cards before it shift UP
     just enough to clear it (Google Docs' behaviour), so the card you clicked is never pushed
     off the screen by its neighbours. */
  function layoutCmtCards(items, gap, focusIdx) {
    const order = items.map((_, i) => i).sort((i, j) => (items[i].pos - items[j].pos) || (items[i].seq - items[j].seq) || (i - j));
    const tops = new Array(items.length);
    let prev = -Infinity;
    for (const i of order) { tops[i] = Math.max(items[i].y, prev); prev = tops[i] + items[i].h + gap; }
    const k = focusIdx == null || focusIdx < 0 ? -1 : order.indexOf(focusIdx);
    if (k < 0) return tops;
    const f = order[k];
    tops[f] = items[f].y;
    prev = tops[f] + items[f].h + gap;
    for (let n = k + 1; n < order.length; n++) { const i = order[n]; tops[i] = Math.max(items[i].y, prev); prev = tops[i] + items[i].h + gap; }
    for (let n = k - 1; n >= 0; n--) { const i = order[n], below = tops[order[n + 1]]; tops[i] = Math.min(tops[i], below - gap - items[i].h); }
    return tops;
  }

  const MDS_LINE_RE = /^\s*%%mds:([^%]*)%%\s*$/;
  const SMARK_G_RE  = /@\{(\/?)(ins|del):([a-z0-9]{4,})\}/g;
  // 1.23.3: a line whose text starts with the CommonMark escape "N\." (a literal "N.", never a list);
  // see olEscLeaf. Zero-width prefixes may sit before the digits — emphasis marks and the hidden
  // style / comment / suggestion markers (bolding or commenting the whole line puts them there) —
  // and the escape still counts as the start of the visible text.
  const OL_ESC_RE = /^((?:[ \t*_]|~~|@\{\/?(?:s:[^}]*|s|c:[a-z0-9]+|ins:[a-z0-9]+|del:[a-z0-9]+)\})*\d+)\\\./;
  // plain-text views (copy, word count) show the literal digit and dot, without the escape
  // (2.0.0: "_{1,3}" repeated gave a row of underscores exponentially many readings, and 40 of them froze the tab)
  function unescOl(ln) { return ln.replace(OL_ESC_RE, "$1."); }

  async function confirmTabDelete(opts, t, ask) {
    if (opts && typeof opts.confirmDelete === "function") {
      try { return (await opts.confirmDelete(t)) === true; } catch (_) { return false; }
    }
    return !!ask('Delete "' + ((t && t.title) || "Untitled") + '"? This can\'t be undone.');
  }
  /* Keyword ORDER matters: paletteFuzzy matches greedily from the first letter it meets, so each
     word people type ("check", "done", "icon", "finalized"; "cut", "scissors", "icon") comes
     before any other keyword holding its first letter, and scores as a clean word-start run. */

  const TAB_QUICK_ICONS = [
    { key: "check", value: "lucide:square-check", name: "check",
      keywords: "check done icon finalized finalised final finished complete completed approved ready tick checkmark tab mark" },
    { key: "scissors", value: "lucide:scissors", name: "scissors",
      keywords: "cut scissors icon trim snip shorten tab mark" },
  ];

  function tabQuickIconRows(opts, tabs, activeId, setIcon) {
    if (!opts || opts.tabMenu === false || typeof opts.onSetEmoji !== "function" || activeId == null) return [];
    const t = (tabs || []).find(x => x.id === activeId);
    return t ? tabQuickIconCommands(t, setIcon) : [];
  }
  function tabQuickIconCommands(tab, setIcon) {
    if (!tab || tab.id == null || typeof setIcon !== "function") return [];
    return TAB_QUICK_ICONS.map(q => {
      const on = tab.emoji === q.value;
      return {
        id: "tabicon-" + q.key, group: "Tab", value: q.value, name: q.name, on,
        title: on ? "Tab icon: remove " + q.name : "Tab icon: " + q.name,
        keywords: q.keywords,
        run: () => setIcon(tab.id, on ? "" : q.value, q),
      };
    });
  }
  // The palette's fuzzy scorer (subsequence, contiguous and word-start runs score higher; -1 = no
  // match). Module-level since 1.24.0 so tests can check what a query finds.
  function paletteFuzzy(q, s) {
    q = q.toLowerCase(); s = (s || "").toLowerCase(); if (!q) return 0;
    let qi = 0, score = 0, prev = -2;
    for (let si = 0; si < s.length && qi < q.length; si++) {
      if (s[si] === q[qi]) { score += (si === prev + 1) ? 3 : 1; if (si === 0 || /\s/.test(s[si - 1])) score += 2; prev = si; qi++; }
    }
    return qi === q.length ? score : -1;
  }

  const LINK_KINDS = {
    doc:     { label: "Google Doc" },
    sheet:   { label: "Google Sheet" },
    slides:  { label: "Google Slides" },
    form:    { label: "Google Form" },
    drive:   { label: "Drive file" },
    folder:  { label: "Drive folder" },
    youtube: { label: "YouTube video" },
  };
  // product-coloured glyphs (24-unit box), drawn here rather than fetched
  const LINK_ICONS_SVG = {
    doc:     '<rect x="4" y="2" width="16" height="20" rx="2.5" fill="#4285f4"/><path d="M8 8.5h8M8 12h8M8 15.5h5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
    sheet:   '<rect x="4" y="2" width="16" height="20" rx="2.5" fill="#0f9d58"/><path d="M7.5 8.5h9v8h-9zM7.5 12.5h9M12 8.5v8" fill="none" stroke="#fff" stroke-width="1.6"/>',
    slides:  '<rect x="3" y="3" width="18" height="18" rx="2.5" fill="#f4b400"/><rect x="6.5" y="8" width="11" height="8" rx="1" fill="none" stroke="#fff" stroke-width="1.9"/>',
    form:    '<rect x="4" y="2" width="16" height="20" rx="2.5" fill="#7248b9"/><circle cx="8.5" cy="9" r="1.2" fill="#fff"/><circle cx="8.5" cy="13" r="1.2" fill="#fff"/><circle cx="8.5" cy="17" r="1.2" fill="#fff"/><path d="M11 9h5M11 13h5M11 17h5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
    drive:   '<path d="M6 2.5h8l5 5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-16A2 2 0 0 1 6 2.5z" fill="#5f6368"/><path d="M14 2.5v5h5" fill="#9aa0a6"/>',
    folder:  '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h5l2 2.5h8A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" fill="#5f6368"/>',
    youtube: '<rect x="2" y="5" width="20" height="14" rx="4" fill="#ff0000"/><path d="M10 9l5.2 3-5.2 3z" fill="#fff"/>',
  };
  // → { kind, id } for a URL Docs would chip, else null
  function linkChipKind(url) {
    let u; try { u = new URL(String(url || "").trim()); } catch (_) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, ""), p = u.pathname;
    const ID = "([A-Za-z0-9_-]{10,})";
    let m;
    if (host === "docs.google.com") {
      m = new RegExp("^/(document|spreadsheets|presentation|forms)/(?:u/\\d+/)?d/(?:e/)?" + ID).exec(p);
      if (m) return { kind: { document: "doc", spreadsheets: "sheet", presentation: "slides", forms: "form" }[m[1]], id: m[2] };
      return null;
    }
    if (host === "drive.google.com") {
      if ((m = new RegExp("^/file/(?:u/\\d+/)?d/" + ID).exec(p))) return { kind: "drive", id: m[1] };
      if ((m = new RegExp("^/drive/(?:u/\\d+/)?folders/" + ID).exec(p))) return { kind: "folder", id: m[1] };
      if (p === "/open" && /^[A-Za-z0-9_-]{10,}$/.test(u.searchParams.get("id") || "")) return { kind: "drive", id: u.searchParams.get("id") };
      return null;
    }
    const YT = /^[A-Za-z0-9_-]{11}$/;
    if (host === "youtu.be") { const id = p.slice(1).split("/")[0]; return YT.test(id) ? { kind: "youtube", id } : null; }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      if (p === "/watch") { const id = u.searchParams.get("v") || ""; return YT.test(id) ? { kind: "youtube", id } : null; }
      if ((m = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(p))) return { kind: "youtube", id: m[1] };
    }
    return null;
  }
  const pctOf = c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
  function linkChipToken(url, title) {
    const u = String(url || "").trim().replace(/[\s{}|]/g, pctOf);
    const t = String(title || "").replace(/[\u0000-\u001F\u007F\s]+/g, " ").trim().replace(/[%{}|<]/g, pctOf);
    return "@{link:" + u + (t ? " " + t : "") + "}";
  }
  // the chip's stored value (between "link:" and "}") → { url, title, kind, id }
  function parseLinkChip(val) {
    val = String(val || ""); const sp = val.indexOf(" ");
    const url = sp < 0 ? val : val.slice(0, sp);
    const title = sp < 0 ? "" : val.slice(sp + 1).replace(/%(25|7B|7D|7C|3C)/gi, m => String.fromCharCode(parseInt(m.slice(1), 16)));
    const k = linkChipKind(url);
    return { url, title, kind: k ? k.kind : null, id: k ? k.id : null };
  }

  const CHIP_TOKEN_RE = /@\{(?:person|date|file|link):[^}\n]*\}/g;
  function chipSpansOf(str) { const out = []; let m; CHIP_TOKEN_RE.lastIndex = 0; while ((m = CHIP_TOKEN_RE.exec(str))) out.push([m.index, m.index + m[0].length]); return out; }
  function closeOutside(spans, cl, again) {
    for (let guard = 0; cl >= 0 && guard < 64; guard++) {
      const sp = spans.find(x => cl > x[0] && cl < x[1]); if (!sp) return cl;
      cl = again(sp[1]);
    }
    return cl;
  }
  function linkChipLabel(val) {
    const p = parseLinkChip(val);
    return p.title || (p.kind ? LINK_KINDS[p.kind].label : p.url);
  }
  // a chip element's face: the product icon, then the title
  function fillLinkChip(el, val) {
    const p = parseLinkChip(val);
    el.textContent = "";
    el.classList.add("chip-link-" + (p.kind || "web"));
    if (p.kind) { const ic = document.createElement("span"); ic.className = "chip-ico"; ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + LINK_ICONS_SVG[p.kind] + "</svg>"; el.appendChild(ic); }
    const t = document.createElement("span"); t.className = "chip-t"; t.textContent = linkChipLabel(val); el.appendChild(t);
  }
  // dp = decimal places kept (default 0: whole percents), min = floor in percent (default 5).
  // 1.23.3: a column drag commits with dp 1 and a 1% floor (its real floor is the column's
  // longest word, enforced during the drag), so a precise drag on a wide table is not rounded by
  // up to half a percent, nor pushed back up to 5%.
  function normalizeCols(ws, dp, min) {
    const MIN = min == null ? 5 : min, f = Math.pow(10, dp || 0), sum = ws.reduce((a, b) => a + b, 0) || 1;
    const q = v => Math.round(v * f) / f;
    const r = ws.map(w => Math.max(MIN, q(w / sum * 100)));
    r[r.length - 1] = q(r[r.length - 1] + 100 - r.reduce((a, b) => a + b, 0));
    if (r[r.length - 1] < MIN) r[r.length - 1] = MIN;
    return r;
  }

  function fitColWidths(px, mins, c, W) {
    const n = px.length, w = px.slice(), minSum = mins.reduce((a, b) => a + b, 0);
    if (minSum >= W) return mins.slice();
    w[c] = Math.max(mins[c], Math.min(px[c], W - (minSum - mins[c])));
    let rest = W - w[c], free = [];
    for (let i = 0; i < n; i++) if (i !== c) free.push(i);
    while (free.length) {
      const base = free.reduce((a, i) => a + (px[i] || 0), 0) || 1;
      const under = free.filter(i => rest * (px[i] || 0) / base < mins[i]);
      if (!under.length) { free.forEach(i => { w[i] = rest * (px[i] || 0) / base; }); rest = 0; break; }
      under.forEach(i => { w[i] = mins[i]; rest -= mins[i]; });
      free = free.filter(i => under.indexOf(i) < 0);
    }
    if (rest > 0) w[c] += rest;   // everyone else at the floor: the grabbed column takes the slack
    return w;
  }

  const CALLOUTS = {
    note:     ["Note", "blue", "#1f6feb", '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>', ""],
    summary:  ["Summary", "teal", "#127d82", '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>', "abstract tldr"],
    info:     ["Info", "blue", "#1f6feb", '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>', ""],
    tip:      ["Tip", "teal", "#127d82", '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>', "hint important"],
    success:  ["Success", "green", "#1e7d4f", '<path d="M20 6 9 17l-5-5"/>', "check done"],
    question: ["Question", "orange", "#b9770e", '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>', "help faq"],
    warning:  ["Warning", "orange", "#b9770e", '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>', "caution attention"],
    failure:  ["Failure", "red", "#c0392b", '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', "fail missing"],
    danger:   ["Danger", "red", "#c0392b", '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>', "error"],
    example:  ["Example", "purple", "#7b3fb0", '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>', ""],
    quote:    ["Quote", "slate", "#4b5563", '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>', "cite"],
    todo:     ["To do", "blue", "#1f6feb", '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>', ""],
    bug:      ["Bug", "red", "#c0392b", '<path d="M12 20v-9"/><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/><path d="M14.12 3.88 16 2"/><path d="M21 21a4 4 0 0 0-3.81-4"/><path d="M21 5a4 4 0 0 1-3.55 3.97"/><path d="M22 13h-4"/><path d="M3 21a4 4 0 0 1 3.81-4"/><path d="M3 5a4 4 0 0 0 3.55 3.97"/><path d="M6 13H2"/><path d="m8 2 1.88 1.88"/><path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>', ""],
  };
  const CALLOUT_MENU = ["note", "question", "tip", "info", "summary", "example", "success", "warning", "failure", "danger"];   // "quote" and the last two are drawn when a document has them
  const CALLOUT_RE = /^(\s*>\s?\[!([A-Za-z][\w-]*)\][+-]?[ \t]*)(.*)$/;
  // a quoted line's own list marker ("> - one", "> 2. two"), in a block or a plain quote: part of the line's hidden
  // marker, drawn like any bullet, number or checkbox.  → [all, indent, marker, space, "x" / " " for a checkbox]
  const BQ_LIST_RE = /^([ \t]*)([-*+]|\d{1,9}\.)([ \t]+)(?:\[([ xX])\][ \t]+)?/;
  function calloutId(type) {   // "faq" → "question"
    const t = String(type || "").toLowerCase(); if (Object.prototype.hasOwnProperty.call(CALLOUTS, t)) return t;
    return Object.keys(CALLOUTS).find(id => CALLOUTS[id][4].split(" ").indexOf(t) >= 0) || "note";
  }
  function calloutName(type) { const t = String(type || "").toLowerCase(), id = calloutId(t); return id === t ? CALLOUTS[id][0] : t.charAt(0).toUpperCase() + t.slice(1).replace(/-/g, " "); }
  function calloutIcon(id) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + CALLOUTS[id][3] + "</svg>"; }
  const SUG_PREFIX_RE = /^(\s*(?:#{1,6}\s+|>\s?(?:\[![A-Za-z][\w-]*\][+-]?[ \t]*|[ \t]*(?:[-*+]|\d{1,9}\.)[ \t]+(?:\[[ xX]\][ \t]+)?)?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+))/;
  function sugMarker(kind, id, close) { return "@{" + (close ? "/" : "") + kind + ":" + id + "}"; }
  function mdsLine(id, u, ts, note) {
    u = u || {};
    return "%%mds:" + escMeta(id) + "|" + escMeta(u.id || "") + "|" + escMeta(u.name || "") + "|" + escMeta(ts || "") + "|" + escMeta(note || "") + "%%";
  }
  // → { markers:[{s,e,id,kind,close,paired}], segs:[{id,kind,os,oe,cs,ce}] (by os),
  //     meta: Map<id,{authorId,authorName,ts,note,ls,le}>, metaLines:[{id,ls,le}], ids:[doc order] }
  //   os/oe = open marker start/end (oe = first inner char), cs/ce = close marker start/end.
  /* Where marker-shaped text is NOT a marker: fenced code, whole-line directives / comments (an
     %%mdc body may quote "@{del:…}"), and inline code spans — the parser shows those literally, so
     the model must not pair, count or resolve them. Sorted, non-overlapping [s,e). */
  function sugSkipRanges(src) {
    const out = [], lines = src.split("\n"), starts = [];
    { let o = 0; for (const ln of lines) { starts.push(o); o += ln.length + 1; } }
    for (let k = 0; k < lines.length; k++) {
      const ln = lines[k], ls = starts[k];
      const f = /^ {0,3}(`{3,}|~{3,})[^`~]*$/.exec(ln);
      if (f) {
        const close = new RegExp("^ {0,3}" + (f[1][0] === "`" ? "`" : "~") + "{" + f[1].length + ",}\\s*$");
        let j = k + 1; while (j < lines.length && !close.test(lines[j])) j++;
        if (j < lines.length) { out.push([ls, starts[j] + lines[j].length]); k = j; continue; }
      }
      if ((/^\s*%%.*%%\s*$/.test(ln) && !MDS_LINE_RE.test(ln)) || /^\s*<!--.*-->\s*$/.test(ln)) { out.push([ls, ls + ln.length]); continue; }
      if (ln.indexOf("`") < 0) continue;
      for (let i = 0; i < ln.length; i++) {
        if (ln[i] !== "`") continue;
        let r = i + 1; while (ln[r] === "`") r++;
        if (r - i > 1) { i = r - 1; continue; }
        const cl = ln.indexOf("`", i + 1); if (cl < 0) break;
        out.push([ls + i, ls + cl + 1]); i = cl;
      }
    }
    return out;
  }

  const STY_G_RE = /@\{s:[^}]*\}|@\{\/s\}/g;
  function styleMarks(src) {
    src = String(src == null ? "" : src);
    const pairs = [], orphans = [];
    if (src.indexOf("@{s:") < 0 && src.indexOf("@{/s}") < 0) return { pairs, orphans };
    // fenced code only (a fence range spans lines; code spans and hidden lines are handled inline)
    const fences = (src.indexOf("```") >= 0 || src.indexOf("~~~") >= 0)
      ? sugSkipRanges(src).filter(r => { const nl = src.indexOf("\n", r[0]); return nl >= 0 && nl < r[1]; }) : [];
    const close = (s, i, n) => {   // findStyleClose, bounded to [i, n)
      let depth = 0;
      while (i < n) {
        if (s[i] === "@" && s[i + 1] === "{") {
          if (s.startsWith("/s}", i + 2) && i + 5 <= n) { if (depth === 0) return i; depth--; i += 5; continue; }
          if (s.startsWith("s:", i + 2)) { depth++; i += 2; continue; }
        }
        i++;
      }
      return -1;
    };
    const scan = (s, i, n, off) => {
      while (i < n) {
        const c = s[i];
        if (c === "@" && s[i + 1] === "{") {
          if (s.startsWith("/s}", i + 2) && i + 5 <= n) { orphans.push({ s: off + i, e: off + i + 5 }); i += 5; continue; }
          if (s.startsWith("s:", i + 2)) {
            const cl = s.indexOf("}", i + 2);
            if (cl > i + 1 && cl < n) {
              const k = close(s, cl + 1, n);
              if (k >= 0) { pairs.push({ os: off + i, oe: off + cl + 1, cs: off + k, ce: off + k + 5 }); scan(s, cl + 1, k, off); i = k + 5; continue; }
              orphans.push({ s: off + i, e: off + cl + 1 }); i = cl + 1; continue;
            }
          }
        }
        if (c === "%" && s[i + 1] === "%") { const cl = s.indexOf("%%", i + 2); if (cl > i + 1 && cl + 2 <= n) { i = cl + 2; continue; } }
        if (c === "<" && s.startsWith("!--", i + 1)) { const cl = s.indexOf("-->", i + 4); if (cl >= i + 4 && cl + 3 <= n) { i = cl + 3; continue; } }
        if (c === "`") {
          let r = i + 1; while (r < n && s[r] === "`") r++;
          if (r - i > 1) { i = r; continue; }
          const cl = s.indexOf("`", i + 1); if (cl > i && cl < n) { i = cl + 1; continue; }
        }
        i++;
      }
    };
    let fi = 0, off = 0;
    for (const ln of src.split("\n")) {
      while (fi < fences.length && fences[fi][1] < off) fi++;
      if (!(fi < fences.length && fences[fi][0] <= off)) scan(ln, 0, ln.length, off);
      off += ln.length + 1;
    }
    pairs.sort((x, y) => x.os - y.os); orphans.sort((x, y) => x.s - y.s);
    return { pairs, orphans };
  }
  /* A user edit over [a,b) (a delete, a cut, typing or pasting over a selection) that takes ONE
     marker of a pair keeps that marker, so the text left in the span keeps its colour and the
     source never holds an orphan; a pair with both markers in the range goes with it. An edge
     inside a marker snaps outward. → { a, b, close, open }: the kept closing and opening markers,
     each in source order (a kept close always comes before a kept open: their partners lie
     outside the range on opposite sides). */
  function styleKeep(src, a, b) {
    const M = styleMarks(src), marks = M.orphans.slice();
    for (const p of M.pairs) marks.push({ s: p.os, e: p.oe }, { s: p.cs, e: p.ce });
    for (const mk of marks) { if (a > mk.s && a < mk.e) a = mk.s; if (b > mk.s && b < mk.e) b = mk.e; }
    const closes = [], opens = [];
    for (const p of M.pairs) {
      const oIn = p.os >= a && p.oe <= b, cIn = p.cs >= a && p.ce <= b;
      if (oIn && !cIn) opens.push(p); else if (cIn && !oIn) closes.push(p);
    }
    closes.sort((x, y) => x.cs - y.cs);
    return { a, b, close: closes.map(p => src.slice(p.cs, p.ce)).join(""), open: opens.map(p => src.slice(p.os, p.oe)).join("") };
  }
  // What edit() writes for a user edit replacing [a,b) with `ins`: → { a, b, ins, lead }, where the
  // returned ins carries the kept markers and lead is how far it pushes a caret at the insert's end.
  // A span never crosses a line, so an insert with newlines that lands inside open spans (pasting
  // two paragraphs into a coloured run) closes them before each newline and reopens them after it:
  // the pasted lines take the run's colour, as typing there would, and every line stays balanced.
  function styleSplice(src, a, b, ins) {
    const k = styleKeep(src, a, b);
    a = k.a; b = k.b;
    let body = ins;
    if (ins.indexOf("\n") >= 0) {
      const open = styleMarks(src).pairs.filter(p => p.oe <= a && p.cs >= a);   // open at a, outermost first
      if (open.length) body = ins.split("\n").join("@{/s}".repeat(open.length) + "\n" + open.map(p => src.slice(p.os, p.oe)).join(""));
    }
    return { a, b, ins: body + k.close + k.open, lead: body.length - ins.length };
  }
  /* After a delete, on the line(s) [lo,hi] touches: drop every orphan style marker, and every span
     left EMPTY (repeated, so an emptied nest goes too), except the empty span the caret sits in
     (car === its inner position), where typing carries on in its colour as in Docs and Word; it is
     invisible and goes with the next delete on its line. Only the touched line(s), never the rest
     of a saved document. → { text, car }. */
  // 1.25.2: `ins` without its unpaired style markers (a copied fragment of a run carries one)
  function styleStripOrphans(ins) {
    if (ins.indexOf("@{") < 0) return ins;
    const o = styleMarks(ins).orphans;
    for (let k = o.length - 1; k >= 0; k--) ins = ins.slice(0, o[k].s) + ins.slice(o[k].e);
    return ins;
  }
  function styleSweep(src, lo, hi, car) {
    for (let guard = 0; guard < 50; guard++) {
      const ls = lo > 0 ? src.lastIndexOf("\n", lo - 1) + 1 : 0;
      let le = src.indexOf("\n", hi); if (le < 0) le = src.length;
      const M = styleMarks(src), cuts = [];
      for (const o of M.orphans) if (o.s >= ls && o.s <= le) cuts.push([o.s, o.e]);
      for (const p of M.pairs) if (p.os >= ls && p.os <= le && p.oe === p.cs && car !== p.oe) cuts.push([p.os, p.oe], [p.cs, p.ce]);
      if (!cuts.length) break;
      cuts.sort((x, y) => y[0] - x[0]);
      const re = (q, s, e) => (q >= e ? q - (e - s) : q > s ? s : q);
      for (const [s, e] of cuts) { src = src.slice(0, s) + src.slice(e); car = re(car, s, e); lo = re(lo, s, e); hi = re(hi, s, e); }
    }
    return { text: src, car };
  }
  function scanSugModel(src) {
    src = String(src == null ? "" : src);
    const stack = new Map(), segs = [], markers = [];
    const skip = src.indexOf("@{") >= 0 && (src.indexOf("`") >= 0 || src.indexOf("%%") >= 0 || src.indexOf("<!--") >= 0) ? sugSkipRanges(src) : [];
    let si = 0;
    let m; SMARK_G_RE.lastIndex = 0;
    while ((m = SMARK_G_RE.exec(src))) {
      while (si < skip.length && skip[si][1] <= m.index) si++;
      if (si < skip.length && skip[si][0] <= m.index) continue;
      const mk = { s: m.index, e: m.index + m[0].length, close: m[1] === "/", kind: m[2], id: m[3], paired: false };
      markers.push(mk);
      const key = mk.kind + ":" + mk.id;
      if (!mk.close) { (stack.get(key) || stack.set(key, []).get(key)).push(mk); continue; }
      const st = stack.get(key);
      if (st && st.length) { const o = st.pop(); o.paired = mk.paired = true; segs.push({ id: mk.id, kind: mk.kind, os: o.s, oe: o.e, cs: mk.s, ce: mk.e }); }
    }
    segs.sort((x, y) => x.os - y.os);
    const meta = new Map(), metaLines = [];
    let off = 0;
    for (const ln of src.split("\n")) {
      const mm = MDS_LINE_RE.exec(ln);
      if (mm) {
        const p = splitMeta(mm[1], "|"), id = unescMeta(p[0] || "");
        if (id) {
          metaLines.push({ id, ls: off, le: off + ln.length });
          if (!meta.has(id)) meta.set(id, { authorId: unescMeta(p[1] || ""), authorName: unescMeta(p[2] || ""), ts: unescMeta(p[3] || ""), note: unescMeta(p.slice(4).join("|")), ls: off, le: off + ln.length });
        }
      }
      off += ln.length + 1;
    }
    const ids = []; const seen = new Set();
    for (const sg of segs) if (!seen.has(sg.id)) { seen.add(sg.id); ids.push(sg.id); }
    return { markers, segs, meta, metaLines, ids };
  }
  // one suggestion per id: { id, del:[segs], ins:[segs], authorId, authorName, ts, note, from, to }
  function sugList(src) {
    const M = scanSugModel(src), by = new Map();
    for (const sg of M.segs) {
      let s = by.get(sg.id);
      if (!s) { const md = M.meta.get(sg.id) || {}; s = { id: sg.id, del: [], ins: [], authorId: md.authorId || "", authorName: md.authorName || "", ts: md.ts || "", note: md.note || "", from: sg.os, to: sg.ce }; by.set(sg.id, s); }
      s[sg.kind].push(sg); s.from = Math.min(s.from, sg.os); s.to = Math.max(s.to, sg.ce);
    }
    return M.ids.map(id => by.get(id));
  }
  function sugMerge(iv) {
    iv = iv.filter(x => x[1] > x[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [];
    for (const x of iv) { const L = out[out.length - 1]; if (L && x[0] <= L[1]) L[1] = Math.max(L[1], x[1]); else out.push([x[0], x[1]]); }
    return out;
  }
  /* What resolving does, as source intervals to CUT (merged, ascending). mode:
       "accept"  — every marker, the del contents, the sidecars
       "reject"  — every marker, the ins contents, the sidecars
       "written" — markers and sidecars only (the text as it reads with every mark visible)
     `ids` (a Set) restricts it to those suggestions. A line whose every non-space content char is
     cut, by at least one content cut, goes whole (prefix and one newline), and a blank line left
     doubled by that goes too — accepting the deletion of a paragraph leaves no hole. */
  function sugPlan(src, mode, ids) {
    src = String(src == null ? "" : src);
    const M = scanSugModel(src), want = id => !ids || ids.has(id);
    const cuts = [], content = [];
    for (const mk of M.markers) if (want(mk.id)) cuts.push([mk.s, mk.e]);
    if (mode === "accept" || mode === "reject") {
      const drop = mode === "accept" ? "del" : "ins";
      for (const sg of M.segs) if (want(sg.id) && sg.kind === drop && sg.cs > sg.oe) { cuts.push([sg.oe, sg.cs]); content.push([sg.oe, sg.cs]); }
    }
    const lines = src.split("\n"), starts = [];
    { let o = 0; for (const ln of lines) { starts.push(o); o += ln.length + 1; } }
    const sidecarAt = new Set(M.metaLines.map(ml => ml.ls));   // sidecars never count as content lines
    const remove = new Array(lines.length).fill(false);
    const lineOf = new Map(starts.map((o, k) => [o, k]));
    for (const ml of M.metaLines) if (want(ml.id)) remove[lineOf.get(ml.ls)] = true;
    let merged = sugMerge(cuts);
    const coveredAt = i => { for (const x of merged) { if (x[0] <= i && i < x[1]) return true; if (x[0] > i) break; } return false; };
    if (content.length && mode === "accept") {
      // (accept only: a suggesting-mode insertion always carries its own line breaks, so cutting its
      // content alone is already the exact inverse; widening a reject would eat untouched lines)
      // a line whose every non-space content char (after its block prefix) is cut, by at least one
      // content cut, goes whole — prefix, marker and all
      const gone = new Array(lines.length).fill(false);
      for (let k = 0; k < lines.length; k++) {
        const ls = starts[k], le = ls + lines[k].length;
        if (sidecarAt.has(ls) || !lines[k].trim()) continue;
        if (!content.some(c => c[0] < le && c[1] > ls)) continue;
        const pm = SUG_PREFIX_RE.exec(lines[k]), cs = ls + (pm ? pm[1].length : 0);
        let all = true;
        for (let i = cs; i < le; i++) { if (/\s/.test(src[i])) continue; if (!coveredAt(i)) { all = false; break; } }
        if (all) gone[k] = remove[k] = true;
      }
      // a removed line between two surviving blank lines leaves a double blank: drop the second
      for (let k = 0; k < lines.length; k++) {
        if (!gone[k]) continue;
        let p = k - 1; while (p >= 0 && remove[p]) p--;
        let n = k + 1; while (n < lines.length && remove[n]) n++;
        const blankP = p >= 0 && !lines[p].trim(), blankN = n < lines.length && !lines[n].trim();
        if (blankP && blankN) remove[n] = true;              // a doubled blank in the middle
        else if (p < 0 && blankN) remove[n] = true;          // the doc would open on a blank line
        else if (n >= lines.length && blankP) remove[p] = true;   // …or end on one
      }
    }
    return sugMerge(cuts.concat(sugLineCuts(src, lines, starts, remove, coveredAt)));
  }
  /* Cuts that remove whole lines: each run of removed lines goes with ONE newline — its own trailing
     one, or the one before it at the end of the doc — unless a neighbouring newline is already cut
     (an insertion that carried a line break took it), in which case the run's text alone goes. */
  function sugLineCuts(src, lines, starts, remove, coveredAt) {
    const out = [];
    for (let k = 0; k < lines.length; k++) {
      if (!remove[k]) continue;
      let e = k; while (e + 1 < lines.length && remove[e + 1]) e++;
      const a = starts[k], b = starts[e] + lines[e].length;
      const nlBefore = a > 0 && coveredAt && coveredAt(a - 1), nlAfter = b < src.length && coveredAt && coveredAt(b);
      if (nlBefore || nlAfter) out.push([a, b]);
      else if (b < src.length) out.push([a, b + 1]);
      else out.push([a > 0 ? a - 1 : a, b]);
      k = e;
    }
    return out;
  }
  function sugApply(src, cuts) {
    src = String(src == null ? "" : src);
    let out = "", at = 0;
    for (const c of cuts) { out += src.slice(at, c[0]); at = Math.max(at, c[1]); }
    return out + src.slice(at);
  }
  function sugResolve(src, mode, ids) { return sugApply(src, sugPlan(src, mode, ids)); }
  // the [from,to) slice of src as it reads in `mode` (the selection word count)
  function sugResolveRange(src, mode, from, to) {
    src = String(src == null ? "" : src);
    const lo = Math.max(0, Math.min(from, to)), hi = Math.min(src.length, Math.max(from, to));
    let out = "", at = lo;
    for (const c of sugPlan(src, mode)) {
      const a = Math.max(c[0], lo), b = Math.min(c[1], hi); if (b <= a) continue;
      out += src.slice(at, a); at = Math.max(at, b);
    }
    return out + src.slice(at, hi);
  }
  // remove every trace of suggestion syntax, keeping BOTH sides' text (text arriving from outside)
  function stripSugSyntax(md) {
    return String(md == null ? "" : md).replace(/@\{\/?(?:ins|del):[a-z0-9]{4,}\}/g, "")
      .split("\n").filter(ln => !MDS_LINE_RE.test(ln)).join("\n");
  }
  function sugMintId(taken) {
    const B = "0123456789abcdefghijklmnopqrstuvwxyz";
    let id;
    do { id = Date.now().toString(36); for (let i = 0; i < 4; i++) id += B[Math.floor(Math.random() * 36)]; } while (taken && taken(id));
    return id;
  }

  function sugFromEdits(src, edits, user, ts, mint) {
    let text = String(src == null ? "" : src);
    ts = ts || new Date().toISOString();
    const isW = c => !!c && /[\p{L}\p{N}'’_-]/u.test(c);
    const applied = [], errors = [];
    const taken = new Set(scanSugModel(text).ids);
    { let mm; const re = /@\{\/?c:([a-z0-9]{4,})\}/g; while ((mm = re.exec(text))) taken.add(mm[1]); }
    // where a marker may never go: the literal insides of code, links, images and chips
    const atomsOf = t => {
      const out = sugSkipRanges(t).slice(); let mm;
      const re = /!?\[[^\]\n]*\]\([^)\n]*\)(?:%%img:[^%\n]*%%)?|@\{(?:person|date|file|link):[^}\n]*\}/g;
      while ((mm = re.exec(t))) out.push([mm.index, mm.index + mm[0].length]);
      return out;
    };
    const lineAt = (t, pos) => { const ls = pos > 0 ? t.lastIndexOf("\n", pos - 1) + 1 : 0; let le = t.indexOf("\n", pos); if (le < 0) le = t.length; return [ls, le, t.slice(ls, le)]; };
    const blockedLine = ln => /^\s*\|.*\|\s*$/.test(ln) || /^\s*%%.*%%\s*$/.test(ln) || /^\s*<!--.*-->\s*$/.test(ln);
    for (const raw of edits || []) {
      const e = Array.isArray(raw) ? { reason: raw[0], old: raw[1], new: raw[2] } : (raw || {});
      const reason = String(e.reason == null ? "" : e.reason), o = String(e.old == null ? "" : e.old), nw = String(e.new == null ? "" : e.new);
      const fail = n => errors.push({ reason, n });
      let n = 0, at = -1;
      if (o) for (let i = text.indexOf(o); i >= 0; i = text.indexOf(o, i + 1)) { n++; at = i; }
      if (n !== 1 || o === nw) { fail(o === nw ? "unchanged" : n); continue; }
      // trim to the changed words
      let p = 0; while (p < o.length && p < nw.length && o[p] === nw[p]) p++;
      while (p > 0 && ((isW(o[p - 1]) && isW(o[p])) || (isW(nw[p - 1]) && isW(nw[p])))) p--;
      let q = 0; while (q < o.length - p && q < nw.length - p && o[o.length - 1 - q] === nw[nw.length - 1 - q]) q++;
      while (q > 0 && ((isW(o[o.length - q]) && isW(o[o.length - q - 1])) || (isW(nw[nw.length - q]) && isW(nw[nw.length - q - 1])))) q--;
      // never split code, a link, an image or a chip: widen to the whole token (it is shared text)
      let bad = null;
      for (const a of atomsOf(text)) {
        const pos = at + p, end = at + o.length - q;
        if (pos > a[0] && pos < a[1]) p -= pos - a[0];
        if (end > a[0] && end < a[1]) q -= a[1] - end;
        if (p < 0 || q < 0) { bad = "inside code, a link or a chip that the match does not cover"; break; }
      }
      if (bad) { fail(bad); continue; }
      let dOld = o.slice(p, o.length - q), dNew = nw.slice(p, nw.length - q), pos = at + p;
      if (dOld.indexOf("\n") >= 0) { fail("removes a line break (make it two edits, or edit it by hand)"); continue; }
      // an insertion that starts a new line goes at the end of the line above, so no marker sits before a prefix
      if (!dOld && dNew.endsWith("\n") && pos > 0 && text[pos - 1] === "\n") { pos -= 1; dNew = "\n" + dNew.slice(0, -1); }
      const [ls, le, line] = lineAt(text, pos);
      if (blockedLine(line) || sugSkipRanges(text).some(r => r[0] <= ls && r[1] >= le && le > ls)) { fail("on a table row, code block or hidden line"); continue; }
      const pm = SUG_PREFIX_RE.exec(line);
      if (pm && pos < ls + pm[1].length) { fail("changes a heading, quote or list marker (edit it by hand)"); continue; }
      const M = scanSugModel(text);
      if (M.segs.some(sg => pos < sg.ce && pos + dOld.length > sg.os) || M.segs.some(sg => pos > sg.os && pos < sg.ce)) { fail("overlaps an existing suggestion"); continue; }
      const id = mint ? mint(x => taken.has(x)) : sugMintId(x => taken.has(x)); taken.add(id);
      const delMd = dOld ? sugMarker("del", id) + dOld + sugMarker("del", id, true) : "";
      const insMd = dNew ? sugMarker("ins", id) + dNew + sugMarker("ins", id, true) : "";
      const mid = delMd + insMd;
      text = text.slice(0, pos) + mid + text.slice(pos + dOld.length);
      const endAt = pos + mid.length, nl = text.indexOf("\n", endAt);
      const sc = mdsLine(id, user, ts, reason);
      text = nl < 0 ? text + "\n" + sc : text.slice(0, nl + 1) + sc + "\n" + text.slice(nl + 1);
      applied.push({ reason, id, del: dOld, ins: dNew });
    }
    return { text, applied, errors };
  }

  // Reaction emoji palette (a compact, reaction-flavored set distinct from the tab-icon picker).
  const REACT_EMOJIS = ["👍","❤️","😀","🎉","🔥","👏","😮","😢","🙏","💯","✅","👀","🚀","💡","❓","😂"];
  // A small body-mounted emoji picker (keeps the .mde-emoji-pop class so it themes + so a host's
  // popover-aware Escape/scroll handling still recognizes it). Reused for reactions; makeTabs keeps
  // its own instance for tab icons. onPick(emoji) fires with "" when the (optional) remove row is used.
  function makeEmojiPicker(emojis) {
    const pop = document.createElement("div"); pop.className = "mde-emoji-pop"; pop.setAttribute("contenteditable", "false");
    document.body.appendChild(pop);
    function place(anchor) {
      pop.style.visibility = "hidden"; pop.style.left = "0"; pop.style.top = "0";
      const r = anchor.getBoundingClientRect(), pr = pop.getBoundingClientRect(), M = 8;
      let left = r.right - pr.width, top = r.bottom + 4;
      if (left + pr.width > window.innerWidth - M) left = window.innerWidth - M - pr.width;
      if (left < M) left = M;
      if (top + pr.height > window.innerHeight - M) top = r.top - pr.height - 4;
      if (top < M) top = M;
      pop.style.left = left + "px"; pop.style.top = top + "px"; pop.style.visibility = "";
    }
    function close() { pop.classList.remove("open"); }
    function open(anchor, onPick, opts) {
      opts = opts || {}; pop.innerHTML = "";
      const grid = document.createElement("div"); grid.className = "mde-emoji-grid";
      (opts.emojis || emojis || REACT_EMOJIS).forEach(e => {
        const c = document.createElement("button"); c.type = "button"; c.className = "mde-emoji-cell"; c.textContent = e;
        c.addEventListener("mousedown", ev => ev.preventDefault());
        c.addEventListener("click", ev => { ev.stopPropagation(); onPick(e); close(); });
        grid.appendChild(c);
      });
      pop.appendChild(grid);
      if (opts.showRemove) { const none = document.createElement("button"); none.type = "button"; none.className = "mde-emoji-none"; none.textContent = opts.removeLabel || "Remove"; none.addEventListener("click", ev => { ev.stopPropagation(); onPick(""); close(); }); pop.appendChild(none); }
      pop.classList.add("open"); place(anchor);
    }
    return { open, close, el: pop, isOpen: () => pop.classList.contains("open") };
  }

  /* Highlight colours follow the theme (1.11.1). The doc stores the LIGHT palette hex
     (@{s:bg=#cde6c4}), which is unreadable under light ink in dark mode. On screen a palette
     highlight paints through a --mde-hl-* variable (dark mode redefines it in md-editor.css);
     exports and custom hexes keep the literal colour. */
  const HL_VARS = { __proto__: null, "#fff3a3": "--mde-hl-yellow", "#cde6c4": "--mde-hl-green", "#cfe4ff": "--mde-hl-blue", "#ffd6ec": "--mde-hl-pink", "#ffe0bd": "--mde-hl-orange" };
  // 2.0.0: the text palette the same way. "Blue" (#1f6feb) is 3.5:1 on the dark page and vanishes on a blue
  // one; a dark theme paints the same named hue lighter (--mde-tc-*). The document still says #1f6feb, and
  // copies, exports and light pages show exactly that. A custom colour is painted as picked.
  const TC_VARS = { __proto__: null, "#c0392b": "--mde-tc-red", "#b9770e": "--mde-tc-orange", "#1e7d4f": "--mde-tc-green", "#127d82": "--mde-tc-teal", "#1f6feb": "--mde-tc-blue", "#7b3fb0": "--mde-tc-purple", "#c026a6": "--mde-tc-pink", "#4b5563": "--mde-tc-slate" };
  function tcPaint(hex) { const v = TC_VARS[String(hex || "").toLowerCase()]; return v ? "var(" + v + ", " + hex + ")" : hex; }
  function hlPaint(hex) { const v = HL_VARS[String(hex || "").toLowerCase()]; return v ? "var(" + v + ", " + hex + ")" : hex; }
  /* Words on a hand-picked highlight (2.0.3). A palette highlight has a version for dark pages; any other
     colour is painted as picked, so a pale one under a dark page's light ink could not be read (contrast 1.0).
     The bed stays; the ink on it changes, and only where it has to. bedInk() says which ink to use on a light
     page (l) and on a dark one (d), null where the page's own ink reads, and the better ink wherever the page
     does not decide, as in a table's header (x). The stylesheet picks between them (--hl-l, --hl-d, --hl-x). */
  const HL_INK = "#1a1a1a", HL_LIGHT = "#ffffff";
  const colorMemo = new Map(); let colorCx = null;
  function rgbaOf(c) {   // "#rgb[a]", "#rrggbb[aa]" or a CSS name → [r, g, b, a]; null for anything the browser does not know
    c = String(c || "").toLowerCase(); if (colorMemo.has(c)) return colorMemo.get(c);
    let out = null, h = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(c);
    if (!h && /^[a-z]+$/.test(c) && typeof document !== "undefined") {
      try {
        colorCx = colorCx || document.createElement("canvas").getContext("2d");
        const read = seed => { colorCx.fillStyle = seed; colorCx.fillStyle = c; return colorCx.fillStyle; }, a = read("#010203");
        if (a === read("#030201")) { h = /^#([0-9a-f]{6})$/.exec(a); if (!h) { const m = a.match(/[\d.]+/g); if (m && m.length === 4) out = m.map(Number); } }
      } catch (_) {}
    }
    if (h) { const x = h[1].length < 5 ? h[1].replace(/./g, "$&$&") : h[1]; out = [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)).concat(x.length === 8 ? parseInt(x.slice(6), 16) / 255 : 1); }
    if (colorMemo.size > 400) colorMemo.clear(); colorMemo.set(c, out); return out;
  }
  function lumOf(rgb) { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(rgb[0]) + .7152 * f(rgb[1]) + .0722 * f(rgb[2]); }
  function bedInk(bg) {
    const c = rgbaOf(bg); if (!c) return null;
    const cr = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05), over = page => lumOf([0, 1, 2].map(i => c[i] * c[3] + page * (1 - c[3])));
    const best = bed => cr(bed, .0103) >= 4.5 ? HL_INK : cr(bed, 1) >= 4.5 ? HL_LIGHT : "#000000";   // one of the three always reaches 4.5
    const onLight = over(255), onDark = over(33);   // .04 and .6: the faintest body ink a light and a dark theme have
    return { x: c[3] > .6 ? best(onLight) : null, l: cr(onLight, .04) < 4.5 ? best(onLight) : null, d: cr(onDark, .6) < 4.5 ? best(onDark) : null, pale: onDark > .18 };
  }
  /* a colour that arrives from another person's editor (presence, cursors) and goes into this page's styles:
     plain colours only, so a value like url(…) can never make this browser ask some address for a file */
  function peerColor(v) {
    v = String(v == null ? "" : v).slice(0, 81).trim(); if (v.length > 80) return null;   // no colour is longer, and a long string is work for everyone else's browser
    return /^#[0-9a-f]{3,8}$/i.test(v) || /^[a-z]{1,24}$/i.test(v) || /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([\w\s.,%/+-]*\)$/i.test(v) || /^var\(--[\w-]+\)$/.test(v) ? v : null;
  }

  /* Heading links (1.11.0). A heading is addressed by a SLUG of its visible text, so a link
     survives edits elsewhere in the doc (an index would not) and needs no stored id. Host and
     engine both derive the slug from the RAW markdown through this one function, so they can
     never disagree about what a heading is called. */
  function headingPlain(raw) {
    return String(raw || "")
      .replace(/@\{link:([^}]*)\}/gi, (m, v) => linkChipLabel(v))   // 1.25.0: a link chip reads as its title
      .replace(/@\{\/?[a-z]+(?::[^}]*)?\}/gi, "")        // chips, style spans, comment anchors
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")          // [text](url) → text
      .replace(/_{3,}|\*{4,}|~{4,}|(\*\*|__|\*|_|~~|`)/g, (m, mark) => mark ? "" : m)   // 2.0.0: a blank ("____") is text
      .replace(/\s+/g, " ").trim();
  }
  function headingSlug(raw) {
    return headingPlain(raw).toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, "-").replace(/^-+|-+$/g, "");
  }
  // [{level, title, slug}] for every ATX heading up to maxLevel, skipping fenced code.
  function headingsOf(md, maxLevel) {
    const max = maxLevel || 3, out = []; let fence = false;
    for (const line of String(md || "").split("\n")) {
      if (/^\s*```/.test(line)) { fence = !fence; continue; }
      if (fence) continue;
      const m = line.match(/^\s*(#{1,6})\s+(.*)$/);
      if (!m || m[1].length > max) continue;
      const title = headingPlain(m[2]); if (!title) continue;
      out.push({ level: m[1].length, title, slug: headingSlug(m[2]) });
    }
    return out;
  }

  function drefToken(tab, slug, label) {
    const l = String(label || "").replace(/[\u0000-\u001F\u007F\s]+/g, " ").trim().replace(/[%{}|<#]/g, pctOf);
    return "@{file:" + (tab || "") + "#" + (slug || "") + (l ? " " + l : "") + "}";
  }
  // a file chip's target → { tab, slug, label } when it names this document, else null (the host's).
  // tabIds: the live tab ids under makeTabs, null for a lone editor.
  function parseDref(val, tabIds) {
    val = String(val == null ? "" : val);
    if (tabIds && tabIds.indexOf(val) >= 0) return { tab: val, slug: "", label: "" };
    const h = val.lastIndexOf("#"); if (h < 0) return null;
    const tab = val.slice(0, h), rest = val.slice(h + 1), sp = rest.indexOf(" ");
    const slug = sp < 0 ? rest : rest.slice(0, sp);
    const label = sp < 0 ? "" : rest.slice(sp + 1).replace(/%(25|7B|7D|7C|3C|23)/gi, m => String.fromCharCode(parseInt(m.slice(1), 16)));
    if ((!tab && !slug) || (tab && !(tabIds && (tabIds.indexOf(tab) >= 0 || !/[\/\\]/.test(tab))))) return null;
    return { tab, slug, label };
  }
  // a document's headings as chip targets: every level, a repeated title numbered "-2", "-3"
  // (the rule the link picker's docHeadings and gotoSlug share)
  function headTargets(md) {
    const seen = Object.create(null);
    return headingsOf(md, 6).filter(h => h.slug).map(h => {
      seen[h.slug] = (seen[h.slug] || 0) + 1;
      return { level: h.level, title: h.title, slug: seen[h.slug] > 1 ? h.slug + "-" + seen[h.slug] : h.slug };
    });
  }
  // how well a typed "@" query names a heading or tab: 0 prefix, 1 a later word's start, 2 inside
  // a word, -1 not at all (the menu sorts low first)
  function drefRank(q, s) {
    q = String(q || "").toLowerCase().trim(); s = String(s || "").toLowerCase();
    if (!q || s.startsWith(q)) return 0;
    for (let i = s.indexOf(q, 1); i > 0; i = s.indexOf(q, i + 1)) if (!/[\p{L}\p{N}]/u.test(s[i - 1])) return 1;
    return s.indexOf(q) >= 0 ? 2 : -1;
  }

  function mdeScroller(el) {
    for (let p = el; p && p.nodeType === 1 && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  function mdeIsPage(sc) { return sc === document.scrollingElement || sc === document.documentElement || sc === document.body; }
  // "instant", so a host's `scroll-behavior: smooth` never turns one frame of the glide into its own animation
  function mdeSetScroll(sc, y) {
    try { (mdeIsPage(sc) ? window : sc).scrollTo({ top: y, behavior: "instant" }); } catch (_) { sc.scrollTop = y; }
  }

  let mdeGlide = null;
  const MDE_GLIDE_STOP = ["wheel", "touchstart", "keydown", "mousedown"];
  function mdeGlideStop() {
    if (!mdeGlide) return;
    cancelAnimationFrame(mdeGlide); mdeGlide = null;
    MDE_GLIDE_STOP.forEach(t => window.removeEventListener(t, mdeGlideStop, true));
  }
  function mdeGlideTo(el) {
    mdeGlideStop();
    if (!el || !el.isConnected) return;
    const sc = mdeScroller(el.parentElement), page = mdeIsPage(sc);
    const view = () => page ? window.innerHeight : sc.clientHeight;
    const want = () => {
      const top = page ? 0 : sc.getBoundingClientRect().top + sc.clientTop;
      const pad = parseFloat(getComputedStyle(sc).scrollPaddingTop) || 0, mar = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      return Math.max(0, Math.min(sc.scrollTop + el.getBoundingClientRect().top - top - pad - mar, sc.scrollHeight - view()));
    };
    let from = sc.scrollTop, d = want() - from;
    const vh = Math.max(1, view());
    if (mdeStill() || Math.abs(d) < 2) { mdeSetScroll(sc, from + d); return; }
    if (Math.abs(d) > 3 * vh) { from = from + d - Math.sign(d) * vh; mdeSetScroll(sc, from); d = Math.sign(d) * vh; }
    const dur = Math.min(380, 150 + 75 * Math.abs(d) / vh), t0 = performance.now();
    MDE_GLIDE_STOP.forEach(t => window.addEventListener(t, mdeGlideStop, { capture: true, passive: true }));
    const step = now => {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);   // ease-out cubic
      mdeSetScroll(sc, from + (want() - from) * e);
      if (t < 1) mdeGlide = requestAnimationFrame(step); else mdeGlideStop();
    };
    mdeGlide = requestAnimationFrame(step);
  }

  const WC_H1_RE = /^#\s+(.*)$/;          // classify()'s heading rule at level 1 ("## x" fails: "#" is not \s)
  const WC_HN_RE = /^(#{1,6})\s+(.*)$/;   // classify()'s heading rule, any level, with the level
  const WC_HEAD_RE = /^#{1,6}\s+/;        // classify()'s heading rule, any level
  const WC_BQ_RE = /^\s*>/;               // classify()'s blockquote rule
  // A word limit from prompt text: the upper bound of a range, null when nothing is stated. The five
  // rules run in order; within a rule the first match of 25 or more wins (a smaller number is a
  // misread, "in 10 words", and is skipped rather than ending the search).
  const WC_LIMIT_RULES = [
    /(\d{2,4})\s*(?:-|–|—|to)\s*(\d{2,4})\s*words?/gi,                  // 100-150 words → 150
    /(\d{2,4})\s*words?\s*(?:or\s*(?:fewer|less)|max(?:imum)?|limit)/gi,  // 250 words or fewer / max / limit
    /(?:approximately|approx\.?|about|suggested|recommended|up to|maximum of|max(?:imum)?|limit(?:ed to)?|in|within)\s*(\d{2,4})\s*words?/gi,
    /(\d{2,4})\s*[- ]?word\s*(?:limit|max(?:imum)?|count)?/gi,           // 250-word limit, (200 Words Recommended Length)
    /(\d{2,4})\s*words?\b/gi,                                            // a bare "250 words"
  ];
  function wcParseLimit(raw) {
    const t = headingPlain(raw).replace(/(\d),(\d{3})\b/g, "$1$2");     // marks/chips out; "1,000 words"
    for (const r of WC_LIMIT_RULES) {
      r.lastIndex = 0;
      for (const m of t.matchAll(r)) { const n = Number(m[2] || m[1]); if (n >= 25) return n; }
    }
    return null;
  }
  // The heading index of a source text. `skip[k]` (optional): 1 = a hidden line (<!--…-->, %%…%%
  // directives: invisible, so a prompt run continues across it), 2 = a fenced-code line (never a
  // heading, never a prompt). → { lines, skip, starts, heads: [H1s], all: [every heading] }, each
  // heading { line, level, title, at } (`at` = its index in `all`).
  function wcH1Index(src, skip) {
    const lines = String(src == null ? "" : src).split("\n"), starts = new Array(lines.length), heads = [], all = [];
    let at = 0;
    for (let k = 0; k < lines.length; k++) {
      starts[k] = at; at += lines[k].length + 1;
      if (skip && skip[k]) continue;
      const m = WC_HN_RE.exec(lines[k]);
      if (!m) continue;
      const h = { line: k, level: m[1].length, title: headingPlain(m[2]), at: all.length };
      all.push(h);
      if (h.level === 1) heads.push(h);
    }
    return { lines, skip: skip || null, starts, heads, all, len: at - 1 };
  }
  // The line after heading `h` ends its section: the next heading of the same or a higher level.
  function wcHeadEnd(ix, h) {
    if (h.end === undefined) {
      let e = ix.lines.length;
      for (let a = h.at + 1; a < ix.all.length; a++) if (ix.all[a].level <= h.level) { e = ix.all[a].line; break; }
      h.end = e;
    }
    return h.end;
  }
  // Does heading `h`'s section OPEN with a `>` prompt? (Blank and hidden lines before it are skipped.)
  function wcHeadOpens(ix, h) {
    if (h.opens === undefined) {
      const end = wcHeadEnd(ix, h);
      let k = h.line + 1;
      while (k < end && ((ix.skip && ix.skip[k] === 1) || !ix.lines[k].trim())) k++;
      h.opens = k < end && !(ix.skip && ix.skip[k]) && WC_BQ_RE.test(ix.lines[k]);
    }
    return h.opens;
  }
  // The first `>` paragraph in lines [k, stop) of heading `h`: memoised as h.prompt / h.limit.
  function wcHeadPrompt(ix, h, stop) {
    if (h.limit !== undefined) return;
    let k = h.line + 1, prompt = [];
    while (k < stop && !(WC_BQ_RE.test(ix.lines[k]) && !(ix.skip && ix.skip[k]))) k++;
    for (; k < stop; k++) {
      const sk = ix.skip ? ix.skip[k] : 0;
      if (sk === 1) continue;
      if (sk || !WC_BQ_RE.test(ix.lines[k])) break;
      prompt.push(ix.lines[k].replace(/^\s*>\s?/, ""));
    }
    h.prompt = prompt.join("\n");
    h.limit = wcParseLimit(prompt.join(" "));        // the rules, in priority order, over the whole paragraph
  }
  // The section holding source offset `pos`, or null (above the first H1 / no H1).
  // → { head, level, title, from, to, limit, prompt }: [from, to) is the BODY (the heading line excluded).
  function wcSectionAt(ix, pos) {
    if (typeof ix === "string") ix = wcH1Index(ix);
    const hs = ix.heads; let i = -1;
    for (let lo = 0, hi = hs.length - 1; lo <= hi;) {   // the last H1 whose line starts at or before pos
      const mid = (lo + hi) >> 1;
      if (ix.starts[hs[mid].line] <= pos) { i = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (i < 0) return null;
    const h1 = hs[i], h1End = wcHeadEnd(ix, h1);
    // The caret's enclosing headings below the H1: walk the H1's headings up to the caret, keeping a
    // stack that a same-or-higher heading pops (it ended those sections). Deepest first, the first
    // that opens with a prompt is the scope.
    const stack = [];
    for (let a = h1.at + 1; a < ix.all.length; a++) {
      const g = ix.all[a];
      if (g.line >= h1End || ix.starts[g.line] > pos) break;
      while (stack.length && stack[stack.length - 1].level >= g.level) stack.pop();
      stack.push(g);
    }
    let h = h1;
    for (let s = stack.length - 1; s >= 0; s--) if (wcHeadOpens(ix, stack[s])) { h = stack[s]; break; }
    if (h === h1) {
      // the H1's own prompt: its first `>` paragraph before any sub-heading that is a scope of its own
      let stop = h1End;
      for (let a = h1.at + 1; a < ix.all.length && ix.all[a].line < h1End; a++) if (wcHeadOpens(ix, ix.all[a])) { stop = ix.all[a].line; break; }
      wcHeadPrompt(ix, h1, stop);
    } else wcHeadPrompt(ix, h, wcHeadEnd(ix, h));
    const end = wcHeadEnd(ix, h);
    const from = Math.min(ix.len, ix.starts[h.line] + ix.lines[h.line].length + 1);
    const to = end < ix.lines.length ? ix.starts[end] : ix.len;
    return { head: ix.starts[h.line], level: h.level, title: h.title, from, to: Math.max(from, to), limit: h.limit, prompt: h.prompt };
  }
  // A section body's source with every heading line and every `>` line removed (the line-level
  // half of the rule; struck text goes at the inline level, in the editor's cleaner). `skip[k]`
  // (as wcH1Index, computed on THIS src) keeps hidden and fenced lines whatever they start with:
  // a `## old -->` that closes a comment block must stay, or the block opens up and its hidden
  // draft is counted; a `# x` inside fenced code is code, not a heading.
  function wcSectionSource(src, skip) {
    return String(src == null ? "" : src).split("\n").filter((ln, k) => (skip && skip[k]) || (!WC_HEAD_RE.test(ln) && !WC_BQ_RE.test(ln))).join("\n");
  }

  const UPREF_KEY = "mde-user-prefs";
  // [id, label, page, ink]. Each mode keeps its own pick (pageLight / pageDark), the way Apple
  // Books' themes do, so a sepia day page never turns into a sepia glare at night.
  const UPREF_PAGES = {
    light: [["default", "Default", null, null], ["white", "White", "#ffffff", "#1f1f1f"], ["paper", "Paper", "#f8f5ee", "#2a2620"],
            ["sepia", "Sepia", "#f3e9d2", "#5b4636"], ["mist", "Mist", "#edf0f3", "#1f2630"]],
    dark:  [["default", "Default", null, null], ["black", "Black", "#000000", "#ededed"], ["charcoal", "Charcoal", "#1c1c1e", "#e8e8e6"],
            ["graphite", "Graphite", "#2b2b2e", "#ececea"], ["dusk", "Dusk", "#1e1a15", "#e6dccb"]],
  };

  const mdeStillMq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const mdeStill = () => !!(mdeStillMq && mdeStillMq.matches) || !!getUserPrefs().still;
  function paintStill() { const on = mdeStill(), c = document.documentElement.classList; if (c.contains("mde-still") !== on) c.toggle("mde-still", on); }
  try { mdeStillMq.addEventListener("change", () => { if (skinEditors.size) paintStill(); }); } catch (_) {}

  const THEMES = [
    ["auto", "Match system", null, "Minimal"], ["light", "Light", "light", "Minimal"], ["dark", "Dark", "dark", "Minimal"], ["zen", "Zen Dark", "dark", "Minimal"],
    ["sakura", "Sakura", "light", "With character"], ["snapshot", "70s Snapshot", "light", "With character"], ["expressive", "Expressive", "light", "With character"], ["cutout", "Paper Cutout", "light", "With character"],
    ["zine", "Zine", "light", "With character"], ["matrix", "L33T", "dark", "With character"], ["redline", "Redline", "dark", "With character"], ["blueprint", "Blueprint", "dark", "With character"],
  ];
  const THEME_KEYS = "wallpaper look color scheme skin";   // palette search words shared by every theme row
  const themeOf = id => THEMES.find(t => t[0] === id) || THEMES[0];
  const isSkin = id => { const t = themeOf(id); return t[0] !== t[2] && t[0] !== "auto"; };   // anything that is not plain light / dark / auto
  /* The page has ONE theme, whichever editor set it: the stored choice, painted here and nowhere else. Its base mode
     is a class on <html>; its look is a data-mde-theme attribute on <html>, on <body> (menus and dialogs are mounted
     there) and on the root of every editor that wears themes, and only while such an editor is on the page. */
  let themeMem = null;               // the choice when the browser refuses localStorage
  const skinEditors = new Map();     // surface → { sync, born, seen }: the editors that wear themes
  function storedTheme() { try { const v = localStorage.getItem("mde-theme"); if (v) return themeOf(v)[0]; } catch (_) {} return themeMem || "auto"; }
  function storeTheme(name) { themeMem = null; try { name === "auto" ? localStorage.removeItem("mde-theme") : localStorage.setItem("mde-theme", name); } catch (_) { themeMem = name; } }
  // on the page, or just built and about to be put there
  function wearsSkin() { let live = false; for (const [s, x] of skinEditors) if (s.isConnected) { x.seen = true; live = true; } else if (!x.seen && Date.now() - x.born < 5000) live = true; return live; }
  function pageSkin() { const id = storedTheme(); return isSkin(id) && wearsSkin() ? id : null; }
  function setSkinAttr(el, id) { if (el && (el.dataset.mdeTheme || null) !== id) { if (id) el.dataset.mdeTheme = id; else delete el.dataset.mdeTheme; } }
  function paintTheme() {
    const r = document.documentElement, base = themeOf(storedTheme())[2], id = pageSkin();
    for (const m of ["dark", "light"]) if (r.classList.contains("mde-" + m) !== (base === m)) r.classList.toggle("mde-" + m, base === m);
    setSkinAttr(r, id); setSkinAttr(document.body, id);
    paintStill();
    for (const x of skinEditors.values()) x.sync();
  }
  const UPREF_HSTYLES = [["light", "Light"], ["serif", "Serif"], ["bold", "Bold"], ["body", "Body"]];
  const UPREF_LH = [["Compact", 1.45], ["Normal", 1.7], ["Relaxed", 1.95]];
  const UPREF_FONTS = [["Default", ""], ["Iowan Old Style", "Iowan Old Style"], ["Charter", "Charter"], ["Palatino", "Palatino"],
                       ["Georgia", "Georgia"], ["Avenir Next", "Avenir Next"], ["Helvetica Neue", "Helvetica Neue"], ["Poppins", "poppins"]];
  const UPREF_W = [560, 1600];
  const upStore = { v: null, subs: new Set() };
  function upClean(p) {
    const o = {}; p = p && typeof p === "object" ? p : {};
    if (typeof p.font === "string" && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._-]{0,63}$/u.test(p.font.trim())) o.font = p.font.trim();
    if (UPREF_HSTYLES.some(h => h[0] === p.hstyle)) o.hstyle = p.hstyle;
    if (p.pro === true) o.pro = true;   // 2.0.0: the toolbar's pro mode
    if (p.still === true) o.still = true;   // 2.0.0: nothing moves by itself
    if (THEMES.some(t => t[0] === p.theme)) o.theme = p.theme;   // 2.0.1: the reader's last pick, "auto" included
    const n = (v, lo, hi) => { const x = parseFloat(v); return isFinite(x) && x >= lo && x <= hi ? x : null; };
    let x;
    if ((x = n(p.size, 12, 28)) != null) o.size = Math.round(x * 2) / 2;
    if ((x = n(p.lh, 1.2, 2.4)) != null) o.lh = x;
    if (p.width === "fit") o.width = "fit"; else if ((x = n(p.width, UPREF_W[0], UPREF_W[1])) != null) o.width = Math.round(x);
    if (UPREF_PAGES.light.some(s => s[0] === p.pageLight) && p.pageLight !== "default") o.pageLight = p.pageLight;
    if (UPREF_PAGES.dark.some(s => s[0] === p.pageDark) && p.pageDark !== "default") o.pageDark = p.pageDark;
    return o;
  }
  function getUserPrefs() {
    if (!upStore.v) { try { upStore.v = upClean(JSON.parse(localStorage.getItem(UPREF_KEY) || "{}")); } catch (_) { upStore.v = {}; } }
    return Object.assign({}, upStore.v);
  }
  // origin "user" = an edit made in the panel (hosts are told); "host" = a host seeding the store
  // from its own account storage (not echoed back, or a load would immediately re-save itself).
  function commitUserPrefs(next, origin) {
    upStore.v = upClean(next);
    try { localStorage.setItem(UPREF_KEY, JSON.stringify(upStore.v)); } catch (_) {}
    paintStill();
    const snap = Object.assign({}, upStore.v);
    upStore.subs.forEach(fn => { try { fn(snap, origin); } catch (_) {} });
    return snap;
  }
  function setUserPrefs(patch, origin) {
    // null/"" clears a key; an INVALID value is ignored, never allowed to wipe the good one there
    const cur = getUserPrefs(), clean = upClean(patch);
    for (const k in (patch || {})) { if (patch[k] == null || patch[k] === "") delete cur[k]; else if (k in clean) cur[k] = clean[k]; }
    wearPref(clean); return commitUserPrefs(cur, origin || "user");
  }
  function replaceUserPrefs(p, origin) { const c = upClean(p); wearPref(c); return commitUserPrefs(c, origin || "host"); }

  function wearPref(c) { if (c.theme && c.theme !== storedTheme()) { storeTheme(c.theme); paintTheme(); } }

  function makeEditor(surface, opts) {
    opts = opts || {};
    const _hostOnInput = opts.onInput || function () {};
    const onSave = opts.onSave || function () {};

    const changeListeners = [];   // ed.onChange(cb): fired AFTER every local mutation (not on remote apply)
    const caretListeners = [];    // ed.onCaret(cb): fired when the LOCAL caret/selection changes
    const reseedListeners = [];   // ed.onReseed(cb): fired AFTER setText() re-baselines the doc (host-driven, no echo)
    let remoteApplying = false;   // true only while applyRemote() mutates — suppresses change/caret echo
    let remoteCarets = [];        // [{id,name,color,a,b}] currently drawn in the overlay
    let caretLayer = null;        // lazily-created remote-cursor overlay (null until first non-empty list)
    let extUndo = null, extRedo = null;   // when set (collab bound), undo/redo route here (e.g. Y.UndoManager)
    // Wrapping onInput (rather than editing every call site) means the change listeners fire exactly
    // where the host's onInput already does — every local mutation, and nowhere else.
    function onInput() {
      _hostOnInput();
      if (remoteApplying) return;
      for (let i = 0; i < changeListeners.length; i++) { try { changeListeners[i](); } catch (_) {} }
    }
    function notifyCaret() {
      if (sugCaretRefresh) sugCaretRefresh();
      if (remoteApplying) return;
      for (let i = 0; i < caretListeners.length; i++) { try { caretListeners[i](selA, selB); } catch (_) {} }
    }
    // setText() is a host-driven full reset that deliberately does NOT call onInput (no echo), so a
    // collab binding would otherwise keep a stale `last` and clobber the shared doc on the next keystroke.
    // notifyReseed lets a binding re-baseline (reset its `last`, re-pin awareness) without emitting an op.
    function notifyReseed() {
      for (let i = 0; i < reseedListeners.length; i++) { try { reseedListeners[i](); } catch (_) {} }
    }
    const PEOPLE = opts.people || [];
    // host-registered @ commands (see header) — validated once; malformed entries are dropped
    const ATCMDS = Array.isArray(opts.atCommands)
      ? opts.atCommands.filter(c => c && typeof c.name === "string" && c.name && typeof c.run === "function")
      : [];
    const scrollParent = opts.scrollParent || null;
    // read-only surface (see header): never caret-reveals, and every mutating affordance
    // (task checkboxes, table cells/tools/grips, image tools) is disabled. makeTabs forwards it.
    const readOnly = !!opts.readOnly;

    const imageUpload = opts.imageUpload || null;
    const resolveImg = opts.resolveImageSrc || (s => s);

    const fontListOpt = opts.fontList || null;
    let installedFams = [];          // resolved, filtered, deduped — read live by every picker
    let fontPickerRefresh = null;    // set by buildToolbar(); repopulates the select on resolve
    // self-contained HTML escape (no host dependency)
    const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g,
      c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    // __proto__:null is load-bearing, not decoration. On a bare object literal every
    // Object.prototype key reads back TRUTHY, so `@{s:f=constructor}` used to sail past the
    // `FONT_STACKS[m.f]` guard and push a *Function* as the CSS value ("font-family:function
    // Object() { [native code] }"). Null-prototyping the table closes that for every consumer
    // at once (styleDecls, both doc-style vars, and the toolbar's reflect-back).
    const FONT_STACKS = {
      __proto__: null,
      sans:    'var(--mde-sans)',
      serif:   'var(--mde-serif)',
      mono:    'var(--mde-mono)',
      poppins: 'var(--font-poppins, "Poppins"), var(--mde-sans)',
      georgia: 'Georgia, "Times New Roman", serif',
      times:   '"Times New Roman", Times, serif',
      arial:   'Arial, Helvetica, sans-serif',
      courier: '"Courier New", ui-monospace, monospace',
    };

    const FAMILY_RE = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._-]{0,63}$/u;
    // A LITERAL fallback, deliberately not var(--mde-sans): exported/copied HTML is read outside
    // this stylesheet, where an --mde-* var is undefined and would invalidate the whole
    // declaration and drop the font on the way into Gmail/Docs.
    const FAMILY_FB       = '-apple-system, "Helvetica Neue", sans-serif';
    const FAMILY_FB_SERIF = 'Georgia, "Times New Roman", serif';
    const FAMILY_FB_MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    // Parking value for the pickers' hidden "shows a font this machine doesn't list" option.
    // Contains NUL so FAMILY_RE can never admit it and no real family can collide with it.
    const FONT_CUSTOM_SENTINEL = " custom";
    function safeFamily(v, fb) {
      v = String(v == null ? "" : v).trim().normalize("NFC");
      if (FONT_STACKS[v]) return FONT_STACKS[v];      // built-in key, unchanged
      if (!FAMILY_RE.test(v)) return null;
      return '"' + v + '", ' + (fb || FAMILY_FB);
    }
    function safeColor(v) {
      v = String(v == null ? "" : v).trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(v)) return v;        // #abc / #aabbcc / #aabbccdd
      if (/^[a-zA-Z]{1,24}$/.test(v)) return v.toLowerCase(); // CSS named color
      return null;
    }
    function safeNum(v, lo, hi) { const n = parseFloat(v); return (isFinite(n) && n >= lo && n <= hi) ? n : null; }
    function parseStyleSpec(spec) {
      const out = {};
      String(spec == null ? "" : spec).split(";").forEach(part => {
        const eq = part.indexOf("="); if (eq < 0) return;
        const k = part.slice(0, eq).trim().toLowerCase(), v = part.slice(eq + 1).trim();
        if (k) out[k] = v;
      });
      return out;
    }
    // build a sanitized {prop:value} list once; reused for DOM styling AND html export
    function styleDecls(spec) {
      const m = parseStyleSpec(spec), d = [];
      let c;
      if (m.c  && (c = safeColor(m.c)))  d.push(["color", c]);
      if (m.bg && (c = safeColor(m.bg))) d.push(["background-color", c]);
      if (m.f  && (c = safeFamily(m.f)))  d.push(["font-family", c]);
      if (m.sz && (c = safeNum(m.sz, 0.5, 4))) d.push(["font-size", c + "em"]);
      if (m.u === "1") d.push(["text-decoration", "underline"]);
      return d;
    }
    // what a style span looks like on SCREEN (exports use styleDecls as it is): palette colours follow the theme,
    // and a hand-picked highlight brings the ink its words need (bedInk)
    function paintDecls(spec) {
      const d = styleDecls(spec), bg = (d.find(x => x[0] === "background-color") || [])[1], own = (d.find(x => x[0] === "color") || [])[1];
      const ink = bg && !HL_VARS[bg.toLowerCase()] ? bedInk(bg) : null, c = own && (ink && ink.pale ? own : tcPaint(own));   // on a pale bed, the text colour as picked too
      const out = d.map(([p, v]) => [p, p === "background-color" ? hlPaint(v) : p === "color" ? c : v]);
      if (ink) for (const k of ["x", "l", "d"]) out.push(["--hl-" + k, c || ink[k] || "initial"]);   // "initial" also keeps an outer highlight's ink out
      return out;
    }
    function applyStyleSpec(el, spec) { for (const [p, v] of paintDecls(spec)) el.style.setProperty(p, v); }
    function styleSpecToCss(spec) { return styleDecls(spec).map(([p, v]) => p + ":" + v).join(";"); }
    function styleSpecToStr(obj) {  // {c:'red', f:'poppins'} -> "c=red;f=poppins"  (empty values drop)
      return Object.keys(obj).filter(k => obj[k] != null && obj[k] !== "").map(k => k + "=" + obj[k]).join(";");
    }

    let text = "";
    let selA = 0, selB = 0;
    let hidRuns = [];    // [from, to] of each run of hidden lines (seenPos)
    let leaves = [];     // { el, s, len }  — every source char lives in exactly one leaf
    let blocks = [];     // { el, s, e }    — one per source line
    let toks = [];       // { el, s, e }    — inline spans, for reveal
    let composing = false, compAt = null;
    let suppress = false;
    let undo = [], redo = [], lastType = null, lastAt = 0;
    let tocRefresh = null;
    let wcRefresh = null;
    let cmtRefresh = null;   // COMMENTS: set by the side-comments feature; called after every render (paint + reposition + notify)
    let outlineRefresh = null; // OUTLINE: set when an outline listener is registered; recomputes headings + notifies
    let sugRefresh = null;      // SUGGESTIONS (1.16.0): the paint pass, called after every render
    let sugCaretRefresh = null; // SUGGESTIONS: the card follows the local caret
    let wcCaretRefresh = null;
    const outlineListeners = [], activeHeadingListeners = [];   // (declared here: a theme read at construction may already follow them)
    let barEl = null;          // TOOLBAR: the bar itself (declared here: a host's prefs reach applyPro during construction)
    let barRefresh = null;     // TOOLBAR: set when opts.toolbar is on; re-reads caretFormats() after caret/selection changes
    let findRefresh = null;    // FIND: set by the find bar; recomputes matches + repaints highlights after every render
    // The TYPING FORMAT armed at a caret (2.0.0; ⌘B-only before). Null means "whatever the marks
    // around the caret say" (ambientAt). Set, it is the WHOLE format the next typed character gets:
    // every emphasis kind and every style value, so colour, highlight, font, size and underline can
    // be chosen before typing, and a format can be switched OFF at the edge of a run. Nothing
    // touches `text` until there is a character to carry it (insertFormatted).
    //   { at: <source offset the arm is valid at>, fm: {b,em,del,code}, st: {c,bg,f,sz,u} }
    let pendInline = null;
    // Last table cell the caret sat in. The ⌥/ palette focuses its own input (mounted on
    // document.body), so by the time rootCommands() runs the DOM selection is no longer in the
    // cell and selInCell() reads false — this survives that, letting the palette offer the same
    // row/column ops the right-click menu does. Cleared whenever the caret lands outside a cell.
    let lastCellEl = null;
    // Markdown demotion: when acceptMd is on, emphasis marks (**, *, `, ~~) render but NEVER
    // show — not on caret entry, not on creation (Word/Docs feel: the syntax is an input
    // method, never a visible artifact). Formatting is added/removed via toggles (Cmd-B/I/U,
    // toolbar, palette), which unwrap the hidden markers in the source. Headers stay on the
    // separate block path. acceptMd off ⇒ raw marks stay shown (classic md).
    let acceptMd = (typeof opts.acceptMarkdown === "boolean") ? opts.acceptMarkdown : loadAcceptMd();

    /* ----- inline tokenizer (operates in absolute source offsets) ----- */

    const BLANK_GAP_RE = /^(?:[\s.,;:!?)\]}”’%\/-][^]*[\s(\[{“‘$]|\s*[\/:-]\s*|\s)$/;
    // …or nothing but the marks that open the run behind it ("_" typed against "**_word_**")
    function blankGap(mk, inner) { return BLANK_GAP_RE.test(inner) || inner === "~~" || (mk.length === 1 && inner === "**") || (inner.indexOf("@{") >= 0 && (inner.replace(CMK_RUN_RE, "").replace(/@\{s:[^}]*\}|@\{\/s\}/g, "") === "" || /^@\{ins:([a-z0-9]+)\}[^]*@\{\/ins:\1\}$/.test(inner))); }
    function onlyMarkers(inner) { return inner.indexOf("@{") >= 0 && inner.replace(CMK_RUN_RE, "") === ""; }
    function runLen(s, i) { let r = i + 1; while (s[r] === s[i]) r++; return r - i; }
    // "_⟨deleted⟩____": one or two underscores cut off a blank by a suggestion's or a comment's hidden marker are still blank
    const CMK_RUN_RE = /(?:@\{\/?(?:ins|del|c):[a-z0-9]{4,}\})+/g, CMK_HEAD_RE = /^(?:@\{\/?(?:ins|del|c):[a-z0-9]{4,}\})+/, CMK_TAIL_RE = /(?:@\{\/?(?:ins|del|c):[a-z0-9]{4,}\})+$/;
    function cutBlank(s, i) {
      if (s.indexOf("@{") < 0) return false;
      for (let j = i + runLen(s, i), m; s[j] === "@" && (m = CMK_HEAD_RE.exec(s.slice(j, j + 400))) && s[j + m[0].length] === "_";) { j += m[0].length; const r = runLen(s, j); if (r > 2) return true; j += r; }
      for (let j = i, m; s[j - 1] === "}" && (m = CMK_TAIL_RE.exec(s.slice(Math.max(0, j - 400), j))) && s[j - m[0].length - 1] === "_";) { j -= m[0].length; let r = 0; while (s[j - 1] === "_") { j--; r++; } if (r > 2) return true; }
      return false;
    }
    function findDouble(s, mk, from) {   // the next "**" / "__"; a blank is not a "__"
      let j = s.indexOf(mk, from);
      while (j >= 0 && mk === "__" && (runLen(s, j) > 2 || cutBlank(s, j))) j = s.indexOf(mk, j + runLen(s, j));
      return j;
    }
    function findSingle(s, ch, from) {
      for (let j = from; j < s.length; j++)
        if (s[j] === ch && s[j + 1] !== ch && s[j - 1] !== ch && j > from && !(ch === "_" && cutBlank(s, j))) return j;
      return -1;
    }

    function findStyleClose(s, from) {
      let depth = 0, i = from, n = s.length;
      while (i < n) {
        if (s[i] === "@" && s[i + 1] === "{") {
          if (s.startsWith("/s}", i + 2)) { if (depth === 0) return i; depth--; i += 5; continue; }
          if (s.startsWith("s:", i + 2)) { depth++; i += 2; continue; }
        }
        i++;
      }
      return -1;
    }
    /* A web or mail address is text all the way through: the "_" of "https://x.com/a_b_c" is not a mark, and "a_b@c.org"
       is not italic. Read as marks they were hidden, and any formatting on the line then saved the address with stars in
       it (2.0.0; every version before). A link is one thing too: a mark outside it never pairs with one inside. */
    const ADDR_RE = /(?:https?:\/\/|www\.)(?:~(?!~)|[^\s<>{}|"'`*~])+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi, LINK_SPAN_RE = /\[[^\]]*\]\([^)]*\)/g;
    function addressSpans(s) {
      if (!/:\/\/|www\.|\w@\w/i.test(s)) return [];
      const out = []; let m; ADDR_RE.lastIndex = 0;
      while ((m = ADDR_RE.exec(s))) {
        let a = m.index, b = a + m[0].length; while (s[a] === "_") a++;
        while (b > a && /[.,;:!?)\]]/.test(s[b - 1])) b--;
        if (s[b - 1] === "_" && (a > m.index || s.slice(0, m.index).indexOf("_") >= 0)) while (s[b - 1] === "_") b--;   // "_see https://x.com/a_b_": the last one closes the italics
        if (b > a) out.push([a, b]);
      }
      return out;
    }
    function linkSpans(s) { if (s.indexOf("](") < 0) return []; const out = []; let m; LINK_SPAN_RE.lastIndex = 0; while ((m = LINK_SPAN_RE.exec(s))) out.push([m.index, m.index + m[0].length]); return out; }
    function parseInline(content, base) {
      const out = []; let i = 0, ts = 0; const n = content.length;
      const addr = addressSpans(content), links = linkSpans(content), chips = content.indexOf("@{") >= 0;
      const cspans = chips || addr.length || links.length ? (chips ? chipSpansOf(content) : []).concat(links, addr) : null;
      const outside = (cl, again) => cspans && cspans.length ? closeOutside(cspans, cl, again) : cl;
      const pushText = end => { if (end > ts) out.push({ kind: "text", s: base + ts, text: content.slice(ts, end) }); };
      while (i < n) {
        const c = content[i];
        if (addr.length) { const ad = addr.find(x => x[0] === i); if (ad) { i = ad[1]; continue; } }
        if (c === "@" && content[i + 1] === "{") {
          const cl = content.indexOf("}", i + 2);
          if (cl > i + 1) {
            const inner = content.slice(i + 2, cl), ci = inner.indexOf(":");
            if (ci > 0) {
              const ctype = inner.slice(0, ci), cval = inner.slice(ci + 1);
              // "file" carries a HOST-OPAQUE target (a path, a tab id, a doc uuid) and nothing
              // else — no label, no separator. A "@{file:LABEL|TARGET}" shape was the obvious
              // alternative and is wrong here: "|" is the table-cell delimiter, so a file chip
              // inside a table would split the row. The label is resolved at render time via
              // opts.fileLabel, falling back to the target's basename.
              if (ctype === "person" || ctype === "date" || ctype === "file" || (ctype === "link" && cval)) {
                pushText(i); out.push({ kind: "chip", ctype, cval, s: base + i, e: base + cl + 1 }); i = cl + 1; ts = i; continue;
              }
              if (ctype === "s") {
                const close = findStyleClose(content, cl + 1);
                if (close >= 0) {
                  pushText(i);
                  out.push({ kind: "style", spec: cval, s: base + i, e: base + close + 5,
                             openEnd: base + cl + 1, closeStart: base + close, inner: content.slice(cl + 1, close) });
                  i = close + 5; ts = i; continue;
                }
              }
              // side-comment anchor markers: @{c:ID} (open) / @{/c:ID} (close). Standalone
              // atomic invisible leaves (NOT paired containers) — the highlight over the
              // anchored text is a post-render paint pass, so ranges may freely overlap.
              // A malformed id falls through to plain text (mid-typing safety).
              if ((ctype === "c" || ctype === "/c") && /^[a-z0-9]{4,}$/.test(cval)) {
                pushText(i);
                out.push({ kind: "cmark", close: ctype === "/c", id: cval, s: base + i, e: base + cl + 1 });
                i = cl + 1; ts = i; continue;
              }
              // suggested-edit markers (1.16.0): @{ins:ID} @{/ins:ID} @{del:ID} @{/del:ID}. Same atomic
              // invisible leaf as a comment anchor (kind "cmark", so every consumer that drops or keeps
              // anchors does the same here); `sug` says which. The paint pass styles what they enclose.
              if ((ctype === "ins" || ctype === "/ins" || ctype === "del" || ctype === "/del") && /^[a-z0-9]{4,}$/.test(cval)) {
                pushText(i);
                const close = ctype[0] === "/";
                out.push({ kind: "cmark", close, id: cval, sug: close ? ctype.slice(1) : ctype, s: base + i, e: base + cl + 1 });
                i = cl + 1; ts = i; continue;
              }
            }
          }
        }
        if (c === "%" && content[i + 1] === "%") {
          const cl = content.indexOf("%%", i + 2);   // a %%…%% comment: hidden by render, kept in source
          if (cl > i + 1) { pushText(i); out.push({ kind: "comment", open: "%%", close: "%%", s: base + i, e: base + cl + 2, inner: content.slice(i + 2, cl) }); i = cl + 2; ts = i; continue; }
          // unclosed %% (mid-typing): fall through to plain text
        }
        if (c === "<" && content[i + 1] === "!" && content[i + 2] === "-" && content[i + 3] === "-") {
          const cl = content.indexOf("-->", i + 4);   // an <!--…--> HTML comment: same hidden-by-render treatment as %%
          if (cl >= i + 4) { pushText(i); out.push({ kind: "comment", open: "<!--", close: "-->", s: base + i, e: base + cl + 3, inner: content.slice(i + 4, cl) }); i = cl + 3; ts = i; continue; }
          // unclosed <!-- (mid-typing / multiline): fall through to plain text
        }
        if (c === "`") {
          // a run of 2+ backticks (a ``` fence line, a ``x`` span) is never a single-backtick
          // span's delimiter: read as one, "```" painted an empty code chip plus an orphan `
          let r = i + 1; while (content[r] === "`") r++;
          if (r - i > 1) { i = r; continue; }
          const cl = outside(content.indexOf("`", i + 1), f => content.indexOf("`", f));
          if (cl > i) { pushText(i); out.push({ kind: "code", s: base + i, e: base + cl + 1, inner: content.slice(i + 1, cl) }); i = cl + 1; ts = i; continue; }
        }
        if (c === "_" || c === "*" || c === "~") { const r = runLen(content, i); if (r > (c === "_" ? 2 : 3) || (c === "_" && chips && cutBlank(content, i))) { i += r; continue; } }
        if ((c === "*" && content[i + 1] === "*") || (c === "_" && content[i + 1] === "_")) {
          const mk = content.slice(i, i + 2); let cl = outside(findDouble(content, mk, i + 2), f => findDouble(content, mk, f));
          if (c === "_" && (cl < 0 || blankGap(mk, content.slice(i + 2, cl)))) { i += 2; continue; }
          // "***both***", "**bold *both***": of three closing stars the first belongs to the italic run inside (2.0.0)
          if (c === "*" && cl > i + 2 && runLen(content, cl) === 3 && (content.slice(i + 2, cl).match(/(^|[^*])\*(?!\*)/g) || []).length % 2) cl++;
          if (c === "*" && cl > i + 2 && onlyMarkers(content.slice(i + 2, cl))) { i += 2; continue; }   // "f**⟨struck⟩**": four stars, two of them struck
          if (cl > i + 1) { pushText(i); out.push({ kind: "strong", mark: mk, s: base + i, e: base + cl + 2, inner: content.slice(i + 2, cl) }); i = cl + 2; ts = i; continue; }
        }
        if (c === "~" && content[i + 1] === "~") {
          const cl = outside(content.indexOf("~~", i + 2), f => content.indexOf("~~", f));
          if (cl > i + 1 && !onlyMarkers(content.slice(i + 2, cl))) { pushText(i); out.push({ kind: "del", mark: "~~", s: base + i, e: base + cl + 2, inner: content.slice(i + 2, cl) }); i = cl + 2; ts = i; continue; }
        }
        if ((c === "*" || c === "_") && content[i + 1] !== c) {
          const cl = outside(findSingle(content, c, i + 1), f => findSingle(content, c, f - 1));
          if (cl > i && !(c === "*" && onlyMarkers(content.slice(i + 1, cl))) && !(c === "_" && blankGap(c, content.slice(i + 1, cl)))) { pushText(i); out.push({ kind: "em", mark: c, s: base + i, e: base + cl + 1, inner: content.slice(i + 1, cl) }); i = cl + 1; ts = i; continue; }
        }
        if (c === "!" && content[i + 1] === "[") {
          const cb = content.indexOf("]", i + 2);
          if (cb > i && content[cb + 1] === "(") {
            const cp = content.indexOf(")", cb + 2);
            if (cp > cb) {
              pushText(i);
              // an adjacent %%img:…%% comment carries this image's render instructions
              // (size / alignment / text wrap) — same convention as the table %%cols%% line
              let e = cp + 1, spec = null;
              const m = /^%%img:([^%]*)%%/.exec(content.slice(cp + 1));
              if (m) { spec = m[1]; e += m[0].length; }
              out.push({ kind: "img", s: base + i, e: base + e, alt: content.slice(i + 2, cb), url: content.slice(cb + 2, cp), spec });
              i = e; ts = i; continue;
            }
          }
        }
        if (c === "[") {
          const cb = content.indexOf("]", i + 1);
          if (cb > i && content[cb + 1] === "(") {
            const cp = content.indexOf(")", cb + 2);
            if (cp > cb) { pushText(i); out.push({ kind: "link", s: base + i, e: base + cp + 1, ltext: content.slice(i + 1, cb), url: content.slice(cb + 2, cp) }); i = cp + 1; ts = i; continue; }
          }
        }
        i++;
      }
      pushText(n);
      return out;
    }

    /* ----- block classify ----- */
    function classify(ln, s, e) {
      let m;
      if ((m = ln.match(/^(#{1,6})(\s+)(.*)$/))) return { type: "h", lvl: m[1].length, mlen: m[1].length + m[2].length, s, e, raw: ln };
      if (ln.indexOf("[!") > 0 && (m = CALLOUT_RE.exec(ln))) return { type: "bq", call: m[2].toLowerCase(), q: m[1].length, mlen: m[1].length, s, e, raw: ln };   // the title line of a block
      if ((m = ln.match(/^(\s*>\s?)(.*)$/)))    { const li = BQ_LIST_RE.exec(m[2]); return { type: "bq", q: m[1].length, li, mlen: m[1].length + (li ? li[0].length : 0), s, e, raw: ln }; }
      if ((m = ln.match(/^(\s*[-*+]\s+\[( |x|X)\]\s+)(.*)$/))) return { type: "task", checked: m[2] !== " ", mlen: m[1].length, s, e, raw: ln };
      if ((m = ln.match(/^(\s*[-*+]\s+)(.*)$/)))  return { type: "li", mlen: m[1].length, s, e, raw: ln };
      if ((m = ln.match(/^(\s*\d+\.\s+)(.*)$/)))  return { type: "ol", mlen: m[1].length, s, e, raw: ln };
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(ln))        return { type: "hr", s, e, raw: ln };   // "___" is a blank (BLANK_GAP_RE's note)
      if (/^\s*%%.*%%\s*$/.test(ln))               return { type: "meta", s, e, raw: ln };
      if (/^\s*<!--.*-->\s*$/.test(ln))            return { type: "meta", s, e, raw: ln };
      if (ln.length === 0)                         return { type: "blank", s, e, raw: ln };
      return { type: "p", s, e, raw: ln };
    }

    // Which lines sit inside a CLEAN <!--…--> HTML-comment block (single- OR multi-
    // line). Those lines never render and never clean-export — but they stay in `text`,
    // so they round-trip to disk / the backend untouched.
    //   • Whole-line single comment (`^\s*<!--…-->\s*$`)  → hidden.
    //   • Block: a line that OPENS with `<!--` (no `-->` on it) … through a line that
    //     CLOSES with `-->` at its end  → every line in between hidden.
    // Deliberately conservative so a stray edit can't swallow real text: a mid-line
    // inline `text <!--…--> text` is left to parseInline's `tok.cm` (surrounding text
    // still shows); an open block whose close line has trailing text after `-->`, or
    // an UNCLOSED `<!--` (e.g. mid-typing), is left fully visible as plain text rather
    // than blanking content.
    function commentLines(lines) {
      const hidden = new Array(lines.length).fill(false);
      let open = -1;   // first line of a cleanly-opened, still-unclosed <!-- block, else -1
      for (let k = 0; k < lines.length; k++) {
        if (open < 0) {
          if (/^\s*<!--.*-->\s*$/.test(lines[k])) { hidden[k] = true; continue; }   // whole-line single
          if (/^\s*<!--/.test(lines[k]) && lines[k].indexOf("-->") < 0) open = k;    // clean block open
        } else if (/-->\s*$/.test(lines[k])) {                                        // clean block close
          for (let m = open; m <= k; m++) hidden[m] = true; open = -1;
        } else if (lines[k].indexOf("-->") >= 0) {                                    // text after --> ⇒ not clean
          open = -1;                                                                  // bail: leave the block visible
        }
      }
      return hidden;
    }
    // Machine-managed whole-line directives (same family as %%cols:%%): the document-styles
    // line and the per-paragraph first-line-indent line (Tab-key, Word-style; N counts
    // 0.5in/3em tab-stops, 0–6). Declared HERE — not with the doc-styles machinery further
    // down — so anything that runs during construction can call hiddenSourceLines() without
    // hitting the consts' TDZ.
    const DOC_LINE_RE = /^\s*%%doc:([^%]*)%%\s*$/;
    // The per-paragraph FORMAT line (1.17.0). Two spellings of one directive, both matched here
    // so every hidden-line predicate (render, lineSegments, exports, delete hardening) covers
    // them with no second regex to forget:
    //   %%ind:N%%            first-line indent only — the original Tab-key form, still written
    //                        whenever that is all a paragraph carries, so older docs and the
    //                        common case keep their exact source;
    //   %%pf:a=c;f=N|h=N%%   alignment (a = l|c|r|j) plus a first-line (f) OR hanging (h)
    //                        indent, in the same 0.5in/3em steps, 0–6.
    // It governs the ONE visible line directly below it (this engine is line-based: one source
    // line = one paragraph).
    const IND_LINE_RE = /^\s*%%(?:ind:(\d+)|pf:([a-z0-9=;]*))%%\s*$/;
    const PARA_ALIGN_KEYS = { KeyL: "", KeyE: "c", KeyR: "r", KeyJ: "j" };
    function paraFmtOf(ln) {
      const out = { a: "", f: 0, h: 0 };
      const m = IND_LINE_RE.exec(ln || "");
      if (!m) return out;
      const lvl = v => Math.max(0, Math.min(6, parseInt(v, 10) || 0));
      if (m[1] != null) { out.f = lvl(m[1]); return out; }
      for (const kv of m[2].split(";")) {
        const [k, v] = kv.split("=");
        if (k === "a" && /^[lcrj]$/.test(v || "")) out.a = v === "l" ? "" : v;
        else if (k === "f") out.f = lvl(v);
        else if (k === "h") out.h = lvl(v);
      }
      if (out.h) out.f = 0;   // first-line and hanging are one "special indent" slot (Word/Docs)
      return out;
    }
    function paraFmtLine(fm) {
      if (!fm.a && !fm.h) return fm.f ? "%%ind:" + fm.f + "%%" : "";
      const parts = [];
      if (fm.a) parts.push("a=" + fm.a);
      if (fm.h) parts.push("h=" + fm.h); else if (fm.f) parts.push("f=" + fm.f);
      return "%%pf:" + parts.join(";") + "%%";
    }
    // MDC_LINE_RE / MDR_LINE_RE (anchored side-comments + reactions) are declared at MODULE
    // scope above (shared with the statics); they're in scope here via the closure chain.
    // The full set of source lines render() never paints: <!--…--> comment lines/blocks plus
    // the machine-managed %%doc:…%% / %%ind:N%% / %%mdc:…%% / %%mdr:…%% directive lines. Shared
    // by render() and lineSegments() so "invisible to the eye" and "untouchable by formatting"
    // stay the SAME predicate — a styled/bolded directive line stops matching its whole-line
    // regex, demotes to an ordinary paragraph, and leaks raw %%…%% syntax (the %%ind:/font
    // corruption bug, fixed 2026-07-16).
    function hiddenSourceLines(lines) {
      const hidden = commentLines(lines);
      for (let k = 0; k < lines.length; k++)
        if (DOC_LINE_RE.test(lines[k]) || IND_LINE_RE.test(lines[k]) || MDC_LINE_RE.test(lines[k]) || MDR_LINE_RE.test(lines[k]) || MDS_LINE_RE.test(lines[k])) hidden[k] = true;
      return hidden;
    }

    // Which lines belong to a CLOSED ``` / ~~~ fenced code block: "open" | "body" | "close", else
    // null. Unclosed fences stay plain text (the <!-- rule above): typing ``` must not repaint the
    // rest of the document as code mid-keystroke. Same opener/closer grammar as the portable export.
    function fenceLines(lines, hidden) {
      const out = new Array(lines.length).fill(null);
      for (let k = 0; k < lines.length; k++) {
        if (hidden[k]) continue;
        const f = /^ {0,3}(`{3,}|~{3,})[^`~]*$/.exec(lines[k]);
        if (!f) continue;
        const closeRe = new RegExp("^ {0,3}" + (f[1][0] === "`" ? "`" : "~") + "{" + f[1].length + ",}\\s*$");
        let j = k + 1; while (j < lines.length && !hidden[j] && !closeRe.test(lines[j])) j++;
        if (j >= lines.length || hidden[j]) continue;
        out[k] = "open"; for (let m = k + 1; m < j; m++) out[m] = "body"; out[j] = "close";
        k = j;
      }
      return out;
    }

    /* ----- DOM building ----- */
    function leafSpan(str, s, cls) {
      const sp = document.createElement("span");
      sp.className = cls; sp.dataset.s = s; sp.dataset.len = str.length;
      sp.appendChild(document.createTextNode(str));
      leaves.push({ el: sp, s, len: str.length });
      return sp;
    }

    function styleMarkerLeaf(str, s) {
      const sp = document.createElement("span");
      sp.className = "stymk"; sp.dataset.s = s; sp.dataset.len = str.length;
      sp.setAttribute("contenteditable", "false");
      sp.appendChild(document.createTextNode(str));
      leaves.push({ el: sp, s, len: str.length, atomic: true });
      return sp;
    }

    function olEscLeaf(s) {
      const sp = document.createElement("span");
      sp.className = "olesc"; sp.dataset.s = s; sp.dataset.len = 2;
      sp.setAttribute("contenteditable", "false");
      const src = document.createElement("span"); src.className = "olesc-src"; src.textContent = "\\.";
      sp.appendChild(src);
      leaves.push({ el: sp, s, len: 2, atomic: true });
      return sp;
    }
    // After a line's inline content is built: find the text leaf holding the escape's "\." and split
    // it around an olEscLeaf. Splitting the built leaf (rather than the source before parsing) keeps
    // any emphasis or style span that opens before the digits intact. li0 = leaves.length before the
    // line's appendInline, so only this line's leaves are searched.
    function applyOlEsc(div, body, base, li0) {
      const m = OL_ESC_RE.exec(body); if (!m) return;
      const at = base + m[1].length;   // source offset of the backslash
      for (let k = li0; k < leaves.length; k++) {
        const lf = leaves[k], tn = lf.el.firstChild;
        if (lf.atomic || !tn || tn.nodeType !== 3 || lf.el.childNodes.length !== 1) continue;
        if (!(lf.s <= at && at + 2 <= lf.s + lf.len)) continue;
        const v = tn.nodeValue, off = at - lf.s;
        if (v.slice(off, off + 2) !== "\\.") return;
        const after = v.slice(off + 2);
        tn.nodeValue = v.slice(0, off); lf.len = off; lf.el.dataset.len = off;
        const esc = olEscLeaf(at); leaves.pop();   // olEscLeaf pushes at the end: re-seat it in order
        const sp = document.createElement("span");
        sp.className = lf.el.className; sp.dataset.s = at + 2; sp.dataset.len = after.length;
        sp.appendChild(document.createTextNode(after));
        lf.el.after(esc, sp);
        leaves.splice(k + 1, 0, { el: esc, s: at, len: 2, atomic: true }, { el: sp, s: at + 2, len: after.length });
        // an escape at the very end of the line still needs a caret box after the atomic leaf
        if (!after && !esc.nextSibling.nextSibling && esc.parentNode === div) sp.appendChild(document.createElement("br"));
        return;
      }
    }
    // a checklist line's box; the click flips the [ ] / [x] in the source
    function taskBox(checked, bs, bm) {
      const cb = document.createElement("button");
      cb.type = "button"; cb.className = "tcb"; cb.setAttribute("contenteditable", "false");
      cb.tabIndex = -1; cb.setAttribute("aria-label", checked ? "Mark incomplete" : "Mark complete");
      if (readOnly) cb.disabled = true;   // viewers see state, can't flip it
      cb.addEventListener("mousedown", ev => { ev.preventDefault(); ev.stopPropagation(); toggleTask(bs, bm); });
      return cb;
    }
    // the icon in a block's corner. In a document you can edit, it opens the list of kinds.
    function calloutBadge(call, at) {
      const id = calloutId(call), el = document.createElement(readOnly ? "span" : "button");
      el.className = "co-ico"; el.setAttribute("contenteditable", "false"); el.innerHTML = calloutIcon(id);
      if (readOnly) { el.setAttribute("role", "img"); el.setAttribute("aria-label", calloutName(call)); return el; }
      el.type = "button"; el.tabIndex = -1; el.title = "Change this block"; el.setAttribute("aria-label", calloutName(call) + " block: change its kind"); el.setAttribute("aria-haspopup", "menu");
      el.addEventListener("mousedown", ev => {
        ev.preventDefault(); ev.stopPropagation(); if (ev.button !== 0) return;
        const r = el.getBoundingClientRect(), go = to => () => { const t = calloutAt(at); if (t) recastCallouts([t], to); };
        openCtxRows(r.left - 8, r.bottom + 6, CALLOUT_MENU.map(k => ({ label: CALLOUTS[k][0], ico: '<span class="mde-co-dot" data-co="' + k + '">' + calloutIcon(k) + "</span>", check: k === id, run: go(k) }))
          .concat([{ sep: true }, { label: "Plain text", ico: '<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h8"/></svg>', run: go("") }]));
      });
      return el;
    }
    function listMarkerLeaf(str, s) {
      const sp = document.createElement("span");
      sp.className = "lmk"; sp.dataset.s = s; sp.dataset.len = str.length;
      sp.setAttribute("contenteditable", "false");
      sp.appendChild(document.createTextNode(str));
      leaves.push({ el: sp, s, len: str.length, atomic: true });
      return sp;
    }
    // a side-comment anchor marker (@{c:ID} / @{/c:ID}): one atomic, contenteditable-false,
    // display:none, NEVER-revealed leaf — like styleMarkerLeaf, but it carries no visual weight
    // at all (the yellow highlight over the anchored text is painted by paintCmtHl). NOT pushed
    // to `toks`, so unlike %% it never peeks open as raw syntax; caret skips it (atomic).
    function cmarkLeaf(str, s) {
      const sp = document.createElement("span");
      sp.className = "cmk"; sp.dataset.s = s; sp.dataset.len = str.length;
      sp.setAttribute("contenteditable", "false");
      sp.appendChild(document.createTextNode(str));
      leaves.push({ el: sp, s, len: str.length, atomic: true });
      return sp;
    }
    // 1.25.2: a style marker that reached a TEXT token is unpaired (the parser pairs every other
    // one). It is drawn as the same hidden atomic leaf a paired marker gets, so a doc saved with a
    // stray "@{/s}" stops showing it; the source keeps it until a delete on that line sweeps it
    // (styleSweep). Text that merely mentions the syntax inside code is a code token, not text.
    function appendTextLeaves(parent, str, s) {
      if (str.indexOf("@{") < 0) { parent.appendChild(leafSpan(str, s, "seg")); return; }
      let last = 0, m; STY_G_RE.lastIndex = 0;
      while ((m = STY_G_RE.exec(str))) {
        if (m.index > last) parent.appendChild(leafSpan(str.slice(last, m.index), s + last, "seg"));
        parent.appendChild(styleMarkerLeaf(m[0], s + m.index));
        last = m.index + m[0].length;
      }
      if (last < str.length || last === 0) parent.appendChild(leafSpan(str.slice(last), s + last, "seg"));
    }
    function appendInline(parent, content, base) {
      for (const t of parseInline(content, base)) {
        if (t.kind === "text") { appendTextLeaves(parent, t.text, t.s); continue; }
        if (t.kind === "chip") {
          const el = document.createElement("span");
          el.className = "chip chip-" + t.ctype;
          if (t.ctype === "person") applyAccent(el, t.cval);
          el.setAttribute("contenteditable", "false");
          el.dataset.s = t.s; el.dataset.len = t.e - t.s; el.dataset.atomic = "1";
          if (t.ctype === "file") {
            el.dataset.target = t.cval;
            const dr = drefOf(t.cval);   // 2026-12-12: a heading or tab of this document
            if (dr) paintDref(el, dr); else
            el.textContent = fileChipLabel(t.cval);

            if (!dr && /[\/\\.]/.test(t.cval)) el.title = t.cval;
            // same contract as a link: a plain click opens it, alt-click leaves the caret alone
            el.addEventListener("click", ev => {
              if (ev.altKey || ev.shiftKey || ev.metaKey || ev.ctrlKey) return;
              ev.preventDefault(); ev.stopPropagation(); openFileTarget(t.cval);
            });
          } else if (t.ctype === "date") {
            el.textContent = fmtDateLabel(t.cval);
            // a plain click re-dates the chip in the calendar (as in Docs); modifier-click leaves it alone
            el.addEventListener("click", ev => {
              if (ev.altKey || ev.shiftKey || ev.metaKey || ev.ctrlKey || readOnly) return;
              ev.preventDefault(); ev.stopPropagation(); openDatePicker(t.s, t.e, t.cval, el);
            });
          } else if (t.ctype === "link") {
            fillLinkChip(el, t.cval); el.dataset.lc = t.cval;
            // same contract as a link: a plain click opens it, alt-click leaves the caret alone
            el.addEventListener("click", ev => {
              if (ev.altKey || ev.shiftKey || ev.metaKey || ev.ctrlKey) return;
              ev.preventDefault(); ev.stopPropagation(); openHref(parseLinkChip(t.cval).url);
            });
          } else el.textContent = t.cval;
          leaves.push({ el, s: t.s, len: t.e - t.s, atomic: true });
          parent.appendChild(el); continue;
        }
        if (t.kind === "style") {
          // styled run: invisible atomic markers wrap normally-editable, recursed content
          const tok = document.createElement("span"); tok.className = "tok sty";
          applyStyleSpec(tok, t.spec);
          tok.appendChild(styleMarkerLeaf("@{s:" + t.spec + "}", t.s));
          appendInline(tok, t.inner, t.openEnd);
          tok.appendChild(styleMarkerLeaf("@{/s}", t.closeStart));
          parent.appendChild(tok); continue;   // intentionally NOT added to `toks` (never reveals)
        }
        if (t.kind === "cmark") {
          const mk = cmarkLeaf(content.slice(t.s - base, t.e - base), t.s);
          if (t.sug) mk.classList.add("smk");
          parent.appendChild(mk); continue;
        }
        if (t.kind === "comment") {
          // three leaves (open + inner + close) keep the leaf-coverage invariant; CSS hides it.
          // markers vary: a %%…%% or an <!--…--> HTML comment — both collapse the same way.
          const open = t.open || "%%", close = t.close || "%%";
          const tok = document.createElement("span"); tok.className = "tok cm";
          toks.push({ el: tok, s: t.s, e: t.e });
          tok.appendChild(leafSpan(open, t.s, "mk"));
          tok.appendChild(leafSpan(t.inner, t.s + open.length, "seg"));
          tok.appendChild(leafSpan(close, t.e - close.length, "mk"));
          parent.appendChild(tok); continue;
        }
        if (t.kind === "code") {
          const tok = document.createElement("span"); tok.className = "tok code";
          toks.push({ el: tok, s: t.s, e: t.e });
          tok.appendChild(leafSpan("`", t.s, "mk"));
          tok.appendChild(leafSpan(t.inner, t.s + 1, "seg"));
          tok.appendChild(leafSpan("`", t.e - 1, "mk"));
          parent.appendChild(tok); continue;
        }
        if (t.kind === "img") {
          // one atomic island (like a chip): the raw ![alt](src)%%img:…%% source is never
          // shown; the <img> renders with its %%img spec (width % / align / text wrap)
          const fig = document.createElement("span");
          fig.className = "mimg";
          fig.setAttribute("contenteditable", "false");
          fig.dataset.s = t.s; fig.dataset.len = t.e - t.s;
          const o = parseImgSpec(t.spec);
          if (o.wrap && (o.align === "left" || o.align === "right")) fig.classList.add("wrap-" + o.align);
          else if (o.align) fig.classList.add("al-" + o.align);
          if (o.w != null) fig.style.width = o.w + "%";
          const img = document.createElement("img");
          const src = safeImgSrc(t.url);
          if (src) img.src = resolveImg(src);
          img.alt = t.alt || ""; img.draggable = false;
          fig.appendChild(img);
          fig.addEventListener("mousedown", ev => { ev.preventDefault(); decorateImg(fig); });
          leaves.push({ el: fig, s: t.s, len: t.e - t.s, atomic: true });
          parent.appendChild(fig); continue;
        }
        if (t.kind === "link") {
          const tok = document.createElement("span"); tok.className = "tok a"; tok.dataset.href = t.url;
          // Source coordinates for the link affordance (click-to-open + the link bubble).
          // Deliberately NOT data-s/data-len: leafOf() walks up to the nearest [data-s],
          // so a data-s on the WRAPPER would swallow every leaf inside it and break
          // offset mapping for the link's own text.
          tok.dataset.ls = t.s; tok.dataset.le = t.e;
          tok.dataset.lus = t.s + 3 + t.ltext.length; tok.dataset.lue = t.e - 1;
          toks.push({ el: tok, s: t.s, e: t.e });
          tok.appendChild(leafSpan("[", t.s, "mk"));
          tok.appendChild(leafSpan(t.ltext, t.s + 1, "ltext"));
          tok.appendChild(leafSpan("](", t.s + 1 + t.ltext.length, "mk"));
          tok.appendChild(leafSpan(t.url, t.s + 3 + t.ltext.length, "url"));
          tok.appendChild(leafSpan(")", t.e - 1, "mk"));
          parent.appendChild(tok); continue;
        }
        // strong / em / del — markers, then recurse into inner for nesting
        const cls = t.kind === "strong" ? "b" : t.kind === "del" ? "del" : "em";
        const mlen = t.mark.length;
        const tok = document.createElement("span"); tok.className = "tok " + cls;
        toks.push({ el: tok, s: t.s, e: t.e });
        tok.appendChild(leafSpan(t.mark, t.s, "mk"));
        appendInline(tok, t.inner, t.s + mlen);
        tok.appendChild(leafSpan(t.mark, t.e - mlen, "mk"));
        parent.appendChild(tok);
      }
    }
    /* ----- Word/Docs-style list markers: each list line's depth (from leading-space
       indent) and STATIC marker are computed here; numbers/letters auto-renumber by
       position (1,2,3 / a,b,c / i,ii,iii), bullets cycle • ◦ ▪ by depth. The raw "- "/
       "1. " source is hidden (listMarkerLeaf); CSS draws the marker from data-marker. */
    const LIST_INDENT = 2;                  // spaces per nesting level
    const BULLET_GLYPHS = ["•", "◦", "▪"];
    function toAlpha(n) { let s = ""; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s || "a"; }
    function toRoman(n) {
      if (n <= 0) return "i";
      const map = [[1000,"m"],[900,"cm"],[500,"d"],[400,"cd"],[100,"c"],[90,"xc"],[50,"l"],[40,"xl"],[10,"x"],[9,"ix"],[5,"v"],[4,"iv"],[1,"i"]];
      let s = ""; for (const [v, sym] of map) while (n >= v) { s += sym; n -= v; } return s;
    }
    function listMarker(type, count, depth) {
      if (type === "ul") return BULLET_GLYPHS[depth % 3];
      const d = depth % 3, num = d === 1 ? toAlpha(count) : d === 2 ? toRoman(count) : String(count);
      return num + ".";
    }

    function computeListMarkers(lines, hidden) {
      const out = new Array(lines.length).fill(null), counts = [], srcSeen = [];
      let paused = null;   // the depth-0 ordered count a non-list line interrupted, or null
      for (let k = 0; k < lines.length; k++) {
        if (hidden[k]) continue;            // no-render comment block — leave counters as-is
        const ln = lines[k]; let mm, type = null, depth = 0;
        if ((mm = ln.match(/^( *)([-*+])\s+/)))      { type = "ul"; depth = Math.floor(mm[1].length / LIST_INDENT); }
        else if ((mm = ln.match(/^( *)(\d+)\.\s+/))) { type = "ol"; depth = Math.floor(mm[1].length / LIST_INDENT); }
        if (!type) {
          if (ln.trim() !== "") {
            if (/^\s{0,3}(#{1,6}\s|(-\s*){3,}$|(\*\s*){3,}$|(_\s*){3,}$)/.test(ln)) paused = null;
            else if (counts[0]) paused = { count: counts[0], src: srcSeen[0] };
            counts.length = 0; srcSeen.length = 0;
          }
          continue;                           // blanks keep the list alive
        }
        counts.length = depth + 1; srcSeen.length = depth + 1;   // drop deeper counters (restart on re-descent)
        if (depth === 0 && counts[0] === undefined && paused) {
          if (type === "ol" && parseInt(mm[2], 10) !== 1) { counts[0] = paused.count; srcSeen[0] = paused.src; }
          paused = null;
        }
        if (type === "ol") {
          const srcNum = parseInt(mm[2], 10), prevCount = counts[depth], prevSrc = srcSeen[depth];
          const val = prevCount === undefined ? 1                                     // fresh depth → start the sequence at 1/a/i
                    : (srcNum === 1 && prevSrc !== 1 && srcNum !== prevSrc + 1) ? 1   // bare "1." after a run past 1 → explicit restart ("0." then "1." is a plain continuation)
                    : prevCount + 1;                                                   // otherwise count by position (the digit may be stale)
          counts[depth] = val; srcSeen[depth] = srcNum;

          out[k] = { depth, count: val, marker: listMarker("ol", val, depth) };
        }
        else { counts[depth] = 0; srcSeen[depth] = undefined; out[k] = { depth, count: 0, marker: listMarker("ul", 0, depth) }; }   // a bullet breaks the ordered run at its depth
      }
      return out;
    }
    function render() {
      suppress = true;
      surface.textContent = "";
      leaves = []; blocks = []; toks = []; hidRuns = [];
      const lines = text.split("\n");
      applyDocVars(lines);   // document-level styles ride a hidden %%doc:…%% line
      const starts = []; { let o = 0; for (let k = 0; k < lines.length; k++) { starts.push(o); o += lines[k].length + 1; } }
      // comment lines/blocks + the machine-managed %%doc:…%% / %%ind:N%% lines — never
      // rendered or peeked; they collapse like a <!--…--> block (atomic island)
      const hidden = hiddenSourceLines(lines);
      const listInfo = computeListMarkers(lines, hidden);
      const fences = fenceLines(lines, hidden), callouts = calloutLines(lines, hidden, fences), quoted = quoteMarkers(lines, hidden);
      let i = 0;
      while (i < lines.length) {
        // A whole <!--…--> comment block: kept verbatim in `text`, but NOT rendered.
        // display:none takes it out of layout entirely — no caret, selection, or
        // highlight can ever enter it (unlike a zero-height line, which stays in flow).
        // One ATOMIC leaf spans the block so offset-mapping treats it as a single unit
        // the caret only ever sits beside, exactly like a table/chip island.
        if (hidden[i]) {
          let j = i; while (j < lines.length && hidden[j]) j++;
          const hs = starts[i], he = starts[j - 1] + lines[j - 1].length;
          const ph = document.createElement("div"); ph.className = "ln cmh";
          blocks.push({ el: ph, s: hs, e: he }); hidRuns.push([hs, he]);
          leaves.push({ el: ph, s: hs, len: he - hs, atomic: true });
          surface.appendChild(ph);
          i = j; continue;
        }
        // a CLOSED ``` / ~~~ fenced block: every line painted verbatim (no inline parse, so
        // `_` / `*` in code stay literal) in a monospace block; the fence lines stay visible,
        // dimmed, so the block can be edited or removed like any other text.
        if (fences[i]) {
          const ln = lines[i], s = starts[i], kind = fences[i];
          const div = document.createElement("div");
          div.className = "ln cb" + (kind === "open" ? " cb-open" : kind === "close" ? " cb-close" : "");
          blocks.push({ el: div, s, e: s + ln.length });
          const sp = leafSpan(ln, s, kind === "body" ? "seg" : "seg cbmk");
          if (ln === "") sp.appendChild(document.createElement("br"));
          div.appendChild(sp);
          surface.appendChild(div);
          i++; continue;
        }
        // a table run = optional "%%cols%%" line + header row + delimiter + body rows.
        // Look AHEAD so a preceding cols line is claimed INTO the table's source range.
        const colsMeta = isColsLine(lines[i]) && i + 2 < lines.length && isRow(lines[i + 1]) && isDelim(lines[i + 2]);
        const tableTop = isRow(lines[i]) && i + 1 < lines.length && isDelim(lines[i + 1]);
        if (colsMeta || tableTop) {
          const hdr = colsMeta ? i + 1 : i;
          let j = hdr + 2; while (j < lines.length && isRow(lines[j])) j++;
          const s = starts[i], e = starts[j - 1] + lines[j - 1].length;
          surface.appendChild(renderTable(lines.slice(i, j), s, e));
          i = j; continue;
        }
        const ln = lines[i], s = starts[i], b = classify(ln, s, s + ln.length);
        const div = document.createElement("div");
        div.className = "ln " + ({ h: "h h" + b.lvl, bq: "bq", li: "li", ol: "ol", task: "li task", hr: "hr", blank: "blank", p: "p", meta: "meta" }[b.type] || "p");
        blocks.push({ el: div, s: b.s, e: b.e });
        // per-paragraph format line directly above (see IND_LINE_RE): alignment for prose-like
        // blocks, first-line / hanging indent for plain paragraphs only
        if (i > 0 && (b.type === "p" || b.type === "h" || b.type === "bq" || b.type === "blank")) {
          const fm = paraFmtOf(lines[i - 1]);
          if (fm.a) div.dataset.align = fm.a;
          if (b.type === "p") {
            if (fm.h) { div.style.setProperty("--p-indent", (-fm.h * 3) + "em"); div.style.setProperty("--p-hang", (fm.h * 3) + "em"); }
            else if (fm.f) div.style.setProperty("--p-indent", (fm.f * 3) + "em");
          }
        }
        if (b.type === "h" || b.type === "bq") {
          // acceptMd (Word feel): the "# "/"> " prefix is a hidden ATOMIC leaf — it never
          // shows, and backspace at content start removes the whole prefix (de-formats).
          // Classic mode keeps the caret-reveal .blockmk behavior.
          if (acceptMd) div.appendChild(listMarkerLeaf(b.raw.slice(0, b.mlen), b.s));
          else div.appendChild(leafSpan(b.raw.slice(0, b.mlen), b.s, "blockmk"));
          const hBody = b.raw.slice(b.mlen), co = callouts[i];
          if (co) {   // a block: one ground under all its lines, the icon and the coloured title on the first
            div.classList.add("co"); div.dataset.co = calloutId(co.call);
            if (i === co.first) { div.classList.add("co-open"); div.appendChild(calloutBadge(co.call, b.s)); if (hBody === "") div.dataset.ph = calloutName(co.call); }
            if (i === co.last) div.classList.add("co-close");
          }
          if (b.li) { div.classList.add("qli"); div.dataset.marker = quoted[i]; div.style.setProperty("--li-depth", Math.floor(b.li[1].length / LIST_INDENT)); if (/\d/.test(quoted[i])) div.classList.add("num");
            if (b.li[4]) { div.classList.add("qtask"); if (b.li[4] !== " ") div.classList.add("done"); div.appendChild(taskBox(b.li[4] !== " ", b.s, b.mlen)); } }
          if (hBody === "") {
            const sp = leafSpan("", b.s + b.mlen, "seg");
            sp.appendChild(document.createElement("br"));
            div.appendChild(sp);
          } else {
            const li0 = leaves.length;
            appendInline(div, hBody, b.s + b.mlen);
            if (acceptMd) applyOlEsc(div, hBody, b.s + b.mlen, li0);   // "# 1\. x" (an escaped line made a heading)
          }
        } else if (b.type === "task") {
          // checklist item: the raw "- [ ] " source is a hidden atomic leaf; a real
          // clickable checkbox is drawn in its place and toggles the [ ]/[x] in source
          const info = listInfo[i] || { depth: 0 };
          if (b.checked) div.classList.add("done");
          div.style.setProperty("--li-depth", info.depth);
          div.appendChild(listMarkerLeaf(b.raw.slice(0, b.mlen), b.s));
          div.appendChild(taskBox(b.checked, b.s, b.mlen));
          const tBody = b.raw.slice(b.mlen);
          if (tBody === "") {
            const sp = leafSpan("", b.s + b.mlen, "seg");
            sp.appendChild(document.createElement("br"));
            div.appendChild(sp);
          } else {
            appendInline(div, tBody, b.s + b.mlen);
          }
        } else if (b.type === "li" || b.type === "ol") {
          const info = listInfo[i] || { depth: 0, marker: b.type === "ol" ? "1." : "•" };
          div.dataset.marker = info.marker; div.style.setProperty("--li-depth", info.depth);
          div.appendChild(listMarkerLeaf(b.raw.slice(0, b.mlen), b.s));   // hidden atomic source marker
          const liBody = b.raw.slice(b.mlen);
          if (liBody === "") {
            // EMPTY item: give it a real editable caret box AFTER the marker (mirror the blank
            // branch). Without this its only child is the display:none .lmk, so on refocus/reload
            // the native caret collapses to the line start — landing BEFORE the bullet ("text-").
            const sp = leafSpan("", b.s + b.mlen, "seg");
            sp.appendChild(document.createElement("br"));
            div.appendChild(sp);
          } else {
            appendInline(div, liBody, b.s + b.mlen);
          }
        } else if (b.type === "hr") {
          div.appendChild(leafSpan(b.raw, b.s, "seg"));
        } else if (b.type === "blank") {
          div.dataset.s = b.s; div.dataset.len = 0;
          leaves.push({ el: div, s: b.s, len: 0 });
          div.appendChild(document.createElement("br"));
        } else {
          const li0 = leaves.length;
          appendInline(div, b.raw, b.s);
          if (acceptMd && b.type === "p") applyOlEsc(div, b.raw, b.s, li0);
        }
        surface.appendChild(div);
        i++;
      }
      applyReveal();
      suppress = false;
      if (cmtRefresh) cmtRefresh();
      if (sugRefresh) sugRefresh();
      if (outlineRefresh) outlineRefresh();
      if (tocRefresh) tocRefresh();
      if (wcRefresh) wcRefresh();
      if (remoteCarets.length) positionRemoteCarets();   // additive: re-pin overlays after each rebuild
      if (findRefresh) findRefresh();
    }

    // → by line: null, or { call, first, last } of its block. "> [!note] …" starts one and the quote lines under it are
    // its text; hidden lines between them (a comment's data, an alignment) belong to neither and end nothing.
    function calloutLines(lines, hid, fen) {
      const out = new Array(lines.length).fill(null); if (!lines.some(l => l.indexOf("[!") > 0)) return out;
      hid = hid || hiddenSourceLines(lines); fen = fen || fenceLines(lines, hid); let cur = null;
      for (let k = 0; k < lines.length; k++) {
        if (hid[k]) continue;
        const b = fen[k] ? null : classify(lines[k], 0, lines[k].length);
        if (!b || b.type !== "bq") { cur = null; continue; }
        if (b.call) cur = { call: b.call, first: k, last: k };
        if (cur) { cur.last = k; out[k] = cur; }
      }
      return out;
    }
    // → by line: what a list marker inside a quote shows ("\u2022", or its number: a run counts on from its first digit)
    function quoteMarkers(lines, hid) {
      const out = new Array(lines.length).fill(""); let cnt = [];
      for (let k = 0; k < lines.length; k++) {
        if (hid[k]) continue;
        const b = lines[k].indexOf(">") >= 0 ? classify(lines[k], 0, lines[k].length) : null, li = b && b.type === "bq" ? b.li : null;
        if (!li) { cnt = []; continue; }
        const d = Math.floor(li[1].length / LIST_INDENT), num = /\d/.test(li[2]); cnt.length = d + 1;
        cnt[d] = num ? (cnt[d] ? cnt[d] + 1 : parseInt(li[2], 10)) : 0; out[k] = li[4] ? (li[4] === " " ? "\u2610" : "\u2611") : num ? cnt[d] + "." : "\u2022";
      }
      return out;
    }
    // the block at a position, with where its line is: { call, first, last, k, lines, starts, hid }, or null
    function calloutAt(pos) {
      if (text.indexOf("[!") < 0) return null;
      const ls = lineStart(pos); let le = text.indexOf("\n", pos); if (le < 0) le = text.length;
      if (classify(text.slice(ls, le), ls, le).type !== "bq") return null;
      const lines = text.split("\n"), hid = hiddenSourceLines(lines), T = lineTable(lines), k = T.at(ls), c = calloutLines(lines, hid)[k];
      return c ? { call: c.call, first: c.first, last: c.last, k, lines, starts: T.starts, hid } : null;
    }

    /* ----- tables: GFM detected in source, rendered house-style; cells are
       native-edited islands that reserialize the table back into the source ----- */
    function isRow(ln) { return /^\s*\|.*\|\s*$/.test(ln); }
    function isDelim(ln) { const t = ln.trim(); return /^[\s|:\-]+$/.test(t) && t.indexOf("-") >= 0 && t.indexOf("|") >= 0; }
    // column widths persist as a "%%cols:34,33,33%%" comment line directly above the table (percent of table width)
    function isColsLine(ln) { return /^\s*%%cols:[^%]*%%\s*$/.test(ln); }
    function colsFromCSV(csv) { if (!csv) return null; const a = String(csv).split(",").map(x => parseFloat(x)).filter(n => !isNaN(n) && n > 0); return a.length ? a : null; }
    function parseCols(ln) { const m = /^\s*%%cols:([^%]*)%%\s*$/.exec(ln); return m ? colsFromCSV(m[1]) : null; }
    // optional table width rides the SAME %%cols%% line as "w:NN" (percent of the surface, 20–100)
    function parseTW(ln) { const m = /\bw:(\d+(?:\.\d+)?)/.exec(ln || ""); if (!m) return null; const v = parseFloat(m[1]); return (v >= 20 && v <= 100) ? v : null; }
    // whole-table horizontal align (a:l|c|r, default l) and all-cells vertical align (va:t|m|b, default t)
    // ride the SAME %%cols%% line, read independently like w: (defaults are omitted so plain tables stay clean)
    function parseAlign(ln) { const m = /\ba:([lcr])\b/.exec(ln || ""); return m ? m[1] : null; }
    function parseVAlign(ln) { const m = /\bva:([tmb])\b/.exec(ln || ""); return m ? m[1] : null; }
    // strip only the single padding space GFM puts around cell content, so spaces the user types survive a re-render
    function splitCells(row) { let t = row.trim(); if (t[0] === "|") t = t.slice(1); if (t[t.length - 1] === "|") t = t.slice(0, -1); return t.split("|").map(c => c.replace(/^ /, "").replace(/ $/, "")); }
    function cellText(cell) { return (cell.textContent || "").replace(/​/g, "").replace(/[\r\n]+/g, " ").replace(/\|/g, "/"); }

    // 2.0.0: read by the document's own parser (parseInline), so a cell shows what the formatting model edits.
    // Links, images and hidden comments are plain text in a cell; lineModel(…, cell) says the same.
    function cellInlineToHtml(seg) {
      let out = "";
      for (const t of parseInline(seg, 0)) {
        if (t.kind === "text") out += esc(t.text.replace(/@\{s:[^}]*\}|@\{\/s\}/g, ""));   // an unpaired style marker is never shown
        else if (t.kind === "strong") out += "<strong>" + cellInlineToHtml(t.inner) + "</strong>";
        else if (t.kind === "em") out += "<em>" + cellInlineToHtml(t.inner) + "</em>";
        else if (t.kind === "del") out += "<del>" + cellInlineToHtml(t.inner) + "</del>";
        else if (t.kind === "code") out += "<code>" + esc(t.inner) + "</code>";
        else if (t.kind === "chip") out += cellChipHtml(t.ctype, t.cval);
        else if (t.kind === "style") {   // a colour / highlight / size span; it showed as raw "@{s:…}" in a cell
          const css = paintDecls(t.spec).map(([p, v]) => p + ":" + v).join(";");
          if (t.inner) out += '<span class="sty" data-sty="' + esc(t.spec) + '" style="' + esc(css) + '">' + cellInlineToHtml(t.inner) + "</span>";
        }
        else if (t.kind === "link") out += "[" + cellInlineToHtml(t.ltext) + "](" + esc(t.url) + ")";
        else if (t.kind !== "cmark" || t.sug) out += esc(seg.slice(t.s, t.e));
      }
      return out;
    }
    // Defensive: comment ops never anchor inside a table run, but if an anchor marker ever lands
    // in a cell (paste, hand-edit) the cell mini-parser would show it raw — strip it here.

    function cellChipHtml(type, val) {
      const tok = "@{" + type + ":" + val + "}";
      const dr = type === "file" && drefOf(val);
      if (dr) { const el = document.createElement("span"); el.className = "chip chip-file"; el.setAttribute("contenteditable", "false"); el.dataset.chip = tok; paintDref(el, dr); return el.outerHTML; }
      const label = type === "date" ? fmtDateLabel(val) : type === "file" ? fileChipLabel(val) : type === "link" ? linkChipLabel(val) : val;
      if (type === "link") {   // 1.25.0: icon + title, the address as its tooltip
        const lp = parseLinkChip(val);
        return '<span class="chip chip-link chip-link-' + (lp.kind || "web") + '" contenteditable="false" data-chip="' + esc(tok) + '" title="' + esc(lp.url) + '">' + chipIcoHtml(lp.kind) + '<span class="chip-t">' + esc(label) + "</span></span>";
      }
      const p = type === "person" ? personOf(val) : null;
      let style = "";
      if (p && p.accent) style = ' style="--mde-chip-accent:' + esc(p.accent) + (p.accentBg ? ";--mde-chip-accent-bg:" + esc(p.accentBg) : "") + (p.accentBorder ? ";--mde-chip-accent-border:" + esc(p.accentBorder) : "") + '"';
      const title = type === "file" && /[\/\\.]/.test(val) ? ' title="' + esc(val) + '"' : "";
      return '<span class="chip chip-' + type + (p && p.accent ? " chip-accent" : "") + '" contenteditable="false" data-chip="' + esc(tok) + '"' + style + title + ">" + esc(label) + "</span>";
    }
    function cellMdToHtml(md) { return String(md == null ? "" : md).replace(/@\{\/?c:[a-z0-9]{4,}\}/g, "").split("<br>").map(cellInlineToHtml).join("<br>"); }
    // Renumber contiguous ordered-list runs in a cell's markdown ("1. ", "2. ", …). Lines are
    // <br>-separated; any non-numbered line ends the run and restarts the count. Deliberately done
    // at SERIALIZE time rather than in each edit handler: every path that changes a cell (typing,
    // Enter, paste, delete, drag) already funnels through cellToMd → syncTable → re-render, so one
    // rule here keeps the numbering right everywhere instead of needing a fix per keystroke path.
    // It also means the Enter handler can insert a placeholder "1. " and let this correct it.
    function cellRenumber(md) {
      let n = 0;
      return String(md == null ? "" : md).split("<br>").map(line => {
        const m = /^(\d+)\.\s/.exec(line);
        if (!m) { n = 0; return line; }
        return (++n) + ". " + line.slice(m[0].length);
      }).join("<br>");
    }
    /* Walk the rich-contenteditable cell DOM back into markdown. 2.0.0: each line of the cell is one flat model
       (see lineModel), written by the document's serializer. It used to be written run by run, so "code" with
       bold on it lost the bold and touching runs could spell something else. A cell nobody has touched gives
       back its own source: an edit in one cell never respells the others. */
    function cellToMd(cell) {
      if (cell._md != null && cell.innerHTML === cell._html) return cell._md;
      const lines = [[]], push = (text, f, atom) => lines[lines.length - 1].push({ [atom ? "atom" : "ch"]: true, text, s: 0, fm: Object.assign({}, f.fm), st: Object.assign({}, f.st) });
      (function walk(node, f) {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 3) {
            for (const c of ch.nodeValue.replace(/​/g, "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n")) {
              if (c === "\n") lines.push([]); else push(c === "|" ? "/" : c, f);   // pre-wrap cells: the browser's own line break is a "\n"
            }
          } else if (ch.nodeType === 1) {
            const tag = ch.tagName.toLowerCase();
            if (tag === "br") { lines.push([]); continue; }
            if (ch.dataset && ch.dataset.chip) { push(ch.dataset.chip, f, true); continue; }   // a chip: its token, verbatim
            const css = ch.style || {}, g = copyFmt(f);
            if (tag === "b" || tag === "strong" || /^(bold|[6-9]00)$/.test(css.fontWeight || "")) g.fm.b = true;
            if (tag === "i" || tag === "em" || css.fontStyle === "italic") g.fm.em = true;
            if (tag === "code" || tag === "tt") g.fm.code = true;
            if (tag === "del" || tag === "s" || tag === "strike") g.fm.del = true;
            if (ch.dataset && ch.dataset.sty) Object.assign(g.st, parseStyleSpec(ch.dataset.sty));
            if ((tag === "div" || tag === "p") && lines[lines.length - 1].length) lines.push([]);   // block boundary → line break
            walk(ch, g);
          }
        }
      })(cell, { fm: {}, st: {} });
      if (lines.length === 2 && !lines[0].length && !lines[1].length) return "";   // a lone <br> is the browser's filler in an emptied cell
      return cellRenumber(lines.map(its => serializeModel(its, true).text).join("<br>"));
    }
    /* A cell's caret space: text chars, each <br> as 1, and each chip as 1 (a chip is an atomic,
       contenteditable=false span whose label is NOT part of the offset; its text is skipped). */
    function cellWalker(cell) {
      return document.createTreeWalker(cell, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: x => {
        if (x.nodeType === 3) return (x.parentElement && x.parentElement.closest("[data-chip]")) ? 3 : 1;
        return (x.nodeName === "BR" || (x.dataset && x.dataset.chip)) ? 1 : 3;
      } });
    }
    function cellUnitLen(n) { return n.nodeType === 3 ? n.nodeValue.length : 1; }
    function cellLen(cell) { let n = 0; const w = cellWalker(cell); let k; while ((k = w.nextNode())) n += cellUnitLen(k); return n; }
    function cellLineStartNode(cell) {   // first top-level child of the caret's visual line (after the previous <br>)
      const sel = document.getSelection(); if (!sel.rangeCount || !cell.contains(sel.focusNode)) return null;
      let fc = sel.focusNode; while (fc && fc.parentNode !== cell) fc = fc.parentNode;
      const kids = [...cell.childNodes]; let fi = kids.indexOf(fc); if (fi < 0) fi = kids.length - 1;
      let start = fi; while (start > 0 && kids[start - 1].nodeName !== "BR") start--;
      return kids[start] || null;
    }
    const CELL_LIST_RE = /^(?:•\s|\d+\.\s)/;                                    // either list marker
    function cellLineIsBullet(cell) { const fn = cellLineStartNode(cell); return /^•\s/.test((fn && fn.textContent) || ""); }
    function cellLineIsNumber(cell) { const fn = cellLineStartNode(cell); return /^\d+\.\s/.test((fn && fn.textContent) || ""); }
    // Toggle a list prefix on the caret's line. kind "ul" → "• ", "ol" → "1. " (cellRenumber fixes
    // the ordinal on serialize). Toggling the OTHER kind onto a list line swaps the marker rather
    // than stacking them, so ⌘⇧7 on a bullet line converts it instead of producing "• 1. text".
    function cellToggleList(cell, kind) {
      const fn = cellLineStartNode(cell); if (fn === null && !document.getSelection().rangeCount) return;
      const ft = fn && fn.nodeType === 3 ? fn : (fn && fn.firstChild && fn.firstChild.nodeType === 3 ? fn.firstChild : null);
      const want = kind === "ol" ? "1. " : "• ";
      if (ft && CELL_LIST_RE.test(ft.nodeValue)) {
        const had = /^•\s/.test(ft.nodeValue) ? "ul" : "ol";
        ft.nodeValue = ft.nodeValue.replace(CELL_LIST_RE, "");
        if (had !== kind) ft.nodeValue = want + ft.nodeValue;                    // swap, don't stack
      } else {
        cell.insertBefore(document.createTextNode(want), fn || null);
      }
      syncTable(cell);
    }
    function rowGFM(cells, cols) { let o = "|"; for (let c = 0; c < cols; c++) o += " " + (cells[c] != null ? String(cells[c]) : "") + " |"; return o; }
    function emitTable(head, body, widths, tw, align, valign, sep) {
      const cols = head.length;
      const out = [];
      // column widths AND optional table width (w:NN) / align (a:X) / vertical-align (va:X) ride one
      // %%cols%% meta line above the table. Non-default flags append as space-separated tokens.
      const colsCsv = (widths && widths.length) ? widths.slice(0, cols).join(",") : "";
      const flags = [];
      if (tw != null && tw < 100) flags.push("w:" + tw);
      if (align && /^[lcr]$/.test(align) && align !== "l") flags.push("a:" + align);       // 'l' is default → omit
      if (valign && /^[tmb]$/.test(valign) && valign !== "t") flags.push("va:" + valign);   // 't' is default → omit
      const meta = colsCsv + (flags.length ? (colsCsv ? " " : "") + flags.join(" ") : "");
      if (meta) out.push("%%cols:" + meta + "%%");   // re-emitted on EVERY edit so it survives
      out.push(rowGFM(head, cols), "|" + head.map((_, c) => " " + (sep && /^(?::-+:?|-+:)$/.test(sep[c] || "") ? sep[c] : "---") + " |").join(""));   // 2.0.0: ":---:" says how other apps align the column; keep it
      body.forEach(r => out.push(rowGFM(r, cols)));
      return out.join("\n");
    }
    function cellOf(node) { if (!node) return null; const el = node.nodeType === 3 ? node.parentElement : node; return el && el.closest ? el.closest(".mcell") : null; }
    function selInCell() { const s = document.getSelection(); return !!(s && s.rangeCount && cellOf(s.anchorNode)); }

    function mkCell(tag, content, r, c) {
      const cell = document.createElement(tag); cell.className = "mcell";
      cell.setAttribute("contenteditable", readOnly ? "false" : "true");   // rich (was plaintext-only): allows <br>, bold, italic; read-only viewers get inert cells
      cell.dataset.r = r; cell.dataset.c = c; cell.innerHTML = cellMdToHtml(content);
      if (!readOnly) { cell._md = content; cell._html = cell.innerHTML; }   // untouched, it hands this back (cellToMd)
      let comp = false;   // an accent or an IME composes in place: rewriting the cell under it broke the composition
      cell.addEventListener("compositionstart", () => { comp = true; });
      cell.addEventListener("compositionend", () => { comp = false; syncTable(cell); });
      cell.addEventListener("input", e => { e.stopPropagation(); if (!composing && !comp) syncTable(cell); });
      cell.addEventListener("keydown", onCellKey);
      cell.addEventListener("click", e => {   // a chip in a cell: date → re-date it, file → open it (as outside tables)
        const chip = e.target.closest && e.target.closest("[data-chip]"); if (!chip || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return;
        const m = /^@\{(date|file|link):([^{}]+)\}$/.exec(chip.dataset.chip || ""); if (!m) return;
        e.preventDefault(); e.stopPropagation();
        if (m[1] === "file") openFileTarget(m[2]);
        else if (m[1] === "link") openHref(parseLinkChip(m[2]).url);
        else if (!readOnly) { cell.focus({ preventScroll: true }); openDatePicker(0, 0, m[2], chip, { cell, chip }); }   // focus: the picker's keys arrive through the cell
      });
      cell.addEventListener("paste", e => { e.stopPropagation(); e.preventDefault(); let d = ((e.clipboardData || window.clipboardData).getData("text/plain") || "").replace(/\|/g, "/"); d = esc(d).replace(/\r?\n/g, "<br>"); document.execCommand("insertHTML", false, d); });
      cell.addEventListener("copy", e => e.stopPropagation());
      cell.addEventListener("cut", e => e.stopPropagation());
      return cell;
    }
    function renderTable(rawLines, s, e) {
      let widths = null, tw = null, align = null, valign = null, off = 0;
      if (isColsLine(rawLines[0])) { widths = parseCols(rawLines[0]); tw = parseTW(rawLines[0]); align = parseAlign(rawLines[0]); valign = parseVAlign(rawLines[0]); off = 1; }   // claim a leading %%cols%% line
      const head = splitCells(rawLines[off]);
      const body = rawLines.slice(off + 2).map(splitCells);
      const cols = Math.max(head.length, body.reduce((m, r) => Math.max(m, r.length), 0), 1);
      const wrap = document.createElement("div"); wrap.className = "mtable-wrap"; wrap.setAttribute("contenteditable", "false");
      wrap.dataset.s = s; wrap.dataset.e = e;
      wrap._sep = splitCells(rawLines[off + 1]).map(x => x.trim());
      if (widths) wrap.dataset.cols = widths.join(",");
      if (tw != null) wrap.dataset.tw = tw;
      if (align) wrap.dataset.align = align;     // CSS [data-align] positions a narrowed table L/C/R
      if (valign) wrap.dataset.va = valign;      // CSS [data-va] sets all cells' vertical-align
      const table = document.createElement("table"); table.className = "mtable";
      if (tw != null) table.style.width = tw + "%";   // narrower-than-full table (default CSS is width:100%)
      if (widths && widths.length) {
        const cg = document.createElement("colgroup");
        for (let c = 0; c < cols; c++) { const col = document.createElement("col"); if (widths[c] != null) col.style.width = widths[c] + "%"; cg.appendChild(col); }
        // 1.21.0: AUTO layout, not fixed. The percentages are still honoured wherever the text
        // allows, but a column can no longer be squeezed below its longest word (fixed layout
        // ignores content, which broke words mid-letter in a narrow column on a phone); a table
        // that cannot fit then scrolls inside its own box. A drag still switches to fixed while
        // the pointer is down (applyColWidths) so the grip tracks the pointer exactly.
        table.appendChild(cg);
      }
      const thead = document.createElement("thead"), htr = document.createElement("tr");
      for (let c = 0; c < cols; c++) htr.appendChild(mkCell("th", head[c] || "", 0, c));
      thead.appendChild(htr); table.appendChild(thead);
      const tbody = document.createElement("tbody");
      body.forEach((r, ri) => { const tr = document.createElement("tr"); for (let c = 0; c < cols; c++) tr.appendChild(mkCell("td", r[c] || "", ri + 1, c)); tbody.appendChild(tr); });
      table.appendChild(tbody);
      // 1.21.0: the table sits in its own horizontal scroller, which CSS lets grow past the prose
      // column by --mde-tbl-bleed (applyTableBleed). Grips stay on the wrap, so a sideways scroll
      // re-pins them to the header cells.
      const scroller = document.createElement("div"); scroller.className = "mtable-scroll";
      scroller.appendChild(table); wrap.appendChild(scroller);
      if (!readOnly) scroller.addEventListener("scroll", () => repositionGrips(wrap), { passive: true });
      if (!readOnly) {

        wrap.addEventListener("pointerenter", () => layoutGrips(wrap));
        requestAnimationFrame(() => layoutGrips(wrap));
      }
      leaves.push({ el: wrap, s, len: e - s, atomic: true });
      blocks.push({ el: wrap, s, e });
      return wrap;
    }
    /* ----- column resize: grips overlay the column boundaries; a drag is ephemeral DOM,
       committed to the %%cols%% line through the controlled render path on pointerup ----- */
    // 1.21.0: the grip layer covers the table's SCROLLER (which may be wider than the wrap, or
    // scrolled) and clips to it, so a grip never sits outside the visible table and never adds
    // sideways overflow to the page. Positions are relative to that box.
    function gripBase(wrap, layer) {
      const sc = wrap.querySelector(".mtable-scroll") || wrap, wr = wrap.getBoundingClientRect(), br = sc.getBoundingClientRect();
      layer.style.left = (br.left - wr.left) + "px"; layer.style.top = (br.top - wr.top) + "px";
      layer.style.width = br.width + "px"; layer.style.height = br.height + "px";
      return br;
    }
    function layoutGrips(wrap) {
      if (!wrap.isConnected) return;
      const table = wrap.querySelector("table.mtable"); if (!table) return;
      let layer = wrap.querySelector(".mcol-grips");
      if (!layer) { layer = document.createElement("div"); layer.className = "mcol-grips"; layer.setAttribute("contenteditable", "false"); wrap.appendChild(layer); }
      const ths = [...table.querySelectorAll("thead th")];
      const br = gripBase(wrap, layer), tr = table.getBoundingClientRect();
      layer.innerHTML = "";
      for (let c = 0; c < ths.length - 1; c++) {
        const r = ths[c].getBoundingClientRect();
        const grip = document.createElement("div"); grip.className = "mcol-grip";
        grip.style.left = (r.right - br.left) + "px"; grip.style.top = (tr.top - br.top) + "px"; grip.style.height = tr.height + "px";
        attachGrip(grip, wrap, table, c);
        layer.appendChild(grip);
      }
      // right-edge handle: drag to set the whole table's width (< full width)
      const wg = document.createElement("div"); wg.className = "mwidth-grip";
      wg.style.left = (tr.right - br.left) + "px"; wg.style.top = (tr.top - br.top) + "px"; wg.style.height = tr.height + "px";
      attachWidthGrip(wg, wrap, table);
      layer.appendChild(wg);
    }
    function repositionGrips(wrap) {
      const layer = wrap.querySelector(".mcol-grips"), table = wrap.querySelector("table.mtable");
      if (!layer || !table) return;
      const ths = [...table.querySelectorAll("thead th")], br = gripBase(wrap, layer);
      layer.querySelectorAll(".mcol-grip").forEach((grip, c) => { if (ths[c]) grip.style.left = (ths[c].getBoundingClientRect().right - br.left) + "px"; });
      const wg = layer.querySelector(".mwidth-grip");
      if (wg) wg.style.left = (table.getBoundingClientRect().right - br.left) + "px";
    }
    // Each column's narrowest legal width: its longest word plus the cell padding (the auto layout's
    // min-content), measured on a throwaway clone squeezed to 1px. One layout, at pointerdown only.
    function colMinWidths(table) {
      const cl = table.cloneNode(true), cg = cl.querySelector("colgroup");
      if (cg) cg.remove();
      cl.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;table-layout:auto;width:1px;min-width:0;max-width:none";
      table.parentNode.appendChild(cl);
      const w = [...cl.querySelectorAll("thead th")].map(th => th.getBoundingClientRect().width);
      cl.remove();
      return w;
    }
    function attachGrip(grip, wrap, table, c) {
      grip.addEventListener("pointerdown", e => {
        e.preventDefault(); e.stopPropagation();

        let ths = [...table.querySelectorAll("thead th")];
        const minPx = colMinWidths(table);
        const sc = wrap.querySelector(".mtable-scroll");
        if (wrap.dataset.cols == null && ths.length > 1) {
          const px = ths.map(th => th.getBoundingClientRect().width);
          wrap.dataset.cols = px.map(() => (100 / px.length).toFixed(1)).join(",");   // CSS: the committed box
          const W2 = table.getBoundingClientRect().width || 1;   // that box, still in auto layout
          const w = fitColWidths(px, minPx, c, W2), tw = w.reduce((a, b) => a + b, 0) || 1;
          if (sc) sc.style.width = sc.getBoundingClientRect().width + "px";   // hold it while fixed layout runs
          applyColWidths(table, w.map(x => x / tw * 100));
          repositionGrips(wrap);
          ths = [...table.querySelectorAll("thead th")];
        } else if (sc) sc.style.width = sc.getBoundingClientRect().width + "px";
        const tableW = table.getBoundingClientRect().width || 1;
        const cur = ths.map(th => th.getBoundingClientRect().width / tableW * 100);
        const mins = minPx.map(w => w / tableW * 100);
        const startX = e.clientX, lStart = cur[c], rStart = cur[c + 1];
        const lMin = Math.min(mins[c] || 0, lStart), rMin = Math.min(mins[c + 1] || 0, rStart);
        grip.classList.add("dragging");
        // window-level listeners (no pointer-capture dependency) make the drag robust
        const onMove = ev => {
          let d = (ev.clientX - startX) / tableW * 100, nl = lStart + d, nr = rStart - d;
          if (nl < lMin) { nr -= (lMin - nl); nl = lMin; }
          if (nr < rMin) { nl -= (rMin - nr); nr = rMin; }
          cur[c] = nl; cur[c + 1] = nr; applyColWidths(table, cur); repositionGrips(wrap);
        };
        const onUp = () => {
          grip.classList.remove("dragging");
          window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
          commitCols(wrap, normalizeCols(cur, 1, 1));
        };
        window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
      });
    }
    /* ----- table-width resize: drag the right-edge handle; committed to "w:NN" on the
       %%cols%% line on pointerup. Width is a percent of the surface; ≥~100 clears it. ----- */
    function attachWidthGrip(grip, wrap, table) {
      grip.addEventListener("pointerdown", e => {
        e.preventDefault(); e.stopPropagation();
        // a width is a percent of the COLUMN: a table that had grown past it (1.21.0) drops back
        // to the column for the drag, the same box the committed w:NN will be measured against
        if (wrap.dataset.tw == null) { wrap.dataset.tw = ""; repositionGrips(wrap); }
        const wrapW = wrap.getBoundingClientRect().width || 1, left = table.getBoundingClientRect().left;
        grip.classList.add("dragging");
        let pct = 100;
        const onMove = ev => { pct = Math.max(20, Math.min(100, (ev.clientX - left) / wrapW * 100)); table.style.width = pct + "%"; repositionGrips(wrap); };
        const onUp = () => {
          grip.classList.remove("dragging");
          window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
          commitWidth(wrap, pct >= 99.5 ? null : Math.round(pct));
        };
        window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
      });
    }
    function applyColWidths(table, pcts) {
      let cg = table.querySelector("colgroup");
      if (!cg) { cg = document.createElement("colgroup"); for (let i = 0; i < pcts.length; i++) cg.appendChild(document.createElement("col")); table.insertBefore(cg, table.firstChild); }
      const cols = [...cg.children];
      pcts.forEach((p, i) => { if (cols[i]) cols[i].style.width = p + "%"; });
      table.style.tableLayout = "fixed";
    }
    function commitCols(wrap, widths) {
      const s = +wrap.dataset.s, e = +wrap.dataset.e, m = tableMatrix(wrap), meta = tableMeta(wrap);
      snapshot("cols");
      text = text.slice(0, s) + emitTable(m.head, m.body, widths, meta.tw, meta.align, meta.valign, meta.sep) + text.slice(e);
      render(); onInput();
    }
    function commitWidth(wrap, tw) {   // persist the whole-table width drag into the %%cols%% meta
      const s = +wrap.dataset.s, e = +wrap.dataset.e, m = tableMatrix(wrap), meta = tableMeta(wrap);
      snapshot("twidth");
      text = text.slice(0, s) + emitTable(m.head, m.body, meta.widths, tw, meta.align, meta.valign, meta.sep) + text.slice(e);
      render(); onInput();
    }
    function tableMatrix(wrap) {
      return { head: [...wrap.querySelectorAll("thead th")].map(cellToMd), body: [...wrap.querySelectorAll("tbody tr")].map(tr => [...tr.children].map(cellToMd)) };
    }
    function tableMeta(wrap) { return { widths: colsFromCSV(wrap.dataset.cols), tw: (wrap.dataset.tw != null && wrap.dataset.tw !== "") ? +wrap.dataset.tw : null, align: wrap.dataset.align || null, valign: wrap.dataset.va || null, sep: wrap._sep || null }; }
    // offset = text chars + each <br> counted as 1 (the rendered-cell space; markers aren't shown)
    function caretInCell(cell) {
      const sel = document.getSelection(); if (!sel || !sel.rangeCount) return 0;
      return cellOffsetAt(cell, sel.focusNode, sel.focusOffset);
    }
    function cellOffsetAt(cell, node, offset) {
      if (!cell.contains(node)) return cellLen(cell);
      const pt = document.createRange(); pt.setStart(node, offset); pt.collapse(true);
      let total = 0; const w = cellWalker(cell); let n;
      while ((n = w.nextNode())) {
        if (n === node) return total + (node.nodeType === 3 ? offset : 0);
        // a unit counts only if it ends at or before the caret (the caret can sit on an element —
        // the cell itself, after a chip — so "is this the focus node" alone isn't enough)
        const endsBefore = n.nodeType === 3 ? pt.comparePoint(n, n.nodeValue.length) <= 0 : pt.comparePoint(n.parentNode, [...n.parentNode.childNodes].indexOf(n) + 1) <= 0;
        if (!endsBefore) return total;
        total += cellUnitLen(n);
      }
      return total;
    }
    function syncTable(cell) {
      if (sugPreview) return;
      const wrap = cell.closest(".mtable-wrap"); if (!wrap) return;
      const cap = { tblS: +wrap.dataset.s, r: +cell.dataset.r, c: +cell.dataset.c, off: caretInCell(cell) }, rest = cellLen(cell) - cap.off;
      const s = +wrap.dataset.s, e = +wrap.dataset.e, m = tableMatrix(wrap);
      const meta = tableMeta(wrap);   // keep persisted column widths, table width, align + v-align through a cell edit
      snapshot("cell");
      text = text.slice(0, s) + emitTable(m.head, m.body, meta.widths, meta.tw, meta.align, meta.valign, meta.sep) + text.slice(e);
      render();
      const now = lastCellOf(cap.tblS, cap.r, cap.c);   // "**bold**" typed out loses its marks: hold the caret by what follows it
      if (now && cellLen(now) !== cap.off + rest) cap.off = Math.max(0, cellLen(now) - rest);
      restoreCell(cap); onInput();
    }
    /* ===== 2.0.0 — formatting inside a table cell =====
       A cell is its own editing host, so the document's caret offsets mean nothing in it. The toolbar, the
       palette and the colour popover used those offsets anyway: Bold did nothing, a list button or a
       highlight could rewrite the table's own source. Now every inline format goes through cellFormat:
       the cell's markdown becomes the same flat items a line does (one per visible character, chip or line
       break), the selection is counted in those units, and the cell is written back whole. */
    let lastCellRange = null;   // the caret in lastCellEl, for a pick made in the palette or a popover field
    let cellPend = null;        // a format armed at a caret in a cell: { r, c, tblS, at, fm, st }
    // the cell a format command is about, or null when the caret is in ordinary text
    function activeCell() {
      if (readOnly) return null;
      const s = document.getSelection();
      if (s && s.rangeCount && surface.contains(s.anchorNode)) return cellOf(s.anchorNode);
      if (lastCellEl && lastCellEl.isConnected && surface.contains(lastCellEl)) {   // focus is in our own palette or popover
        if (lastCellRange && lastCellEl.contains(lastCellRange.startContainer)) { lastCellEl.focus({ preventScroll: true }); s.removeAllRanges(); s.addRange(lastCellRange); }
        return lastCellEl;
      }
      return null;
    }
    function cellUnits(cell) {   // [from, to] of the live selection, in cell units
      const s = document.getSelection(); if (!s || !s.rangeCount || !cell.contains(s.anchorNode) || !cell.contains(s.focusNode)) { const n = cellLen(cell); return [n, n]; }
      const a = cellOffsetAt(cell, s.anchorNode, s.anchorOffset), b = cellOffsetAt(cell, s.focusNode, s.focusOffset);
      return a <= b ? [a, b] : [b, a];
    }
    // one item list per cell line; null when it would not line up with what is on screen (never guess)
    function cellModel(cell) {
      const segs = cellToMd(cell).split("<br>").map(seg => lineModel(seg, 0, true));
      const n = segs.reduce((k, its) => k + its.reduce((q, it) => q + (it.zero ? 0 : it.atom ? 1 : it.text.length), 0), segs.length - 1);
      return n === cellLen(cell) ? segs : null;
    }
    function cellItems(segs, u0, u1) {   // the visible items inside [u0, u1)
      const out = []; let u = 0;
      segs.forEach((its, k) => { if (k) u++; for (const it of its) { if (it.zero) continue; const n = it.atom ? 1 : it.text.length; if (u < u1 && u + n > u0) out.push(it); u += n; } });
      return out;
    }
    function cellPut(cell, segs, u0, u1, type) { cellPutMd(cell, segs.map(its => serializeModel(its, true).text).join("<br>"), u0, u1, type); }
    function cellPutMd(cell, md, u0, u1, type) {
      const wrap = cell.closest(".mtable-wrap"), s = +wrap.dataset.s, e = +wrap.dataset.e, r = +cell.dataset.r, c = +cell.dataset.c, m = tableMatrix(wrap), meta = tableMeta(wrap);
      if (r === 0) m.head[c] = md; else m.body[r - 1][c] = md;
      const next = emitTable(m.head, m.body, meta.widths, meta.tw, meta.align, meta.valign, meta.sep);
      if (next === text.slice(s, e) && u0 === u1) return;
      snapshot(type || "cellfmt");
      text = text.slice(0, s) + next + text.slice(e);
      render(); restoreCell({ tblS: s, r, c, off: u0, end: u1 }); onInput();
    }
    function cellTyping(cell) {   // the format the caret in this cell types in
      const [u] = cellUnits(cell), wrap = cell.closest(".mtable-wrap");
      if (cellPend && cellPend.at === u && wrap && cellPend.tblS === +wrap.dataset.s && cellPend.r === +cell.dataset.r && cellPend.c === +cell.dataset.c) return copyFmt(cellPend);
      const segs = cellModel(cell), it = segs && cellItems(segs, u - 1, u)[0];
      return it ? copyFmt(it) : { fm: {}, st: {} };
    }
    // op: { kind } toggles an emphasis kind · { st } sets style values (null clears one) · { clear } drops all
    function cellFormat(cell, op) {
      if (sugPreview) return;
      const [u0, u1] = cellUnits(cell);
      const apply = (it, on) => {
        if (op.clear) { it.fm = {}; it.st = {}; }
        else if (op.kind) { if (on) delete it.fm[op.kind]; else it.fm[op.kind] = true; }
        else for (const k in op.st) { if (op.st[k] === null || op.st[k] === "") delete it.st[k]; else it.st[k] = op.st[k]; }
      };
      if (u0 === u1) {
        const f = cellTyping(cell), wrap = cell.closest(".mtable-wrap"); apply(f, op.kind && f.fm[op.kind]);
        cellPend = { tblS: +wrap.dataset.s, r: +cell.dataset.r, c: +cell.dataset.c, at: u0, fm: f.fm, st: f.st };
        if (barRefresh) barRefresh(); return;
      }
      const segs = cellModel(cell); if (!segs) { toast("Can’t format this cell"); return; }
      const its = cellItems(segs, u0, u1).filter(it => !(op.kind === "code" && it.atom)); if (!its.length) return;
      const units = new Set(its.filter(it => it.frame).map(it => it.unit)); if (units.size) for (const it of segs.flat()) if (units.has(it.unit) && its.indexOf(it) < 0) its.push(it);   // marks cannot start or stop inside a link's address: the whole link takes them
      const on = op.kind && its.every(it => it.fm[op.kind] || /^\s$/.test(it.text));
      its.forEach(it => apply(it, on)); cellPut(cell, segs, u0, u1);
      if (barRefresh) barRefresh();
    }
    // a character typed with a format armed in the cell; false = nothing armed here, type natively
    function cellTypeArmed(cell, d) {
      if (!cellPend || !d) return false;
      const [u0, u1] = cellUnits(cell), f = u0 === u1 && cellPend.at === u0 ? cellTyping(cell) : null, segs = f && cellModel(cell);
      const wrap = cell.closest(".mtable-wrap"), here = segs && cellPend.tblS === +wrap.dataset.s && cellPend.r === +cell.dataset.r && cellPend.c === +cell.dataset.c;
      cellPend = null; if (!here) return false;
      let u = 0, k = 0, at = 0;
      for (k = 0; k < segs.length; k++) { let i = 0; const its = segs[k]; for (; i < its.length && u < u0; i++) if (!its[i].zero) u += its[i].atom ? 1 : its[i].text.length; if (u >= u0) { at = i; break; } u++; at = 0; }
      if (k >= segs.length) return false;
      if (k > 0 && k === segs.length - 2 && !segs[k].length && !segs[k + 1].length) segs.pop();   // the last <br> was the browser's filler
      { const l = segs[k][at - 1], r = segs[k][at]; if (l && r && l.unit && l.unit === r.unit && (l.frame || r.frame)) Object.assign(f, copyFmt(l)); }   // inside an address: it types as the address does
      const add = Array.from(d.replace(/\|/g, "/")).map(ch => ({ ch: true, text: ch, s: 0, fm: Object.assign({}, f.fm), st: Object.assign({}, f.st) })), n = add.reduce((q, it) => q + it.text.length, 0);
      segs[k].splice(at, 0, ...add); cellPut(cell, segs, u0 + n, u0 + n, "cell");
      const now = lastCellOf(wrap.dataset.s, cell.dataset.r, cell.dataset.c);   // a space sheds an emphasis mark (it never ends a run): keep it armed
      if (now && !sameFmt(cellTyping(now), f)) cellPend = { tblS: +wrap.dataset.s, r: +cell.dataset.r, c: +cell.dataset.c, at: u0 + n, fm: f.fm, st: f.st };
      if (barRefresh) barRefresh();
      return true;
    }
    /* Typing in a cell goes into the cell's SOURCE, as in the document. Written back from what it shows, a cell lost
       whatever was half typed: "**bold*" is a star and an italic word until the last star comes, and the "_" pair of
       `my_file_name` is already hidden when its closing backtick arrives. Where the caret's one place on screen is
       two in the source (just inside a run's end, or after its mark), cellPend.src remembers which. A mark typed
       inside bold or italic that closes nothing is a literal character, spelled so it cannot pair. */
    function cellTypeSrc(cell, d) {
      if (!d || /\n/.test(d) || sugPreview) return false;
      const wrap = cell.closest(".mtable-wrap"), s = +wrap.dataset.s, r = +cell.dataset.r, c = +cell.dataset.c, [u0, u1] = cellUnits(cell);
      const pend = cellPend && cellPend.at === u0 && cellPend.tblS === s && cellPend.r === r && cellPend.c === c ? cellPend : null;
      if (pend && pend.src == null) return false;   // a format armed by hand: cellTypeArmed
      const segs = u0 === u1 ? cellModel(cell) : null; if (!segs) return false;
      const srcs = cellToMd(cell).split("<br>"), size = its => its.reduce((q, it) => q + (it.zero ? 0 : it.atom ? 1 : it.text.length), 0), marks = x => x.replace(STY_G_RE, "").replace(/[^*_~`]/g, "").length;
      d = d.replace(/\|/g, "/");
      let k = 0, u = u0; while (k < segs.length - 1 && u > size(segs[k])) { u -= size(segs[k]) + 1; k++; }
      const its = segs[k].filter(it => !it.zero), had = size(its); let idx = 0, q = 0;
      while (idx < its.length && q + (its[idx].atom ? 1 : its[idx].text.length) <= u) { q += its[idx].atom ? 1 : its[idx].text.length; idx++; }
      const before = its[idx - 1], at = pend && pend.k === k ? pend.src : before ? before.s + before.text.length : its.length && its[0].ch ? its[0].s : 0;
      let next = srcs[k].slice(0, at) + d + srcs[k].slice(at), car = null;
      const after = lineModel(next, 0, true);
      const inRun = size(after) > had && before && !before.fm.code && !before.frame && (before.fm.b || before.fm.em || before.fm.del);
      if (/^[*_~`]$/.test(d) && !pend && (inRun || (!(before && (before.fm.code || before.frame)) && losesFormat(its, after, at, d.length)))) {
        const copy = its.map(it => Object.assign({}, it, copyFmt(it))), whole = marks(serializeModel(copy.map(it => Object.assign({}, it, copyFmt(it))), true).text) >= marks(srcs[k]);
        copy.splice(idx, 0, Object.assign({ ch: true, text: d, s: 0 }, before ? copyFmt(before) : { fm: {}, st: {} }));
        const ser = whole ? serializeModel(copy, true) : null; if (ser && ser.ok) { next = ser.text; car = u + d.length; }
      }
      const lit = car !== null, src = at + d.length;
      if (!lit) { car = 0; for (const it of after) if (!it.zero && it.s < src) car += it.atom ? 1 : it.text.length; }
      if (k > 0 && k === srcs.length - 2 && !srcs[k] && !srcs[k + 1]) srcs.length--;   // the last <br> was the browser's filler
      srcs[k] = next; const md = cellRenumber(srcs.join("<br>")), rows = md.split("<br>");
      car += rows[k].length - next.length + rows.slice(0, k).reduce((n, row) => n + size(lineModel(row, 0, true)) + 1, 0);
      cellPend = null; cellPutMd(cell, md, car, car, "cell");
      const now = lastCellOf(s, r, c);
      if (now && !lit) { const f = fmtAt(next, 0, src); if (!sameFmt(cellTyping(now), f)) cellPend = { tblS: s, r, c, at: car, k, src: src + rows[k].length - next.length, fm: f.fm, st: f.st }; }
      return true;
    }
    function lastCellOf(tblS, r, c) { return surface.querySelector('.mtable-wrap[data-s="' + tblS + '"] .mcell[data-r="' + r + '"][data-c="' + c + '"]'); }
    // block commands have nothing to act on in a cell (its own bullets and numbers aside)
    function cellBlock(what) { if (!activeCell()) return false; toast(what + " can’t go inside a table cell"); return true; }
    function restoreCell(cap) {
      const wrap = surface.querySelector('.mtable-wrap[data-s="' + cap.tblS + '"]'); if (!wrap) return;
      const cell = wrap.querySelector('.mcell[data-r="' + cap.r + '"][data-c="' + cap.c + '"]'); if (!cell) return;
      cell.focus({ preventScroll: true });
      const r = document.createRange();
      let rem = cap.off, placed = false, last = null;
      const w = cellWalker(cell);
      let n;
      while ((n = w.nextNode())) {
        if (n.nodeType === 3) { const len = n.nodeValue.length; if (rem <= len) { r.setStart(n, rem); placed = true; break; } rem -= len; last = n; }
        else { if (rem === 0) { r.setStartBefore(n); placed = true; break; } rem -= 1; last = n; }   // <br> or a chip
      }
      if (!placed) { if (last && last.nodeType === 3) r.setStart(last, last.nodeValue.length); else if (last && last.nodeName !== "BR") r.setStartAfter(last); else r.setStart(cell, cell.childNodes.length); }
      r.collapse(true);
      if (cap.end > cap.off) {   // a selection to put back (cellPut)
        let left = cap.end; const w2 = cellWalker(cell); let k;
        while ((k = w2.nextNode())) {
          const len = cellUnitLen(k);
          if (k.nodeType === 3 && left <= len) { r.setEnd(k, left); break; }
          left -= len; if (left <= 0) { r.setEndAfter(k); break; }
        }
      }
      const sel = document.getSelection(); suppress = true; sel.removeAllRanges(); sel.addRange(r); suppress = false;
    }
    function allCells(wrap) { return [...wrap.querySelectorAll(".mcell")]; }
    function focusCell(cell) { if (!cell) return; cell.focus({ preventScroll: true }); const r = document.createRange(); r.selectNodeContents(cell); r.collapse(false); const s = document.getSelection(); suppress = true; s.removeAllRanges(); s.addRange(r); suppress = false; }
    function atCellStart(cell) { const s = document.getSelection(); return s && s.isCollapsed && caretInCell(cell) === 0; }
    function atCellEnd(cell) { const s = document.getSelection(); return s && s.isCollapsed && caretInCell(cell) === cellLen(cell); }
    // Is the collapsed caret on the cell's first/last <br>-separated line? Cell "lines" are the
    // <br>-joined runs cellMdToHtml emits; a trailing <br> is the browser's caret filler, not a line.
    function caretOnCellLine(cell, which) {
      const sel = document.getSelection(); if (!sel || !sel.isCollapsed) return false;
      const nodes = []; let n;
      const w = cellWalker(cell);
      while ((n = w.nextNode())) nodes.push(n);
      if (nodes.length && nodes[nodes.length - 1].nodeName === "BR") nodes.pop();
      let pos = 0, first = -1, last = -1;
      for (const k of nodes) { if (k.nodeName === "BR") { if (first < 0) first = pos; last = pos; pos += 1; } else pos += cellUnitLen(k); }
      if (first < 0) return true;
      const off = caretInCell(cell);
      return which === "first" ? off <= first : off > last;
    }
    function tableIsEmpty(wrap) { return allCells(wrap).every(c => (c.textContent || "").trim() === ""); }
    function moveCell(cell, dir, addRowIfEnd) {
      const wrap = cell.closest(".mtable-wrap"), cells = allCells(wrap), idx = cells.indexOf(cell) + dir;
      if (idx >= cells.length) { addRowIfEnd ? addRow(wrap, true) : exitTable(wrap, 1); return; }
      if (idx < 0) { exitTable(wrap, -1); return; }
      focusCell(cells[idx]);
    }
    function enterCell(cell) {
      const wrap = cell.closest(".mtable-wrap"), r = +cell.dataset.r, c = +cell.dataset.c;
      let below = wrap.querySelector('.mcell[data-r="' + (r + 1) + '"][data-c="' + c + '"]');
      if (below) { focusCell(below); return; }
      addRow(wrap, false);
      below = surface.querySelector('.mtable-wrap[data-s="' + wrap.dataset.s + '"] .mcell[data-r="' + (r + 1) + '"][data-c="' + c + '"]');
      focusCell(below);
    }
    function onCellKey(e) {
      if ((menuOpen && cellAt) || dpOpen) return;   // the "@" menu / date picker own the keys (surface keydown)
      const cell = e.currentTarget, mod = e.metaKey || e.ctrlKey;
      if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); moveCell(cell, e.shiftKey ? -1 : 1, !e.shiftKey); return; }
      if (e.key === "Enter") {   // Word/Docs: Enter = line break INSIDE the cell; continue a bullet line
        e.preventDefault(); e.stopPropagation();
        const bullet = cellLineIsBullet(cell), numbered = cellLineIsNumber(cell);
        document.execCommand("insertLineBreak");
        if (bullet) document.execCommand("insertText", false, "• ");
        else if (numbered) document.execCommand("insertText", false, "1. ");   // cellRenumber sets the real ordinal
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); exitTable(cell.closest(".mtable-wrap"), 1); return; }
      // Docs convention: ⌘⇧7 = numbered, ⌘⇧8 = bulleted
      if (mod && e.shiftKey && (e.key === "7" || e.key === "&" || e.code === "Digit7")) { e.preventDefault(); e.stopPropagation(); cellToggleList(cell, "ol"); return; }
      if (mod && e.shiftKey && (e.key === "8" || e.key === "*" || e.code === "Digit8")) { e.preventDefault(); e.stopPropagation(); cellToggleList(cell, "ul"); return; }
      if (mod && !e.altKey && (/^[biue]$/i.test(e.key) || (e.shiftKey && /^x$/i.test(e.key)))) {   // 2.0.0: the document's own formats, all of them
        e.preventDefault(); e.stopPropagation(); const k = e.key.toLowerCase();
        if (k === "u") toggleUnderline(); else toggleInline({ b: "b", i: "em", e: "code", x: "del" }[k]);
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && (e.code === "Backslash" || e.key === "\\")) { e.preventDefault(); e.stopPropagation(); clearFormatting(); return; }   // ⌘\ clear formatting, as on the surface
      if (e.key === "ArrowRight" && atCellEnd(cell)) { e.preventDefault(); e.stopPropagation(); moveCell(cell, 1, false); return; }
      if (e.key === "ArrowLeft" && atCellStart(cell)) { e.preventDefault(); e.stopPropagation(); moveCell(cell, -1, false); return; }
      // Each cell is its own editing host, so native ArrowUp/Down dies at the cell boundary.
      // Docs behavior instead: same column one row up/down; past the header row exit above,
      // past the last row exit below (exitTable conjures a line at a document edge).
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !mod && !e.altKey && !e.isComposing) {
        const up = e.key === "ArrowUp";
        if (caretOnCellLine(cell, up ? "first" : "last")) {
          e.preventDefault(); e.stopPropagation();
          const wrap = cell.closest(".mtable-wrap"), r = +cell.dataset.r + (up ? -1 : 1);
          const tgt = wrap.querySelector('.mcell[data-r="' + r + '"][data-c="' + cell.dataset.c + '"]');
          if (tgt) focusCell(tgt); else exitTable(wrap, up ? -1 : 1);
          return;
        }
      }
      if (e.key === "Backspace" && cellLen(cell) === 0) {
        e.preventDefault(); e.stopPropagation(); if (e.repeat) return;   // a held key empties this cell, not the ones before it
        const wrap = cell.closest(".mtable-wrap");
        tableIsEmpty(wrap) ? deleteTable(wrap) : moveCell(cell, -1, false);
      }
    }
    function replaceTable(wrap, head, body, widths) {
      const s = +wrap.dataset.s, e = +wrap.dataset.e, meta = tableMeta(wrap); snapshot("table");
      if (widths === undefined) widths = colsFromCSV(wrap.dataset.cols);
      text = text.slice(0, s) + emitTable(head, body, widths, meta.tw, meta.align, meta.valign, meta.sep) + text.slice(e); render(); onInput();
    }
    function addRow(wrap, focusFirst) {
      const m = tableMatrix(wrap), s = +wrap.dataset.s; m.body.push(new Array(m.head.length).fill(""));
      replaceTable(wrap, m.head, m.body);
      if (focusFirst) { const w = surface.querySelector('.mtable-wrap[data-s="' + s + '"]'); focusCell(w && w.querySelector("tbody tr:last-child .mcell")); }
    }
    /* ----- structural row/column ops (driven by the right-click menu). r is a cell's data-r
       (0 = header, 1+ = body row); c is a 0-based column. All route through replaceTable so the
       %%cols%% meta (widths / table-width / align / v-align) and undo/collab stay consistent. ----- */
    // replaceTable re-renders and does NOT re-seat a caret, so each structural op re-focuses a
    // sensible cell afterwards (matching syncTable/addRow), keeping the caret usable after the edit.
    function focusTableCell(s, r, c) {
      const w = surface.querySelector('.mtable-wrap[data-s="' + s + '"]'); if (!w) { refocus(); return; }
      const pick = (rr, cc) => w.querySelector('.mcell[data-r="' + rr + '"][data-c="' + cc + '"]');
      const cell = pick(r, c) || pick(Math.max(0, r - 1), c) || pick(0, Math.max(0, c)) || pick(0, 0) || w.querySelector(".mcell");
      if (cell) focusCell(cell); else refocus();
    }
    function insertRow(wrap, r, dir) {
      const m = tableMatrix(wrap), s = +wrap.dataset.s;
      let at = r <= 0 ? 0 : (dir > 0 ? r : r - 1);      // header → first body row; body row r: below→r, above→r-1
      at = Math.max(0, Math.min(m.body.length, at));
      m.body.splice(at, 0, new Array(m.head.length).fill(""));
      replaceTable(wrap, m.head, m.body);
      focusTableCell(s, at + 1, 0);                     // caret into the new row (data-r = at+1)
    }
    function deleteRow(wrap, r) {
      r = +r; if (!(r >= 1)) return;                    // the header row can't be deleted
      const m = tableMatrix(wrap), s = +wrap.dataset.s; if (r - 1 >= m.body.length) return;
      m.body.splice(r - 1, 1);
      replaceTable(wrap, m.head, m.body);
      focusTableCell(s, Math.min(r, m.body.length), 0);  // the row that slid up into r (header if the body is now empty)
    }
    function insertCol(wrap, c, dir) {
      const m = tableMatrix(wrap), s = +wrap.dataset.s, preCols = m.head.length;
      const at = Math.max(0, Math.min(preCols, (+c) + (dir > 0 ? 1 : 0)));
      m.head.splice(at, 0, ""); m.body.forEach(row => row.splice(at, 0, "")); if (wrap._sep) wrap._sep.splice(at, 0, "---");
      let widths = colsFromCSV(wrap.dataset.cols);
      if (widths && widths.length === preCols) { widths.splice(at, 0, 100 / (preCols + 1)); widths = normalizeCols(widths); }
      else widths = null;                               // absent / mismatched widths → let columns redistribute evenly
      replaceTable(wrap, m.head, m.body, widths);
      focusTableCell(s, 0, at);                          // caret into the new column's header
    }
    function deleteCol(wrap, c) {
      c = +c; const m = tableMatrix(wrap), s = +wrap.dataset.s, preCols = m.head.length;
      if (preCols <= 1) { deleteTable(wrap); return; }   // removing the only column → drop the whole table
      m.head.splice(c, 1); m.body.forEach(row => row.splice(c, 1)); if (wrap._sep) wrap._sep.splice(c, 1);
      let widths = colsFromCSV(wrap.dataset.cols);
      if (widths && widths.length === preCols) { widths.splice(c, 1); widths = widths.length ? normalizeCols(widths) : null; }
      else widths = null;                               // absent / mismatched widths → let columns redistribute evenly
      replaceTable(wrap, m.head, m.body, widths);
      focusTableCell(s, 1, Math.min(c, m.head.length - 1));  // a body cell near the removed column
    }
    function setTableMeta(wrap, patch) {   // align / vertical-align changes, re-emitted through the controlled render path
      const s = +wrap.dataset.s, e = +wrap.dataset.e, m = tableMatrix(wrap), meta = Object.assign(tableMeta(wrap), patch);
      snapshot("tmeta");
      text = text.slice(0, s) + emitTable(m.head, m.body, meta.widths, meta.tw, meta.align, meta.valign, meta.sep) + text.slice(e);
      render(); onInput(); focusTableCell(s, 0, 0);
    }
    // Nearest sibling block a caret can actually land on: hidden comment/meta blocks (.cmh)
    // are display:none, and a neighboring table is itself a contenteditable-false island —
    // neither can host a caret, so neither counts as an escape landing (two stacked tables
    // conjure a line BETWEEN them, not past them).
    function caretableSibling(el, fwd) {
      let n = fwd ? el.nextElementSibling : el.previousElementSibling;
      while (n && n.classList.contains("cmh")) n = fwd ? n.nextElementSibling : n.previousElementSibling;
      return n && !n.classList.contains("mtable-wrap") ? n : null;
    }
    function exitTable(wrap, dir) {
      const s = +wrap.dataset.s, e = +wrap.dataset.e;
      // A table at the document's very top/bottom (or fenced in by hidden lines) has no
      // editable line beside it — the wrap is one contenteditable-false island — so exiting
      // in that direction conjures the blank line the caret needs.
      if (dir > 0) {
        if (!caretableSibling(wrap, true)) { snapshot("table"); text = text.slice(0, e) + "\n" + text.slice(e); render(); onInput(); }
        setCaret(Math.min(e + 1, text.length));
      } else {
        if (!caretableSibling(wrap, false)) { snapshot("table"); text = text.slice(0, s) + "\n" + text.slice(s); render(); onInput(); setCaret(s); }
        else setCaret(Math.max(0, s - 1));
      }
      refocus();
    }
    function deleteTable(wrap) {
      let s = +wrap.dataset.s, e = +wrap.dataset.e; snapshot("table");
      if (text[e] === "\n") e++; else if (s > 0 && text[s - 1] === "\n") s--;
      text = text.slice(0, s) + text.slice(e); render(); setCaret(Math.min(s, text.length)); refocus(); onInput();
    }

    function applyReveal() {
      // Read-only surfaces never reveal: no active line, no comment/link peek — the load-time
      // selA=selB=0 (which otherwise marks block 0 active forever, since a viewer's caret
      // never moves) and any stray text selection must not expose raw %%…%% syntax. Attribute
      // check rather than isContentEditable (false while detached) so a host that flips
      // contenteditable itself — the pre-readOnly-option pattern — is covered too.
      if (readOnly || surface.getAttribute("contenteditable") === "false") {
        for (const b of blocks) b.el.classList.remove("active");
        for (const t of toks) t.el.classList.toggle("on", isEmphTok(t.el) ? !acceptMd : false);
        if (barRefresh) barRefresh();
        return;
      }
      const act = blocks.map(b => selA <= b.e && selB >= b.s);
      for (let i = 0; i < blocks.length; i++) {
        const el = blocks[i].el;
        let on = act[i];
        // a collapsed %%…%% meta line peeks open when an adjacent line is active, so it stays
        // reachable by click/arrow even though it is otherwise zero-height
        if (!on && el.classList && el.classList.contains("meta")) on = !!(act[i - 1] || act[i + 1]);
        el.classList.toggle("active", on);
      }
      for (const t of toks) {
        let on;
        if (isEmphTok(t.el)) {
          // demoted for good: emphasis marks NEVER show when acceptMd is on (no flash, no
          // caret-reveal) — Word/Docs feel. When off, raw marks stay shown (classic md).
          on = !acceptMd;
        } else {
          on = selA <= t.e && selB >= t.s;   // links / comments keep caret-reveal
        }
        t.el.classList.toggle("on", on);
      }
      if (barRefresh) barRefresh();   // keep toolbar button states in sync with the caret
    }
    /* ----- markdown demotion: per-user accept-markdown ----- */
    function isEmphTok(el) {
      const c = el.classList;
      return c.contains("b") || c.contains("em") || c.contains("del") || c.contains("code");
    }
    function loadAcceptMd() { try { const v = localStorage.getItem("mde-accept-md"); return v == null ? true : v === "1"; } catch (_) { return true; } }
    function getAcceptMarkdown() { return acceptMd; }
    function setAcceptMarkdown(v) {
      acceptMd = !!v;
      try { localStorage.setItem("mde-accept-md", acceptMd ? "1" : "0"); } catch (_) {}
      // re-resolve the caret when focused, so toggling to "hidden" can't strand it inside a now-invisible mark
      if (document.activeElement === surface) setCaret(selA, selB); else applyReveal();
    }

    /* =====================================================================
       Word-feel emphasis engine. The markdown marks are an implementation
       detail the user never sees (acceptMd): toggles below add/remove the
       hidden markers; deletions treat a marker pair as one unit so a ranged
       delete can never strand an orphan `**` that would render as raw text.
       ===================================================================== */
    const EMPH_MARKS = { b: ["**", "__"], em: ["*", "_"], del: ["~~", "~~"], code: ["`", "`"] };
    // live emphasis tokens (from the rendered toks) with marker + inner ranges
    function emphTokens() {
      const out = [];
      for (const t of toks) {
        const c = t.el.classList;
        const kind = c.contains("b") ? "b" : c.contains("em") ? "em" : c.contains("del") ? "del" : c.contains("code") ? "code" : null;
        if (!kind) continue;
        const mlen = (kind === "b" || kind === "del") ? 2 : 1;
        out.push({ kind, mlen, s: t.s, e: t.e, is: t.s + mlen, ie: t.e - mlen });
      }
      return out;
    }

    function codeEdgeTok(pred) { for (const t of emphTokens()) if (t.kind === "code" && t.is !== t.ie && pred(t)) return t; return null; }
    function codeEdgeStep(dir) {
      const c = readSel(); if (!c || c[0] !== c[1]) return false;
      const p = c[0];
      const t = codeEdgeTok(t => dir > 0 ? (p === t.ie || p === t.s) : (p === t.e || p === t.is));
      if (!t) return false;
      setCaret(dir > 0 ? (p === t.ie ? t.e : t.is) : (p === t.e ? t.ie : t.s));
      return true;
    }
    // the repair waits for the browser's own caret move (it runs after keydown returns). A key typed
    // before that timer fires must still see the repaired caret, so beforeinput flushes it first.
    let codeEdgePend = null;
    function codeEdgeFlush() { const q = codeEdgePend; codeEdgePend = null; if (q && document.activeElement === surface) codeEdgeAfter(q.dir, q.before); }
    function codeEdgeAfter(dir, before) {
      const c = readSel(); if (!c || c[0] !== c[1]) return;
      const p = c[0];
      const t = codeEdgeTok(t => dir < 0 ? ((p === t.ie && before > t.e) || (p === t.s && before > t.is && before <= t.ie))
                                         : ((p === t.is && before < t.s) || (p === t.e && before < t.ie && before >= t.is)));
      if (!t) return;
      // the first stop in the direction of travel
      setCaret(dir < 0 ? (p === t.ie ? t.e : t.is) : (p === t.is ? t.s : t.ie));
    }
    // Never let an edit boundary sit INSIDE a (hidden) 2-char marker: snap outward.
    function snapMarks(a, b) {
      for (const t of emphTokens()) {
        if (a > t.s && a < t.is) a = t.s;
        if (b > t.s && b < t.is) b = t.is;
        if (a > t.ie && a < t.e) a = t.ie;
        if (b > t.ie && b < t.e) b = t.e;
      }
      return [a, b];
    }

    const EMPH_ORDER = ["del", "b", "em", "code"];            // nesting order, outermost → innermost
    const ORPHAN_STYLE_RE = /^(?:@\{s:[^}]*\}|@\{\/s\})/;     // an unpaired style marker in TEXT = legacy corruption
    // items: { ch:true,   text, s, fm:{del,b,em,code}, st:{prop:val} }  one visible character
    //        { atom:true, text, s, fm, st }                             chip / image / link — visible, formattable
    //        { zero:true, text, s }                                     anchor / hidden comment — invisible, inherits
    // cell: a table cell's line, where a link, an image or a hidden comment is plain text (cellInlineToHtml)
    function lineModel(content, base, cell) {
      const items = [];
      const push = (text, s, fm, st) => items.push({ ch: true, text, s, fm: Object.assign({}, fm), st: Object.assign({}, st) });
      const literal = (str, off, fm, st) => { for (let i = 0; i < str.length; ) { const cp = String.fromCodePoint(str.codePointAt(i)); push(cp, off + i, fm, st); i += cp.length; } };
      const walk = (str, off, fm, st) => {
        for (const t of parseInline(str, off)) {
          if (t.kind === "text") {
            for (let i = 0; i < t.text.length; ) {
              const m = ORPHAN_STYLE_RE.exec(t.text.slice(i));
              if (m) { i += m[0].length; continue; }              // drop the orphan, keep everything else
              const cp = String.fromCodePoint(t.text.codePointAt(i));   // 2.0.0: a whole code point, so no format mark can land inside an emoji
              push(cp, t.s + i, fm, st); i += cp.length;
            }
          }
          else if (t.kind === "strong") walk(t.inner, t.s + 2, Object.assign({}, fm, { b: true }), st);
          else if (t.kind === "em")     walk(t.inner, t.s + 1, Object.assign({}, fm, { em: true }), st);
          else if (t.kind === "del")    walk(t.inner, t.s + 2, Object.assign({}, fm, { del: true }), st);
          else if (t.kind === "code")   literal(t.inner, t.s + 1, Object.assign({}, fm, { code: true }), st);
          else if (t.kind === "style") {
            // an EMPTY span (Cmd-U armed at a caret) has no characters to carry its spec: keep it
            // verbatim as a zero-width atom so a later op on the line doesn't silently drop the arm
            if (t.inner === "") { if (!cell) items.push({ zero: true, text: str.slice(t.s - off, t.e - off), s: t.s }); }
            else walk(t.inner, t.openEnd, fm, Object.assign({}, st, parseStyleSpec(t.spec)));   // inner span overrides outer
          }
          else if (cell && t.kind !== "chip") {   // unit: the characters of one such token; frame: those that cannot take a format alone (an address, a bracket)
            const n = items.length, unit = {};
            if (t.kind === "link") { literal("[", t.s, fm, st); const k = items.length; walk(t.ltext, t.s + 1, fm, st); for (let i = k; i < items.length; i++) items[i].label = true; literal("](" + t.url + ")", t.s + 1 + t.ltext.length, fm, st); }
            else if (t.kind !== "cmark" || t.sug) literal(str.slice(t.s - off, t.e - off), t.s, fm, st);
            for (let i = n; i < items.length; i++) { items[i].unit = unit; items[i].frame = !items[i].label; }
          }
          else if (t.kind === "cmark" || t.kind === "comment") items.push({ zero: true, sug: t.kind === "cmark" && !!t.sug, close: t.kind === "cmark" && !!t.close, text: str.slice(t.s - off, t.e - off), s: t.s });
          else items.push({ atom: true, text: str.slice(t.s - off, t.e - off), s: t.s, fm: Object.assign({}, fm), st: Object.assign({}, st) });
        }
      };
      walk(content, base, {}, {});
      return items;
    }
    function canonSpec(st) { const o = {}; Object.keys(st || {}).filter(k => st[k] != null && st[k] !== "").sort().forEach(k => { o[k] = st[k]; }); return styleSpecToStr(o); }
    // Re-emit a line from its items. Returns { text, pos } — pos[i] is item i's offset in text.
    // Several spellings of the same line can exist (`*` or `_`, which marks may sit beside a literal one);
    // the careful spelling is tried first, then one that trusts the parser further. The first that reads
    // back as exactly these characters in exactly these formats is the answer. (2.0.0: the careful one used
    // to be final, and "snake_case 2*3 **important**" lost its bold to any edit on the line.)
    function serializeModel(items, cell) {
      const copy = () => items.map(it => it.fm ? Object.assign({}, it.fm) : null), src = copy(), put = f => items.forEach((it, i) => { if (f[i]) it.fm = Object.assign({}, f[i]); });
      let first = null;
      // `*` for italics and `**` for bold wherever they read right; then each with its other mark
      const spell = (fms, want) => { for (const alt of ["", "b", "em", "b em"]) for (const loose of [false, true]) {
        put(fms); const r = serializeOnce(items, loose, alt);
        if (modelKey(lineModel(r.text, 0, cell)) === want) return Object.assign(r, { ok: true });
        if (!first) first = { r, fm: copy() };
      } return null; };
      const r = spell(src, modelKey(items)); if (r) return r;
      // No spelling holds it: a literal "_" or "*" sits where the marks would go ("____" in italics right after
      // bold). Those characters give up their italics, then their bold, and everything else keeps its own (2.0.0).
      for (const drop of [["em"], ["em", "b"]]) {
        const has = (it, i) => src[i] && it.ch && /^[_*]$/.test(it.text) && drop.some(k => src[i][k]); if (!items.some(has)) continue;
        const fms = items.map((it, i) => { const f = src[i] && Object.assign({}, src[i]); if (has(it, i)) for (const k of drop) delete f[k]; return f; });
        put(fms); const near = spell(fms, modelKey(items)); if (near) return near;
      }
      put(first.fm);
      return first.r;
    }
    // what a reader sees: each visible character or atom with its formats (a space's own emphasis is not visible)
    function modelKey(items) {
      let k = "";
      for (const it of items) { if (it.zero) continue; const sp = it.ch && /^\s$/.test(it.text);
        k += it.text + "\u0001" + (sp ? (it.fm.code ? "code" : "") : EMPH_ORDER.filter(x => it.fm[x]).join("")) + (sp && !it.st.bg && !it.st.u ? "" : canonSpec(it.st)) + "\u0002"; }
      return k;
    }
    function serializeOnce(items, loose, alt) {
      const n = items.length;
      // zero-width atoms (anchors, hidden comments, an empty armed span) carry no formats of their
      // own: they take the formats of the run they sit in — an opening anchor / comment the NEXT
      // visible item's, a closing anchor the PREVIOUS item's (the other side at a line edge) —
      // MINUS code, so they sit just outside the backticks (code content is literal) but inside
      // every other layer. Read through eff() at serialize time, so the whitespace trim below and
      // the layer stacks stay consistent for them.
      const prev = new Array(n), next = new Array(n);
      for (let i = 0, p = null; i < n; i++) { prev[i] = p; if (!items[i].zero) p = items[i]; }
      for (let i = n - 1, q = null; i >= 0; i--) { next[i] = q; if (!items[i].zero) q = items[i]; }
      // anchors side by side are one spot: once an opening one has gone over to the next character, those after it have too
      const late = new Array(n); for (let i = 0, on = false; i < n; i++) { const it = items[i]; if (!it.zero || it.sug) { on = false; continue; } late[i] = on; if (!it.close) on = true; }
      const eff = i => {
        const it = items[i]; if (!it.zero) return it;
        // a suggestion's marker stands outside every format: accepting or rejecting cuts at the markers, and a
        // mark opened on one side of the cut and closed on the other would be left behind (2.0.0)
        if (it.sug) return { fm: {}, st: {} };
        const src = it.close && !late[i] ? (prev[i] || next[i]) : (next[i] || prev[i]);
        if (!src) return { fm: {}, st: {} };
        const fm = Object.assign({}, src.fm); delete fm.code; return { fm, st: src.st };
      };
      // layers, outermost → innermost: ~~ ** * (EMPH_ORDER minus code) · @{s:…} · `  — emphasis
      // outside the style span keeps a struck/bold phrase ONE run across a coloured word (and keeps
      // its marks valid markdown for the export); code innermost keeps its content literal
      const layersOf = i => {
        const e = eff(i), L = [];
        for (const k of ["del", "b", "em"]) if (e.fm && e.fm[k]) L.push({ kind: k });
        const sp = canonSpec(e.st); if (sp) L.push({ kind: "style", spec: sp });
        if (e.fm && e.fm.code) L.push({ kind: "code" });
        return L;
      };
      const key = (L, depth) => L.slice(0, depth + 1).map(x => x.kind + (x.spec || "")).join("|");
      const same = (a, b) => a.kind === b.kind && (a.kind !== "style" || a.spec === b.spec);
      // an emphasis run never starts or ends on whitespace (CommonMark/GFM refuse `~~ here~~`, and
      // the portable export carries these marks as written). A run's edges are wherever the emitted
      // layer stack changes at or above that layer — a layer also restarts when an OUTER layer
      // changes under it — so the test runs on the layer lists and repeats to a fixed point.
      for (let changed = true, guard = 0; changed && guard < 8; guard++) {
        changed = false;
        for (const k of ["del", "b", "em"]) {
          for (let i = 0; i < n; i++) {
            const it = items[i]; if (!it.ch || !it.fm[k] || !/\s/.test(it.text)) continue;
            const Li = layersOf(i), d = Li.findIndex(x => x.kind === k), me = key(Li, d);
            let l = i - 1, r = i + 1; while (l >= 0 && items[l].zero && !items[l].sug) l--; while (r < n && items[r].zero && !items[r].sug) r++;   // a comment's anchor at the edge is not text
            const edgeL = l < 0 || key(layersOf(l), d) !== me, edgeR = r >= n || key(layersOf(r), d) !== me;
            if (edgeL || edgeR) { delete it.fm[k]; changed = true; }
          }
        }
      }
      let out = "", open = [];   // open layers: [{ kind, spec?, close }]
      const pos = new Array(n);
      const lit = { "*": false, "_": false };   // a literal * or _ already emitted on this line (text, not marks)
      let boldEnd = -1;   // where a "**" has just closed
      const closeTo = depth => { while (open.length > depth) { const o = open.pop(); out += o.close; if (o.close === "**") boldEnd = out.length; } };
      // marker variant for b / em — `*` unless a `*` would touch another `*` or the parser could not
      // find the close: the char just emitted (outer opens included), the run's first and last
      // chars, the run's own text (em: any `*` — findSingle takes the first single one; b: a `**`),
      // and what follows the run's close — the closes of outer layers ending there, else the next
      // item's first char. Inner layers adapt to us (they pick later and see our marks), so they
      // need no check here. Both variants are tested; `*` wins when both are fine.
      const pick = (kind, depth, i) => {
        let v = EMPH_MARKS[kind]; if (v[1] === v[0]) return { mk: v[0], j: i }; if (alt && alt.split(" ").indexOf(kind) >= 0) v = [v[1], v[0]];   // ~~ has no variant (nor does `)
        const Li = layersOf(i), mine = key(Li, depth);
        let j = i, run = ""; while (j < n && key(layersOf(j), depth) === mine) { run += items[j].text; j++; }
        let after = "", outer = depth > 0;   // outer: the layer around us closes where we do
        if (j < n) {
          const Lj = layersOf(j); let c = 0; while (c < Li.length && c < Lj.length && same(Li[c], Lj[c])) c++;
          outer = depth - 1 >= c;
          if (depth - 1 >= c) after = open[depth - 1].close[0];                    // an outer layer closes right after us
          else if (Lj.length === c) { let q = j; while (q < n && items[q].zero) q++; after = q < n && layersOf(q).length <= c ? items[q].text[0] || "" : ""; }   // else the next visible char (new opens adapt to us)
        } else if (depth > 0) after = open[depth - 1].close[0];                    // at the line's end the outer layers close right after us too (2.0.0)
        // …and a literal * / _ emitted EARLIER on the line poisons that char outright: the parser is
        // greedy left-to-right, so an unpaired literal would pair with our opening mark instead
        // (the last character that will still be there once a suggestion or comment marker is cut)
        const prevCh = out.replace(/(?:@\{\/?(?:ins|del|c):[a-z0-9]+\})+$/, "").slice(-1);
        const bad = mk => { const ch = mk[0]; return (!loose && lit[ch]) || out.slice(-1) === ch || prevCh === ch || run[0] === ch || run.slice(-1) === ch || after === ch || (ch === "_" && blankGap(mk, run)) || (kind === "em" ? run.replace(/_{3,}/g, "").indexOf(ch) >= 0 : findDouble(run, mk, 0) >= 0); };
        // neither variant readable (a literal * before the run AND a _ inside it, or the run IS a
        // lone *): report the run's end so the caller drops the layer for it — plain text beats
        // marks the parser would mis-pair into changed words
        if (!bad(v[0])) return { mk: v[0], j };
        if (!bad(v[1])) return { mk: v[1], j };
        // …except an italic run at an edge of the bold one around it: "***a _ b***" reads right with stars alone (2.0.0)
        const B = kind === "em" && depth > 0 && open[depth - 1].close === "**" ? open[depth - 1] : null;
        const three = B && run.indexOf("*") < 0 && (loose || !lit["*"]) && (B.at === out.length || (out.slice(-1) !== "*" && prevCh !== "*")) && (outer || after !== "*");
        // …or right after a bold one: "**a***b*" is bold, then italic
        const next = kind === "em" && boldEnd === out.length && run.indexOf("*") < 0 && after !== "*" && (loose || !lit["*"]);
        // …or bold again across a suggestion's marker: "**_**⟨/del⟩**____ b**" still reads right once the marker is cut
        const bare = out.replace(/(?:@\{\/?(?:ins|del|c):[a-z0-9]+\})+$/, "");
        if (kind === "b" && bare !== out && bare.length === boldEnd && run[0] !== "*" && run.slice(-1) !== "*" && after !== "*" && findDouble(run, "**", 0) < 0 && (loose || !lit["*"])) return { mk: "**", j };
        return { mk: three || next ? "*" : null, j };
      };
      for (let i = 0; i < n; i++) {
        const it = items[i], want = layersOf(i);
        let common = 0; while (common < open.length && common < want.length && same(open[common], want[common])) common++;
        closeTo(common);
        for (let k = common; k < want.length; k++) {
          const w = want[k];
          if (w.kind === "style") { out += "@{s:" + w.spec + "}"; open.push({ kind: "style", spec: w.spec, close: "@{/s}" }); }
          else if (w.kind === "code") { out += "`"; open.push({ kind: "code", close: "`" }); }
          else {
            const p = pick(w.kind, open.length, i);   // outer marks are already written, so the picker sees the real neighbours
            if (p.mk === null) { for (let x = i; x < p.j; x++) if (items[x].fm) delete items[x].fm[w.kind]; continue; }   // drop the layer for this run
            out += p.mk; open.push({ kind: w.kind, close: p.mk, at: out.length });
          }
        }
        pos[i] = out.length; out += it.text;
        if (it.text.indexOf("*") >= 0) lit["*"] = true;
        if (it.text.indexOf("_") >= 0) lit["_"] = true;
      }
      closeTo(0);
      return { text: out, pos };
    }
    // Apply `mutate(item, pre)` to every visible item inside the segments (one per line, as
    // lineSegments returns them), re-serialize each touched line, splice it back. `preTest(items)`,
    // if given, is evaluated on ALL affected items first and handed to mutate (toggle semantics:
    // fully formatted → remove, else add). Lines are rewritten bottom-up so earlier offsets hold.
    // Returns the new selection { lo, hi } covering the affected items, or null if nothing visible.
    // The lines a set of segments touches, each with its model and the visible items the segments
    // cover. Shared by reformat (the edit) and affectedItems (the toolbar's prediction of it).
    function collectLines(segs, lines) {
      const perLine = [];
      for (const [sa, sb] of segs) {
        const ls = lineStart(sa);
        let L = perLine.find(x => x.ls === ls);
        if (!L) {
          let k = 0, o = 0; while (o < ls) { o += lines[k].length + 1; k++; }
          const bl = classify(lines[k], ls, ls + lines[k].length), mlen = bl.mlen || 0;
          L = { k, ls, mlen, le: ls + lines[k].length, items: lineModel(lines[k].slice(mlen), ls + mlen), affected: [] };
          perLine.push(L);
        }
        for (const it of L.items) if (!it.zero && it.s < sb && it.s + it.text.length > sa && L.affected.indexOf(it) < 0) L.affected.push(it);
      }
      return perLine;
    }
    // The visible items a selection would act on — exactly the set toggleInline / applyStyle mutate.
    // caretFormats and toggleUnderline read their state from this, so the toolbar always predicts
    // what the click does (a marker-only gap between two bold words no longer reads as "not bold").
    function affectedItems(a, b) {
      const segs = lineSegments(a, b); if (!segs.length) return [];
      return collectLines(segs, text.split("\n")).flatMap(L => L.affected);
    }
    // plan, then commit: the undo snapshot (label) is taken only when the serialized lines actually
    // differ from what is there — a no-op (only markers in range, or a mutate the trim undoes) must
    // not push an undo entry or wipe the redo stack. clearFormatting passes no label (it snapshots
    // itself, for its heading step). Lines are rewritten bottom-up so earlier offsets hold.
    // `car` (optional): a caret to carry through, returned as r.car, on the same character.
    function reformat(segs, mutate, preTest, label, car) {
      // a line whose part of the range holds only hidden markers has nothing to format (it threw before 2.0.0)
      const lines = text.split("\n"), perLine = collectLines(segs, lines).filter(L => L.affected.length);
      const all = perLine.flatMap(L => L.affected);
      if (!all.length) return null;
      const pre = preTest ? preTest(all) : undefined;
      for (const it of all) mutate(it, pre);
      for (const L of perLine) L.ser = serializeModel(L.items);
      if (perLine.every(L => L.ser.text === lines[L.k].slice(L.mlen))) return null;
      if (label) snapshot(label);
      perLine.sort((x, y) => y.ls - x.ls);
      let lo = null, hi = null, car2 = null;
      if (car != null && perLine.length === 1) {
        const L = perLine[0]; let i = -1; L.items.forEach((it, k) => { if (!it.zero && it.s < car) i = k; });
        car2 = L.ls + L.mlen + (i < 0 ? 0 : L.ser.pos[i] + L.items[i].text.length);
      }
      for (const L of perLine) {
        const ser = L.ser, before = text.length;
        text = text.slice(0, L.ls + L.mlen) + ser.text + text.slice(L.le);
        const delta = text.length - before;
        const idxs = L.affected.map(it => L.items.indexOf(it)), first = Math.min(...idxs), last = Math.max(...idxs);
        const lo_ = L.ls + L.mlen + ser.pos[first], hi_ = L.ls + L.mlen + ser.pos[last] + L.items[last].text.length;
        hi = hi === null ? hi_ : hi + delta;   // the bottom line's end shifts as the lines above it change length
        lo = lo_;                              // the last line processed is the topmost
      }
      return { lo, hi, car: car2 };
    }
    // Ranged deletes treat marker pairs as units: snap half-cut markers whole, and when a
    // delete removes exactly ONE marker of a pair, delete the surviving partner too — so the
    // source can never hold an orphan mark that would suddenly render as raw syntax.
    function balanceEmphasis(a, b) {
      const s = snapMarks(a, b); a = s[0]; b = s[1];
      const extra = [];
      for (const t of emphTokens()) {
        const openIn = t.s >= a && t.is <= b;
        const closeIn = t.ie >= a && t.e <= b;
        if (openIn && !closeIn) extra.push([t.ie, t.e]);
        else if (closeIn && !openIn) extra.push([t.s, t.is]);
      }
      return { a, b, extra };
    }
    // Backspace/forward-delete hop over hidden marker runs so they act on the char the
    // user SEES next to the caret (Word: formatting boundaries are invisible to delete).
    function skipMarksLeft(p) {
      if (!acceptMd) return p;
      let moved = true;
      while (moved) {
        moved = false;
        for (const t of emphTokens()) {
          if (t.e === p && t.ie < t.e) { p = t.ie; moved = true; break; }
          if (t.is === p && t.s < t.is) { p = t.s; moved = true; break; }
        }
      }
      return p;
    }
    function skipMarksRight(p) {
      if (!acceptMd) return p;
      let moved = true;
      while (moved) {
        moved = false;
        for (const t of emphTokens()) {
          if (t.s === p && t.s < t.is) { p = t.is; moved = true; break; }
          if (t.ie === p && t.ie < t.e) { p = t.e; moved = true; break; }
        }
      }
      return p;
    }
    // After a delete, an emphasis pair whose inner emptied out (`****`, ` `` `) is garbage the
    // user can't see or reach — and a lone `****` line would even re-classify as a horizontal
    // rule. Scan at TEXT level (parseInline per line, independent of how the block classified)
    // and remove every empty pair. Returns the rebased caret.
    function sweepEmptyEmph(car) {
      if (!acceptMd) return car;
      let removed = false, changed = true;
      while (changed) {
        changed = false;
        let off = 0;
        for (const ln of text.split("\n")) {
          for (const t of parseInline(ln, off)) {
            if ((t.kind === "strong" || t.kind === "em" || t.kind === "del" || t.kind === "code") && t.inner === "") {
              text = text.slice(0, t.s) + text.slice(t.e);
              if (car > t.e) car -= t.e - t.s; else if (car > t.s) car = t.s;
              changed = removed = true; break;
            }
          }
          if (changed) break;
          off += ln.length + 1;
        }
      }
      if (removed) render();
      return car;
    }
    // GC orphaned comment/reaction syntax after a text delete (never at render, never on remote
    // apply). An id is KEPT iff it has BOTH a live anchor pair AND live metadata (an open/resolved
    // comment, or a reaction with ≥1 user). Anything else is swept in ONE pass: metadata lines with
    // no anchor (commented text fully deleted) or an empty reaction line; and every anchor marker —
    // paired OR stray-unpaired — whose id lost its metadata. Part of the caller's undo (no snapshot).
    // `only`: a set of ids to look at (an edit that is not a delete sweeps just the comments it touched)
    function sweepOrphanCmt(car, only) {
      const m = scanCmtModel(text);
      const liveMeta = new Set();
      for (const c of m.comments) liveMeta.add(c.id);
      for (const r of m.reactions) if (r.users.length) liveMeta.add(r.id);
      const keep = new Set();
      for (const id of m.anchors.keys()) if (liveMeta.has(id)) keep.add(id);
      const splices = []; let run = null;   // dropped lines side by side go as one cut
      let off = 0;
      for (const ln of text.split("\n")) {
        const le = off + ln.length; let mm, drop = false;
        if ((mm = MDC_LINE_RE.exec(ln))) { const id = mdcReplyParent(ln) || unescMeta(splitMeta(mm[1], "|")[0] || ""); if (!keep.has(id) && (!only || only.has(id))) drop = true; }   // 2.0.0: a reply has no anchor of its own, it stays with its thread (any Backspace used to drop every reply)
        else if ((mm = MDR_LINE_RE.exec(ln))) { const p = splitMeta(mm[1], "|"); const id = unescMeta(p[0] || ""); const empty = !splitMeta(p.slice(2).join("|"), ";").some(x => x); if ((!keep.has(id) || empty) && (!only || only.has(id))) drop = true; }
        if (drop) { if (run) run[1] = le; else run = [off, le]; }
        else if (run) { splices.push(wholeLineDel(run[0], run[1])); run = null; }
        off = le + 1;
      }
      if (run) splices.push(wholeLineDel(run[0], run[1]));
      let mk; CMARK_G_RE.lastIndex = 0;
      while ((mk = CMARK_G_RE.exec(text))) if (!keep.has(mk[2]) && (!only || only.has(mk[2]))) splices.push({ at: mk.index, del: mk[0].length });
      if (!splices.length) return car;
      splices.sort((x, y) => y.at - x.at);
      for (const s of splices) { text = text.slice(0, s.at) + text.slice(s.at + s.del); if (car > s.at + s.del) car -= s.del; else if (car > s.at) car = s.at; }
      render();
      return car;
    }
    // is there anything to read in [a,b): not a marker, a mark, a block prefix or a hidden line
    function seenIn(a, b) {
      const bare = s => s.replace(CMARK_G_RE, "").replace(STY_G_RE, "").trim();
      if (!bare(text.slice(a, b))) return false;
      const lines = text.split("\n"), hid = hiddenSourceLines(lines); let off = 0;
      for (let k = 0; k < lines.length && off < b; k++) {
        const ln = lines[k], le = off + ln.length;
        if (le > a && !hid[k]) { const m = classify(ln, off, le).mlen || 0; if (lineModel(ln.slice(m), off + m).some(it => {
          if (it.zero || it.s >= b || it.s + it.text.length <= a) return false;
          if (it.s >= a) return /\S/.test(it.text);
          const lab = it.atom && /^\[[^\]]*\]/.exec(it.text); return !!(lab && bare(text.slice(Math.max(a, it.s + 1), Math.min(b, it.s + lab[0].length - 1))));   // part of a link's words
        })) return true; }
        off = le + 1;
      }
      return false;
    }
    /* 2.0.0 — after an edit that touched these comments: a pair with nothing visible left in it goes, and so does
       a marker whose partner went ("@{c:x}@{c:x}o@{/c:x}"). A thread with no pair left is then swept. */
    function tidyCmtAnchors(car, ids, spaces) {   // spaces: typed over with a space, the words are still to come
      for (let guard = 0; guard < 64; guard++) {
        const open = new Map(), cut = []; let m; CMARK_G_RE.lastIndex = 0;
        while ((m = CMARK_G_RE.exec(text))) {
          const id = m[2], s = m.index, e = s + m[0].length; if (!ids.has(id)) continue;
          const o = open.get(id);
          if (m[1] !== "/") { if (o) cut.push([s, e]); else open.set(id, [s, e]); continue; }   // opened twice: the first one holds
          if (!o) { cut.push([s, e]); continue; }
          open.delete(id);
          const empty = !seenIn(o[1], s) && !(spaces && /\s/.test(text.slice(o[1], s)));
          CMARK_G_RE.lastIndex = e;   // seenIn moved it
          if (empty) cut.push(o, [s, e]);
        }
        for (const o of open.values()) cut.push(o);
        if (!cut.length) return car;
        cut.sort((x, y) => y[0] - x[0]);
        for (const c of cut) { text = text.slice(0, c[0]) + text.slice(c[1]); if (car >= c[1]) car -= c[1] - c[0]; else if (car > c[0]) car = c[0]; }
        render();
      }
      return car;
    }
    // Per-line editable segments of [a,b): emphasis is a per-line construct, so toggles
    // apply line by line — each segment excludes the block prefix and trims whitespace.
    // Hidden/meta/hr lines yield NO segment: wrapping an invisible %%ind:/%%doc:/comment
    // line (or a --- rule) in emphasis or a style span demotes it to a visible paragraph
    // and leaks raw syntax (the %%ind:/font corruption bug, fixed 2026-07-16). Formatting
    // must only ever touch lines the user can see.
    function lineSegments(a, b) {
      const segs = [];
      const lines = text.split("\n");
      const hidden = hiddenSourceLines(lines);   // the exact set render() never paints
      let ls = lineStart(a);
      let k = 0; { let o = 0; while (o < ls) { o += lines[k].length + 1; k++; } }   // line index of ls
      while (ls <= b) {
        const le = ls + lines[k].length;
        const bl = classify(lines[k], ls, le);
        if (!hidden[k] && bl.type !== "meta" && bl.type !== "hr") {
          const cs = ls + (bl.mlen || 0);
          let sa = Math.max(a, cs), sb = Math.min(b, le);
          while (sa < sb && /\s/.test(text[sa])) sa++;
          while (sb > sa && /\s/.test(text[sb - 1])) sb--;
          if (sa < sb) segs.push([sa, sb]);
        }
        if (le >= b || le >= text.length) break;
        ls = le + 1; k++;
      }
      return segs;
    }

    function shiftPoint(pos, at, delta, insAt) {
      // rebase a caret point across one splice; insAt: an insert AT pos lands before it
      if (pos > at || (pos === at && insAt)) return pos + delta;
      return pos;
    }

    function copyFmt(f) { return { fm: Object.assign({}, f && f.fm), st: Object.assign({}, f && f.st) }; }
    function sameFmt(x, y) {
      for (const k of EMPH_ORDER) if (!!x.fm[k] !== !!y.fm[k]) return false;
      return canonSpec(x.st) === canonSpec(y.st);
    }
    // the parts of the line at `pos` the inline model works on: { ls, le, mlen, type, plain }.
    // plain = a line whose text is never parsed for formatting (hidden directive, fenced code, rule)
    function inlineLine(pos) {
      const ls = lineStart(pos); let le = text.indexOf("\n", pos); if (le < 0) le = text.length;
      const b = classify(text.slice(ls, le), ls, le);
      let plain = b.type === "meta" || b.type === "hr";
      if (!plain && (text.indexOf("```") >= 0 || text.indexOf("~~~") >= 0 || text.indexOf("%%") >= 0 || text.indexOf("<!--") >= 0)) {
        const lines = text.split("\n"), hid = hiddenSourceLines(lines), k = text.slice(0, ls).split("\n").length - 1;
        plain = !!hid[k] || !!fenceLines(lines, hid)[k];
      }
      return { ls, le, mlen: b.mlen || 0, type: b.type, call: b.call, q: b.q, li: b.li, plain };
    }
    // the format a character typed at source offset `pos` takes from the marks around it
    function ambientAt(pos) {
      const out = { fm: {}, st: {} }, L = inlineLine(pos);
      return L.plain || pos < L.ls + L.mlen ? out : fmtAt(text.slice(L.ls + L.mlen, L.le), L.ls + L.mlen, pos);
    }
    function fmtAt(src, from, pos) {   // …the same, in any piece of inline source that starts at offset `from`
      const out = { fm: {}, st: {} };
      (function walk(content, base) {
        for (const t of parseInline(content, base)) {
          if (t.kind === "style") { if (t.openEnd <= pos && pos <= t.closeStart) { Object.assign(out.st, parseStyleSpec(t.spec)); walk(t.inner, t.openEnd); } }
          else if (t.kind === "code") { if (t.s + 1 <= pos && pos <= t.e - 1) out.fm.code = true; }
          else if (t.kind === "strong" || t.kind === "em" || t.kind === "del") {
            const m = t.mark.length;
            if (t.s + m <= pos && pos <= t.e - m) { out.fm[t.kind === "strong" ? "b" : t.kind] = true; walk(t.inner, t.s + m); }
          }
        }
      })(src, from);
      return out;
    }
    function typingFormat(at) { return pendInline && pendInline.at === at ? copyFmt(pendInline) : ambientAt(at); }
    // arm `f` at `at`; a format the caret already has needs no arm
    function pendSet(at, f) {
      pendInline = f && !sameFmt(f, ambientAt(at)) ? { at, fm: Object.assign({}, f.fm), st: Object.assign({}, f.st) } : null;
      if (barRefresh) barRefresh();
    }
    function pendToggle(kind, at) { const f = typingFormat(at); if (f.fm[kind]) delete f.fm[kind]; else f.fm[kind] = true; pendSet(at, f); }
    function pendStyle(props, at) {
      const f = typingFormat(at);
      for (const k in props) { if (props[k] === null || props[k] === "") delete f.st[k]; else f.st[k] = props[k]; }
      pendSet(at, f);
    }
    // what a format leaves behind when its text is gone, or when Enter opens a new line: no code
    function carryFmt(f) { if (!f) return null; const c = copyFmt(f); delete c.fm.code; return c; }
    // Run a block command (list, quote, heading, alignment, indent) without losing the format armed
    // at the caret: ⌘B on a blank line and then "bullet list" types a bold bullet.
    function keepPend(fn) {
      const p = pendInline && selA === selB && pendInline.at === selA ? copyFmt(pendInline) : null;
      const r = fn();
      if (p && selA === selB) pendSet(selA, p);
      return r;
    }
    // Is a collapsed caret INSIDE a word (visible, non-space text on both sides)? Only there does a
    // toggle act on the word, Word's rule. At a word's edge it changes what is typed next: ⌘B right
    // after "word" used to bold and SELECT it, so the next keystroke replaced it.
    function inWordAt(pos) {
      const L = inlineLine(pos); if (L.plain) return false;
      let before = null, after = null;
      for (const it of lineModel(text.slice(L.ls + L.mlen, L.le), L.ls + L.mlen)) {
        if (it.zero) continue;
        if (it.s + it.text.length <= pos) before = it; else if (it.s >= pos) { after = it; break; } else return !!it.atom;
      }
      return !!(before && after && before.ch && after.ch && !/\s/.test(before.text) && !/\s/.test(after.text));
    }
    // Swap one line's inline content for `ser` (a serializeModel result). The caller owns the undo
    // snapshot; everything else an edit does happens here.
    function putLine(from, to, body, car, quiet) {
      text = text.slice(0, from) + body + text.slice(to);
      if (findOpenState) findAnchor = Math.min(findAnchor, text.length);
      render(); setCaret(Math.max(0, Math.min(car, text.length)));
      if (!quiet) { onInput(); syncMenu(); }
    }
    const EMPTY_SPAN_RE = /^@\{s:[^}]*\}@\{\/s\}$/;
    // Type `d` at `at` in format `f`: the characters go into the line's flat model as items of their
    // own and the line is re-serialized, so any format can start, stop or change anywhere, mid-run
    // included, with the marks nested right by construction.
    // literal: `d` is a mark character typed inside a run; a line that already reads right as typed is left alone,
    // and so is one the serializer could not spell without losing characters ("*snake_case_name*").
    function insertFormatted(at, d, f, literal) {
      { const pad = padBlank(at, d); if (pad) { edit(at, at, pad, at + pad.length, "type"); at += pad.length; } }
      const L = inlineLine(at);
      if (L.plain || at < L.ls + L.mlen || /\n/.test(d) || sugPreview) { edit(at, at, d, at + d.length, "type"); return; }
      const cs = L.ls + L.mlen;
      const src = text.slice(cs, L.le), items = lineModel(src, cs).filter(it => !(it.zero && EMPTY_SPAN_RE.test(it.text)));
      const host = items.findIndex(it => it.atom && it.s < at && at < it.s + it.text.length);
      if (host >= 0) {   // inside a link's words, which take no format of their own; the runs around it are spelled so the mark cannot pair with theirs
        const it = items[host], k = at - it.s; items[host] = Object.assign({}, it, { text: it.text.slice(0, k) + d + it.text.slice(k) });
        const want = modelKey(items), ser = literal ? serializeModel(items) : null;
        if (!ser || !ser.ok || modelKey(lineModel(src.slice(0, at - cs) + d + src.slice(at - cs), 0)) === want) { edit(at, at, d, at + d.length, "type"); return; }
        pendInline = null; snapshot("fmt"); putLine(cs, L.le, ser.text, cs + ser.pos[host] + k + d.length); lastType = "type"; lastAt = Date.now(); return;
      }
      const marks = s => s.replace(STY_G_RE, "").replace(/[^*_~`]/g, "").length;
      if (literal === true && marks(serializeModel(lineModel(src, cs)).text) < marks(src)) { edit(at, at, d, at + d.length, "type"); return; }
      if (literal) {   // the last star of "***both***": it hides one typed before it and costs nothing its format
        const was = lineModel(src, 0), now = lineModel(src.slice(0, at - cs) + d + src.slice(at - cs), 0), seen = its => its.filter(it => !it.zero).length;
        if (seen(now) < seen(was) && !losesFormat(was, now, at - cs, d.length)) { edit(at, at, d, at + d.length, "type"); return; }
      }
      let k = 0; while (k < items.length && items[k].s < at) k++;
      const add = Array.from(d).map(ch => ({ ch: true, text: ch, s: at, fm: Object.assign({}, f.fm), st: Object.assign({}, f.st) }));
      if (!add.length) return;
      // "**bold** " + a bold letter is one bold phrase, not two: the space between was only outside the
      // marks because a run never ends on one
      { let i = k - 1; while (i >= 0 && items[i].ch && !items[i].fm.code && /\s/.test(items[i].text) && canonSpec(items[i].st) === canonSpec(f.st)) i--;
        if (i >= 0 && i < k - 1 && items[i].ch && sameFmt(items[i], f)) for (let j = i + 1; j < k; j++) items[j].fm = Object.assign({}, f.fm); }
      items.splice(k, 0, ...add);
      const want = modelKey(items), ser = serializeModel(items), last = k + add.length - 1, car = cs + ser.pos[last] + items[last].text.length;
      if (literal && (!ser.ok || literal === true && modelKey(lineModel(src.slice(0, at - cs) + d + src.slice(at - cs), 0)) === want)) { edit(at, at, d, at + d.length, "type"); return; }
      pendInline = null; snapshot("fmt");
      putLine(cs, L.le, ser.text, car);
      lastType = "type"; lastAt = Date.now();   // the rest of the word joins this undo step
      pendSet(selA, f);   // an emphasis run never ends on a space, so a typed space may shed the format: keep it armed
    }
    // After an insert that landed as plain text (typed over a selection, a suggestion, a paste): give
    // the `n` characters (code points) before the caret the format they should have had. No undo step of its own.
    function formatBefore(n, f, quiet) {
      if (selA !== selB || n <= 0 || !f) return;
      const L = inlineLine(selA), cs = L.ls + L.mlen;
      if (L.plain) return;
      const items = lineModel(text.slice(cs, L.le), cs);
      let last = -1; for (let i = 0; i < items.length; i++) if (items[i].ch && items[i].s < selA) last = i;
      if (last < 0) return;
      for (let i = last, left = n; i >= 0 && left > 0; i--) {
        if (items[i].zero) continue; if (!items[i].ch) break;
        items[i].fm = Object.assign({}, f.fm); items[i].st = Object.assign({}, f.st); left--;
      }
      const ser = serializeModel(items);
      if (ser.text !== text.slice(cs, L.le)) putLine(cs, L.le, ser.text, cs + ser.pos[last] + items[last].text.length, quiet);
      pendSet(selA, f);
    }
    // the format of the first visible character a delete or a type-over takes ("\n" has none)
    function firstFmtIn(a, b) {
      const L = inlineLine(a); if (L.plain) return null;
      const cs = L.ls + L.mlen, it = lineModel(text.slice(cs, L.le), cs).find(it => !it.zero && it.s + it.text.length > a && it.s < b);
      return it && it.ch ? carryFmt(it) : null;
    }

    // The one entry point for Bold / Italic / Strike / Code — true Word semantics:
    //   collapsed caret inside a word → format/unformat the word, or unwrap the whole run it is in
    //   collapsed caret anywhere else → switch the format for what is typed next (2.0.0)
    //   selection fully formatted     → remove formatting (splitting runs as needed)
    //   selection partly formatted    → extend formatting across the whole selection
    function toggleInline(kind) {
      if (readOnly) return;
      { const cell = activeCell(); if (cell) { cellFormat(cell, { kind }); return; } }
      const cur = readSel() || [selA, selB];
      let a = cur[0], b = cur[1], car = null;
      const snapped = snapMarks(a, b); a = snapped[0]; b = snapped[1];
      if (a === b) {
        const t = emphTokens().find(t => t.kind === kind && t.is <= a && a <= t.ie);
        // Nothing selected and not inside a word (a blank line, after a space, a word's edge, the
        // edge of a run): the toggle is about what is typed NEXT. Nothing is written yet, since an
        // empty pair (`****`) would sit there as visible asterisks.
        if (!inWordAt(a) || (t && t.is !== t.ie && (a === t.ie || a === t.is))) { pendToggle(kind, a); return; }
        if (t) { unwrapEmph(t, a); return; }
        car = a;
        const w = wordRangeAt(a), ws = snapMarks(w[0], w[1]); a = ws[0]; b = ws[1];
      }
      const segs = lineSegments(a, b);
      if (!segs.length) return;

      const acts = it => !(kind === "code" && it.atom);
      const r = reformat(segs, (it, allOn) => { if (!acts(it)) return; if (allOn) delete it.fm[kind]; else it.fm[kind] = true; },
                         items => items.filter(acts).every(it => it.fm[kind]), "wrap", car);
      if (!r) return;
      render(); if (r.car != null) setCaret(r.car); else setCaret(r.lo, r.hi); onInput();   // a caret in a word stays a caret
    }
    function unwrapEmph(t, at) {
      // through the flat model (2.0.0): cutting the two marks out as text could leave what was inside
      // touching a neighbour's marks ("**_a_**_b_" → "_a__b_", raw underscores)
      const kind = t.kind, segs = lineSegments(t.is, t.ie);
      const r = segs.length ? reformat(segs, it => { delete it.fm[kind]; }, null, "wrap", at) : null;
      if (r) { render(); setCaret(r.car != null ? r.car : r.lo); onInput(); return; }
      snapshot("wrap");
      text = text.slice(0, t.ie) + text.slice(t.e);
      text = text.slice(0, t.s) + text.slice(t.is);
      const car = Math.max(t.s, Math.min((at == null ? t.ie : at) - t.mlen, t.ie - t.mlen));
      render(); setCaret(car); onInput();
    }
    function wordRangeAt(pos) {
      let wa = pos, wb = pos;
      while (wa > 0 && !/\s/.test(text[wa - 1])) wa--;
      while (wb < text.length && !/\s/.test(text[wb])) wb++;
      return [wa, wb];
    }

    function caretFormats() {
      let a = selA, b = selB;
      const out = { b: false, em: false, del: false, code: false, u: false, h: 0, li: false, ol: false, bq: false };
      const cs = document.getSelection(), cell = cs && cs.rangeCount && surface.contains(cs.anchorNode) ? cellOf(cs.anchorNode) : null;
      if (cell) {   // the same two readings, in a table cell
        const [u0, u1] = cellUnits(cell), segs = u0 < u1 ? cellModel(cell) : null, its = segs ? cellItems(segs, u0, u1) : null, f = its ? null : cellTyping(cell);
        for (const k of EMPH_ORDER) out[k] = f ? !!f.fm[k] : its.length > 0 && its.every(it => it.fm[k] || /^\s$/.test(it.text));
        out.st = f ? f.st : {}; if (its && its.length) for (const k in its[0].st) if (its.every(it => it.st[k] === its[0].st[k])) out.st[k] = its[0].st[k];
        out.u = out.st.u === "1"; out.task = false; return out;
      }
      // a caret reads its TYPING format (2.0.0): what an armed or surrounding format gives the next
      // character, so a button lights the moment it is pressed on a blank line
      const typ = a === b ? typingFormat(a) : null;
      // a SELECTION reads its state from the same flat model the click acts on (affectedItems), so
      // the button always predicts the action: lit ⇔ every visible character in range has the format
      const all = a === b ? null : affectedItems(a, b);
      for (const kind of ["b", "em", "del", "code"]) {
        if (typ) out[kind] = !!typ.fm[kind];
        else out[kind] = all.length > 0 && all.every(it => it.fm[kind]);
      }
      // colour, highlight, font and size: the caret's, or the one value the whole selection shares
      out.st = typ ? typ.st : {};
      if (!typ && all.length) for (const k in all[0].st) if (all.every(it => it.st[k] === all[0].st[k])) out.st[k] = all[0].st[k];
      out.u = out.st.u === "1";
      const lr = curLineRange(a), bl = classify(text.slice(lr[0], lr[1]), lr[0], lr[1]);
      if (bl.type === "h") out.h = bl.lvl;
      out.li = bl.type === "li" || bl.type === "task"; out.ol = bl.type === "ol"; { const co = bl.type === "bq" ? calloutAt(selA) : null; out.bq = bl.type === "bq" && !co; out.block = co ? calloutId(co.call) : null; if (bl.li) { if (/\d/.test(bl.li[2])) out.ol = true; else out.li = true; } }
      out.task = bl.type === "task";
      return out;
    }

    /* =====================================================================
       Images — ![alt](src) + an adjacent %%img:w=NN;align=…;wrap=1%% comment
       for render instructions (the %%cols%% convention). Click an image for
       a floating layout toolbar (align / text-wrap / delete) and a corner
       grip that drag-resizes it; everything commits back into the source.
       ===================================================================== */
    function parseImgSpec(spec) {
      const m = parseStyleSpec(spec || ""), out = {};
      const w = safeNum(m.w, 5, 100); if (w != null) out.w = Math.round(w * 10) / 10;
      if (m.align === "left" || m.align === "center" || m.align === "right") out.align = m.align;
      if (m.wrap === "1") out.wrap = true;
      return out;
    }
    function imgSpecStr(o) {
      const parts = [];
      if (o.w != null) parts.push("w=" + o.w);
      if (o.align) parts.push("align=" + o.align);
      if (o.wrap) parts.push("wrap=1");
      return parts.join(";");
    }
    function safeImgSrc(u) {
      u = String(u == null ? "" : u).trim();
      if (!u) return null;
      if (/[\u0000-\u001F\u007F]/.test(u)) return null;   // see safeHref: a leading control char hides a scheme
      if (/^https?:\/\//i.test(u) || /^\/\//.test(u)) return u;
      if (/^data:image\//i.test(u)) return u;
      if (/^[a-z][a-z0-9+.\-]*:/i.test(u)) return null;   // every other scheme (javascript: etc.)
      return u;                                            // relative path — host resolves it
    }
    const IMG_ICONS = {
      alignL: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="9" height="9" rx="1.5"/><path d="M3.5 18h17M16 8h4.5M16 11h4.5"/></svg>',
      alignC: '<svg viewBox="0 0 24 24"><rect x="7.5" y="5" width="9" height="9" rx="1.5"/><path d="M3.5 18h17"/></svg>',
      alignR: '<svg viewBox="0 0 24 24"><rect x="11.5" y="5" width="9" height="9" rx="1.5"/><path d="M3.5 18h17M3.5 8H8M3.5 11H8"/></svg>',
      wrapL:  '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="8" height="8" rx="1.5"/><path d="M15 6.5h5.5M15 10h5.5M15 13.5h5.5M3.5 17h17M3.5 20.5h17"/></svg>',
      wrapR:  '<svg viewBox="0 0 24 24"><rect x="12.5" y="5" width="8" height="8" rx="1.5"/><path d="M3.5 6.5H9M3.5 10H9M3.5 13.5H9M3.5 17h17M3.5 20.5h17"/></svg>',
      inline: '<svg viewBox="0 0 24 24"><path d="M3.5 6.5h17M3.5 17.5h17M3.5 12h4"/><rect x="10" y="9.5" width="6" height="5" rx="1"/></svg>',
      trash:  '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M6.6 7l.8 12.4a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.4 7"/></svg>',
    };
    let imgSel = null;   // the currently-decorated .mimg element (cleared on re-render/outside click)
    function undecorateImg() {
      if (!imgSel) return;
      imgSel.classList.remove("sel");
      const t = imgSel.querySelector(".mimg-tools"); if (t) t.remove();
      const g = imgSel.querySelector(".mimg-grip"); if (g) g.remove();
      imgSel = null;
    }
    function imgParts(fig) {   // reparse this image's source slice
      const s = +fig.dataset.s, len = +fig.dataset.len;
      const m = /^!\[([^\]]*)\]\(([^)]*)\)(?:%%img:([^%]*)%%)?$/.exec(text.slice(s, s + len));
      return m ? { s, len, alt: m[1], url: m[2], o: parseImgSpec(m[3] || "") } : null;
    }
    function commitImg(fig, changes) {
      const p = imgParts(fig); if (!p) return;
      for (const k in changes) { if (changes[k] == null) delete p.o[k]; else p.o[k] = changes[k]; }
      const spec = imgSpecStr(p.o);
      const repl = "![" + p.alt + "](" + p.url + ")" + (spec ? "%%img:" + spec + "%%" : "");
      snapshot("img");
      text = text.slice(0, p.s) + repl + text.slice(p.s + p.len);
      render(); onInput();
      const nf = surface.querySelector('.mimg[data-s="' + p.s + '"]');
      if (nf) decorateImg(nf);
    }
    function decorateImg(fig) {
      if (readOnly) return;   // no layout toolbar / resize grip for viewers
      if (imgSel === fig) return;
      undecorateImg();
      imgSel = fig;
      fig.classList.add("sel");
      setCaret(+fig.dataset.s, +fig.dataset.s + +fig.dataset.len);
      const p = imgParts(fig) || { o: {} };
      const bar = document.createElement("div"); bar.className = "mimg-tools"; bar.setAttribute("contenteditable", "false");
      const add = (ico, title, on, fn) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mit" + (on ? " on" : ""); b.title = title; b.innerHTML = ico;
        b.addEventListener("mousedown", ev => { ev.preventDefault(); ev.stopPropagation(); fn(); });
        bar.appendChild(b);
      };
      const mode = p.o.wrap && (p.o.align === "left" || p.o.align === "right") ? "wrap-" + p.o.align : (p.o.align || "inline");
      add(IMG_ICONS.inline, "Inline with text", mode === "inline", () => commitImg(fig, { align: null, wrap: null }));
      add(IMG_ICONS.alignL, "Align left",  mode === "left",   () => commitImg(fig, { align: "left", wrap: null }));
      add(IMG_ICONS.alignC, "Center",      mode === "center", () => commitImg(fig, { align: "center", wrap: null }));
      add(IMG_ICONS.alignR, "Align right", mode === "right",  () => commitImg(fig, { align: "right", wrap: null }));
      add(IMG_ICONS.wrapL, "Wrap text (image left)",  mode === "wrap-left",  () => commitImg(fig, { align: "left", wrap: true }));
      add(IMG_ICONS.wrapR, "Wrap text (image right)", mode === "wrap-right", () => commitImg(fig, { align: "right", wrap: true }));
      const sep = document.createElement("span"); sep.className = "mit-sep"; bar.appendChild(sep);
      add(IMG_ICONS.trash, "Remove image", false, () => { const s = +fig.dataset.s, len = +fig.dataset.len; undecorateImg(); edit(s, s + len, "", s, "del"); });
      fig.appendChild(bar);
      const grip = document.createElement("div"); grip.className = "mimg-grip"; grip.setAttribute("contenteditable", "false");
      grip.addEventListener("pointerdown", e => {
        e.preventDefault(); e.stopPropagation();
        const baseW = surface.clientWidth || 1, left = fig.getBoundingClientRect().left;
        let pct = null;
        const onMove = ev => {
          pct = Math.max(5, Math.min(100, (ev.clientX - left) / baseW * 100));
          fig.style.width = pct + "%";
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
          if (pct != null) commitImg(fig, { w: Math.round(pct * 10) / 10 });
        };
        window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
      });
      fig.appendChild(grip);
    }
    document.addEventListener("mousedown", e => {
      if (imgSel && !imgSel.contains(e.target)) undecorateImg();
    }, true);
    function insertImageSrc(src, name) {
      src = String(src == null ? "" : src).trim().replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
      if (!safeImgSrc(src)) return;
      const alt = String(name || "image").replace(/[\[\]()\n]/g, "").slice(0, 80);
      const c = readSel() || [selA, selB];
      const tok = "![" + alt + "](" + src + ")";
      edit(c[0], c[1], tok, c[0] + tok.length, "img");
    }
    async function insertImageFile(f) {
      if (!f || !/^image\//.test(f.type || "")) return;
      try {
        let src;
        if (imageUpload) src = await imageUpload(f);
        else src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
        if (src) insertImageSrc(src, (f.name || "image").replace(/\.[a-z0-9]+$/i, ""));
      } catch (_) {}
    }
    function pickImage() {
      const inp = document.createElement("input");
      inp.type = "file"; inp.accept = "image/*"; inp.style.display = "none";
      document.body.appendChild(inp);
      inp.addEventListener("change", () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) insertImageFile(f); });
      inp.click();
      setTimeout(() => { if (inp.parentNode) inp.remove(); }, 60000);
    }

    /* ----- caret <-> source offset ----- */
    function leafOf(node) {
      let el = node.nodeType === 3 ? node.parentElement : node;
      while (el && el !== surface && !(el.dataset && el.dataset.s != null)) el = el.parentElement;
      return (el && el.dataset && el.dataset.s != null) ? el : null;
    }
    function firstLeafStart(node) {
      if (node.nodeType === 1 && node.dataset && node.dataset.s != null) return +node.dataset.s;
      if (node.nodeType === 1 && node.querySelector) { const el = node.querySelector("[data-s]"); if (el) return +el.dataset.s; }
      if (node.nodeType === 3) { const lf = leafOf(node); if (lf) return +lf.dataset.s; }
      return null;
    }
    function lastLeafEnd(node) {
      let el = null;
      if (node.nodeType === 1 && node.dataset && node.dataset.s != null) el = node;
      else if (node.nodeType === 1 && node.querySelectorAll) { const all = node.querySelectorAll("[data-s]"); el = all[all.length - 1] || null; }
      else if (node.nodeType === 3) el = leafOf(node);
      return el ? +el.dataset.s + (+el.dataset.len) : null;
    }
    // a caret may never rest BEFORE a list marker (the "- "/"1. " source is a hidden atomic
    // leaf): snap a line-start position to just AFTER the marker. Stops a click in the empty
    // space of an empty bullet — which resolves to the line start — landing before the bullet.
    function afterMarker(pos) { const lf = atomicAfter(pos); return (lf && lf.el.classList && lf.el.classList.contains("lmk")) ? lf.s + lf.len : pos; }
    function domToOffset(node, offset) {
      if (node === surface) {
        const ch = surface.childNodes[Math.min(offset, surface.childNodes.length - 1)];
        const blk = blocks.find(b => b.el === ch);
        return blk ? afterMarker(blk.s) : text.length;
      }
      if (node.nodeType === 3) {
        const leaf = leafOf(node);
        if (leaf) return +leaf.dataset.s + Math.min(offset, +leaf.dataset.len);
      } else {
        const kids = node.childNodes;
        if (offset < kids.length) { const o = firstLeafStart(kids[offset]); if (o != null) return o; }
        if (offset > 0 && offset - 1 < kids.length) { const o = lastLeafEnd(kids[offset - 1]); if (o != null) return o; }
        if (node.dataset && node.dataset.s != null) return +node.dataset.s + (offset > 0 ? +node.dataset.len : 0);
      }
      const leaf = leafOf(node);
      if (leaf) { const base = +leaf.dataset.s, len = +leaf.dataset.len; return node.nodeType === 3 ? base + Math.min(offset, len) : base + (offset > 0 ? len : 0); }
      const blk = blocks.find(b => b.el === node || b.el.contains(node));
      if (blk) return offset > 0 ? blk.e : afterMarker(blk.s);
      return selA;
    }
    /* 2.0.0 — a caret is never ON a line nobody sees (a comment's sidecar, an alignment line). The browser can
       park one beside the hidden block and caretToEnd() lands on it, and whatever was inserted next, typed,
       pasted or picked in the palette, went into the sidecar's source. A comment's or suggestion's data belongs to
       the line above it; an alignment, an indent or an HTML comment to what follows. Never into a table, which is an
       island: its last row would take the text. (hidRuns: the hidden runs of the last render, whole lines.) */
    const DATA_LINE_RE = /^\s*%%md[crs]:/;
    function onHidden(p) { for (const h of hidRuns) if (p >= h[0] && p <= h[1]) return h; return null; }
    function seenPos(p) {
      const h = onHidden(p); if (!h) return p;
      const up = h[0] > 0 ? h[0] - 1 : null, down = h[1] < text.length ? afterMarker(h[1] + 1) : null;
      const seat = q => { if (q == null) return false; const b = blocks.find(x => q >= x.s && q <= x.e); return !!b && !b.el.classList.contains("mtable-wrap"); };
      const ls = lineStart(p), data = DATA_LINE_RE.test(text.slice(ls, h[1]));
      for (const q of data ? [up, down] : [down, up]) if (seat(q)) return q;
      return p;
    }
    // An HTML comment typed or pasted by hand vanishes as its "-->" completes it. The caret shows on a visible line,
    // and typing goes on where it was: after the comment.
    let noteAt = null;   // { seen, raw }
    function noteRaw(a) { return noteAt && noteAt.seen === a && !suggestingOn() ? noteAt.raw : null; }
    // nowhere visible to stand (nothing but hidden lines, or only tables around them): open a line after them
    function seatLine(p) {
      const h = onHidden(p); if (!h) return p;
      snapshot("nl"); text = text.slice(0, h[1]) + "\n" + text.slice(h[1]); render(); setCaret(h[1] + 1); return selA;
    }
    function readSel() {
      const s = document.getSelection();
      if (!s || s.rangeCount === 0 || !surface.contains(s.anchorNode)) return null;
      let a = domToOffset(s.anchorNode, s.anchorOffset);
      let b = domToOffset(s.focusNode, s.focusOffset);
      if (a === b && hidRuns.length) a = b = seenPos(a);
      return a <= b ? [a, b] : [b, a];
    }
    function isVisible(el) { return !!(el && (el.offsetParent || el === surface)); }
    function offsetToDom(off) {
      off = Math.max(0, Math.min(off, text.length));
      let best = null;
      for (const lf of leaves) {
        if (off >= lf.s && off <= lf.s + lf.len) {
          if (!best) best = lf;
          if (isVisible(lf.el)) { best = lf; if (off > lf.s && off < lf.s + lf.len) break; }
        }
      }
      if (!best) best = leaves[leaves.length - 1];
      if (!best) return { node: surface, offset: 0 };
      if (best.atomic) {
        const parent = best.el.parentNode || surface; const kids = parent.childNodes;
        let idx = 0; while (idx < kids.length && kids[idx] !== best.el) idx++;
        return { node: parent, offset: off <= best.s ? idx : idx + 1 };
      }
      // demoted emphasis marks are permanently hidden (acceptMd) — never strand the caret inside a
      // display:none mark span; place it just beside the mark (round-trips via first/lastLeafEnd).
      if (acceptMd && best.el.classList && best.el.classList.contains("mk") && best.el.parentNode && isEmphTok(best.el.parentNode)) {
        const parent = best.el.parentNode; const kids = parent.childNodes;
        let idx = 0; while (idx < kids.length && kids[idx] !== best.el) idx++;
        return { node: parent, offset: off <= best.s ? idx : idx + 1 };
      }
      if (best.len === 0) return { node: best.el, offset: 0 };
      return { node: best.el.firstChild, offset: Math.max(0, Math.min(off - best.s, best.len)) };
    }
    function setCaret(a, b) {
      if (hidRuns.length && (b == null || a === b)) { a = seenPos(a); b = null; }
      noteAt = null;
      selA = a; selB = (b == null ? a : b);
      if (pendInline && (pendInline.at !== selA || selA !== selB)) pendInline = null;   // an armed format belongs to one caret position
      const p = offsetToDom(selA), q = offsetToDom(selB);
      const r = document.createRange();
      r.setStart(p.node, p.offset); r.setEnd(q.node, q.offset);
      const s = document.getSelection();
      suppress = true; s.removeAllRanges(); s.addRange(r); suppress = false;
      applyReveal();
      notifyCaret();   // additive: publish the local caret to any awareness listener (no-op when none)
    }

    function refocus() {
      const cell = activeCell();   // 2.0.0: a caret in a table cell goes back to that cell, or the next keys are lost
      if (cell) { if (document.activeElement !== cell) cell.focus({ preventScroll: true }); return; }
      const s = document.getSelection();
      const kept = !!(s && s.rangeCount && surface.contains(s.anchorNode));
      surface.focus({ preventScroll: true });
      if (!kept && !(lastCellEl && lastCellEl.isConnected))
        setCaret(Math.min(selA, text.length), selA === selB ? null : Math.min(selB, text.length));
    }

    /* ----- model mutation + history ----- */
    function snapshot(type) {
      const t = Date.now();
      if (!(type === "type" && lastType === "type" && t - lastAt < 700)) {
        undo.push({ text, selA, selB }); if (undo.length > 300) undo.shift(); redo.length = 0;
      }
      lastType = type; lastAt = t;
    }
    const STY_USER_EDIT = { del: 1, cut: 1, type: 1, paste: 1, drop: 1, rep: 1, nlsel: 1 };   // 1.25.2: edits styleKeep guards ("rep" = insertReplacementText, "nlsel" = Enter over a selection)
    /* 2.0.0 — where two lines meet, the lower one's block marker goes with the newline. Its "> " /
       "- [ ] " / "## " is hidden and only means something at a line start, so joining the line to
       text above it (Delete at the end of a paragraph, a selection ending at the next line's start)
       used to drop the marker into the middle of the sentence. Two shapes are not a join: the upper line
       taken WHOLE (a triple-click selects to the start of the next line) is that line going, and the lower
       one stays as it is, marker included ({ up }); typing over such a selection replaces the line and
       leaves the next one alone. → { a, b, up } */
    // a selection's end at the visible start of a line is the line's start, though the browser puts it after that
    // line's hidden "**", colour or comment anchor (⇧↓ onto "**bold** …")
    function headPos(a, b) {
      const L = inlineLine(b), cs = L.ls + L.mlen;
      return acceptMd && a < L.ls && !L.plain && b > cs && !lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s < b) ? cs : b;
    }
    // a delete from a block's title through its last line takes the block, not just its words
    function wholeCallout(a, b) {
      const L = inlineLine(a), cs = L.ls + L.mlen, co = L.call ? calloutAt(a) : null; if (!co || co.first === co.last || b < co.starts[co.last] + co.lines[co.last].length) return a;
      return a >= L.ls && !lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s < a) ? L.ls : a;
    }
    function joinPrefix(a, b, ins) {
      const L2 = inlineLine(b), same = { a, b, up: false };
      if (/\n$/.test(ins) || a >= L2.ls || L2.plain || b > L2.ls + L2.mlen) return same;
      const L1 = inlineLine(a), cs = L1.ls + L1.mlen;
      const whole = a <= L1.ls || (!L1.plain && !lineModel(text.slice(cs, L1.le), cs).some(it => !it.zero && it.s < a));
      if (whole && L1.call && !ins) {   // a block's title line taken whole: the title empties and the block stays, unless all of it was taken
        const co = calloutAt(L1.ls), end = co ? co.starts[co.last] + co.lines[co.last].length : -1;
        if (co && b < end) { const k = lineTable(co.lines).at(b); if (k <= co.last && b <= L2.ls + L2.mlen) return { a: Math.max(a, cs), b: L1.le, up: false }; }
      }
      if (whole && !ins) return { a, b, up: true };
      if (whole) { let e = L2.ls - 1; while (e > L1.le && hiddenAt(e)) e = lineStart(e) - 1; return { a, b: Math.max(a, e), up: false }; }
      return { a, b: L2.ls + L2.mlen, up: false };
    }
    // the hidden lines sitting directly above `ls` (its alignment, a comment's sidecar) start here
    function hiddenRunStart(ls, floor) { let p = ls; while (p > floor && hiddenAt(p - 1)) p = lineStart(p - 1); return Math.max(p, floor); }
    /* A comment is anchored by a hidden marker at each end and a sidecar line. A delete that takes one of
       them while part of the commented text stays used to take the whole thread with it (sweepOrphanCmt).
       → the markers and sidecars [a,b) must give back: { close, open, meta } */
    function cmtKeep(a, b) {
      const out = { close: "", open: "", meta: [], ids: new Set() }; if (text.indexOf("@{c:") < 0) return out;   // ids: every comment the range touches
      const opens = new Map(), live = new Set(); let m; CMARK_G_RE.lastIndex = 0;
      while ((m = CMARK_G_RE.exec(text))) {
        const s0 = m.index, e0 = s0 + m[0].length, id = m[2];
        if (m[1] !== "/") { (opens.get(id) || opens.set(id, []).get(id)).push([s0, e0]); continue; }
        const o = (opens.get(id) || []).shift(); if (!o) continue;
        const oIn = o[0] >= a && o[1] <= b, cIn = s0 >= a && e0 <= b;
        if (o[0] <= b && e0 >= a) out.ids.add(id);
        if (oIn && cIn) continue;
        const left = oIn ? seenIn(b, s0) : cIn ? seenIn(o[1], a) : seenIn(o[1], s0);
        CMARK_G_RE.lastIndex = e0; if (!left) continue; live.add(id);   // (seenIn moved lastIndex)
        if (oIn) out.open += text.slice(o[0], o[1]); else if (cIn) out.close += m[0];
      }
      if (live.size) { let off = 0; for (const ln of text.split("\n")) { const mm = MDC_LINE_RE.exec(ln) || MDR_LINE_RE.exec(ln);
        if (mm && off >= a && off + ln.length <= b) { const id = unescMeta(splitMeta(mm[1], "|")[0] || ""), par = mdcReplyParent(ln); if (live.has(id) || (par && live.has(par))) out.meta.push(ln); }
        off += ln.length + 1; } }
      return out;
    }
    // the lines from `a`'s to the one above `b`'s go; `b`'s line moves up as it is, with its own hidden lines
    function takeLines(a, b, ck) {
      const L1 = inlineLine(a), L2 = inlineLine(b), pm = paraIndentLevel(L1.ls), from = pm.metaStart >= 0 ? pm.metaStart : L1.ls;
      const hid = text.slice(hiddenRunStart(L2.ls, L1.ls), L2.ls), head = hid + text.slice(L2.ls, L2.ls + L2.mlen) + ck.close + ck.open;
      ck.meta = ck.meta.filter(ln => hid.indexOf(ln) < 0);
      return { from, to: L2.le, body: head + text.slice(L2.ls + L2.mlen, L2.le), car: from + head.length };
    }
    /* 2.0.0 — an edit that would cut a formatted run in half. The two marks of a run are one pair, so
       taking one of them used to un-format whatever text was left ("bold te|xt pl|ain" lost its
       bold), and a newline landing inside a run tore it into raw asterisks on both lines. Instead the
       text on each side keeps exactly the format it had: both ends are read into the flat model, the
       edit is made on items, and each resulting line is written back whole.
       Only when an emphasis run or a link really is cut; a cut that touches style spans alone stays
       with styleSplice (1.25.2). → { from, to, body, car } or null for "nothing cut, splice as usual" */
    function mergeCut(a, b, ins, type, keep, ck, force) {
      const L1 = inlineLine(a), L2 = inlineLine(b), nl = ins.indexOf("\n") >= 0;
      if (L1.plain || L2.plain || a < L1.ls || isRow(text.slice(L1.ls, L1.le)) || isRow(text.slice(L2.ls, L2.le))) return null;
      let need = !!force, bail = false;
      const memo = new Map(), seen = L => {   // the line's visible items
        if (!memo.has(L)) memo.set(L, lineModel(text.slice(L.ls + L.mlen, L.le), L.ls + L.mlen).filter(it => !it.zero));
        return memo.get(L);
      };
      const cutBy = L => {
        (function walk(content, base) {
          for (const t of parseInline(content, base)) {
            if (t.kind === "text" || t.kind === "chip" || t.kind === "cmark" || t.kind === "comment" || t.kind === "img") continue;
            if (t.kind === "style") { walk(t.inner, t.openEnd); continue; }
            const m = t.kind === "link" || t.kind === "code" ? 1 : t.mark.length;
            const is = t.s + m, ie = t.kind === "link" ? t.s + 1 + t.ltext.length : t.e - m;
            const whole = a <= t.s && b >= t.e, clear = b <= t.s || a >= t.e, inside = a >= is && b <= ie;
            // …or emptied: the marks of a run with no text left ("``", "****") read as text or pair with a neighbour's
            const emptied = !ins && b > a && !seen(L).some(it => it.s >= is && it.s + it.text.length <= ie && !(it.s >= a && it.s + it.text.length <= b));
            if (!whole && !clear && (!inside || nl || emptied)) {
              need = true;
              if (t.kind === "link" && ((a > ie && a < t.e) || (b > ie && b < t.e))) bail = true;   // editing the address itself
            }
            if (t.kind === "strong" || t.kind === "em" || t.kind === "del") walk(t.inner, is);
          }
        })(text.slice(L.ls + L.mlen, L.le), L.ls + L.mlen);
      };
      cutBy(L1); if (L2.ls !== L1.ls) cutBy(L2);
      // Nothing cut, but two runs may now touch ("*a*" + "*b*" is "*a**b*", which reads as raw asterisks). The
      // test is what the plain splice reads back as, against the characters that should be left: every other
      // delete stays the one-character edit it is, for the source and for a collaborator's selection.
      if (!need && !ins && b > a) {
        const p0 = a <= L1.ls ? L1.ls : L1.ls + L1.mlen, l = text.slice(p0, a), r = text.slice(b, L2.le);
        if (l && r) {
          const left = a <= L1.ls ? [] : seen(L1).filter(it => it.s + it.text.length <= a), right = seen(L2).filter(it => it.s >= b);
          const join = l + (ck ? ck.close + ck.open : "") + r, want = modelKey(left.concat(right));
          if (modelKey(lineModel(join, 0)) !== want || (join.indexOf("@{s:") >= 0 && modelKey(lineModel(styleStripOrphans(join).replace(/@\{s:[^}]*\}@\{\/s\}/g, ""), 0)) !== want)) need = true;   // (an orphan or emptied colour marker between two runs is swept after the cut)
        }
      }
      if (!need || bail) return null;
      const linkPart = (it, from, to) => {   // the piece of a link's label that survives, still a link
        const lk = it.atom && /^\[/.test(it.text) ? parseInline(it.text, it.s)[0] : null; if (!lk || lk.kind !== "link") return null;
        const lab = lk.ltext.slice(Math.max(0, from - it.s - 1), Math.max(0, to - it.s - 1));
        return lab ? Object.assign({}, it, { text: "[" + lab + "](" + lk.url + ")" }) : null;
      };
      const side = (L, lo, hi) => {
        const cs = L.ls + L.mlen, out = [];
        for (const it of lineModel(text.slice(cs, L.le), cs)) {
          const e = it.s + it.text.length;
          if (it.s >= lo && e <= hi) out.push(it);
          else if (it.atom && it.s < hi && e > lo) { const lp = linkPart(it, Math.max(lo, it.s + 1), Math.min(hi, e)); if (lp) out.push(lp); }
        }
        return out;
      };
      const left = side(L1, -1, a), right = side(L2, b, Infinity);
      const amb = ambientAt(a), typed = type === "type" || type === "rep";
      const f = typed && keep && !amb.fm.code ? keep : amb;
      const model = str => (typed ? Array.from(str).map(ch => ({ ch: true, text: ch, s: 0, fm: {}, st: {} })) : lineModel(str, 0))
        .map(it => it.zero ? it : Object.assign(it, { fm: Object.assign({}, f.fm, it.fm), st: Object.assign({}, f.st, it.st) }));
      // a pasted line keeps its own block marker when it starts a line; hidden, code and table lines go in as they are
      const parts = ins.split("\n"), hid = nl ? hiddenSourceLines(parts) : null, fen = nl ? fenceLines(parts, hid) : null;
      const lineOf = (k, own) => {
        const ln = parts[k], bl = own ? classify(ln, 0, ln.length) : { type: "p" };
        if (own && (hid && hid[k] || fen && fen[k] || isRow(ln) || bl.type === "hr" || bl.type === "meta")) return { raw: ln };
        return { pre: ln.slice(0, bl.mlen || 0), items: model(ln.slice(bl.mlen || 0)) };
      };
      const keptC = ck ? lineModel(ck.close, 0) : [], keptO = ck ? lineModel(ck.open, 0) : [];   // comment anchors the range must give back: an end stays on the first line, a start goes to the last
      const pre1 = a <= L1.ls ? "" : text.slice(L1.ls, L1.ls + L1.mlen), bare = !pre1 && !left.some(it => !it.zero);
      const rows = parts.map((_, k) => {
        const own = k > 0 || (nl && bare), r = lineOf(k, own);
        if (r.raw != null && (k === 0 && !bare || k === parts.length - 1 && right.some(it => !it.zero))) return { pre: "", items: model(parts[k]) };
        return r;
      });
      let body = "", car = 0;
      rows.forEach((r, k) => {
        if (k) body += "\n";
        if (r.raw != null) { body += r.raw; if (k === rows.length - 1) car = L1.ls + body.length; return; }
        const items = (k ? [] : left).concat(r.items, k ? [] : keptC, k === rows.length - 1 ? keptO.concat(right) : []), ser = serializeModel(items);
        const pre = (k ? "" : pre1) + r.pre, at = L1.ls + body.length + pre.length;
        const i = (k ? 0 : left.length) + r.items.length - 1;
        if (k === rows.length - 1) car = i >= 0 ? at + ser.pos[i] + items[i].text.length : at + (items.length ? ser.pos[0] : 0);
        body += pre + ser.text;
      });
      return { from: L1.ls, to: L2.le, body, car };
    }
    // "*two words*" without its "two", or with a space typed at its head, would start with "* ": a bullet nobody
    // asked for, with a stray star at the end. True when this edit does that with an italic run's own mark.
    function starTrap(a, b, ins) {
      const L = inlineLine(a), quote = L.type === "bq" && !L.call && !L.li, ls = L.ls + (quote ? L.q : 0);   // "> * words*" would be a bullet in the quote
      if (L.plain || L.mlen && !quote || a < ls) return false;
      const L2 = b > L.le ? inlineLine(b) : L, head = text.slice(ls, a), out = head + ins + text.slice(b, L2.le), m = /^(\s*)\*\s/.exec(out); if (!m) return false;
      const k = m[1].length, pos = k < head.length ? ls + k : k < head.length + ins.length ? -1 : b + k - head.length - ins.length; if (pos < 0) return false;
      const X = pos <= L.le ? L : L2, cs = X.ls + X.mlen;
      return pos >= cs && parseInline(text.slice(cs, X.le), cs).some(t => t.kind === "em" && t.s === pos);
    }
    /* A mark typed or pasted on a line pairs with the first partner it finds, and that may be a formatted run's own
       mark: "____" against "__bold__" swallows it, and the star of "2 * 3" takes the one that opens "*six*" further
       along. True when putting `ins` at `at` would leave formatted text with fewer formats, or bring a run's marks out
       as text: it goes in as text then, and the run is written with its other mark. (Turning "*word*" into "**word**"
       by hand is neither.) */
    function losesFormat(was, now, at, n) {
      const by = new Map(), on = it => !!it.fm.b + !!it.fm.em + !!it.fm.del; let seen = -n; for (const it of now) if (!it.zero) { by.set(it.s, it); seen += it.text.length; }
      for (const it of was) if (!it.zero) seen -= it.text.length;
      return seen > 0 || was.some(it => { const sp = it.zero ? "" : canonSpec(it.st); if (it.zero || !on(it) && !sp) return false; const x = by.get(it.s < at ? it.s : it.s + n); if (!x && !on(it) && /^[*_~`]$/.test(it.text)) return false;   /* the "**" of a bold being typed in coloured text: it became the mark it was meant as (2.0.3) */ return !x || on(x) < on(it) || canonSpec(x.st) !== sp; });
    }
    function stealsMark(a, b, ins) {
      const L1 = inlineLine(a), L2 = inlineLine(b), c1 = L1.ls + L1.mlen, c2 = L2.ls + L2.mlen; if (L1.plain || L2.plain || a < c1 || b < c2 || /\n/.test(ins)) return false;
      const l = text.slice(c1, a), r = text.slice(b, L2.le); if (!["_", "*", "~"].some(c => ins.indexOf(c) >= 0 && (l + r).indexOf(c) >= 0)) return false;
      const was = lineModel(text.slice(c1, L1.le), 0).filter(it => it.s + it.text.length <= a - c1);   // what stays, at its place in the new line
      for (const it of lineModel(text.slice(c2, L2.le), 0)) if (it.s >= b - c2) was.push(Object.assign({}, it, { s: it.s - (b - c2) + l.length }));
      return losesFormat(was, lineModel(l + ins + r, 0), l.length, ins.length);
    }
    // the caret's own emptied @{s:…}@{/s} (styleSweep spares it): the typing format remembers the
    // colour now, so nothing invisible has to stay behind in the document to hold it
    function dropEmptySpanAt(car) {
      for (;;) {
        const o = /@\{s:[^}]*\}$/.exec(text.slice(lineStart(car), car));
        if (!o || !text.startsWith("@{/s}", car)) return car;
        text = text.slice(0, car - o[0].length) + text.slice(car + 5); car -= o[0].length; render();
      }
    }
    // A word typed or pasted into the exact middle of "____" would leave "__word__", which reads as bold with its
    // underscores hidden. One more goes in front ("___word__"), and the blank stays on the page around its answer.
    function padBlank(at, ins) {
      const mid = acceptMd && ins && !/^[_*~`]|\n|_$/.test(ins) && text.slice(at - 2, at + 2) === "____" && text[at - 3] !== "_" && text[at + 2] !== "_";
      return mid && !inlineLine(at).plain ? "_" : "";
    }
    function edit(a, b, ins, caret, type) {
      if (sugPreview || readOnly) return;   // a preview or a read-only document takes no edit, whatever path asks
      const user = !!STY_USER_EDIT[type], isDel = (type === "del" || type === "cut") && !ins;
      if (user && a === b && ins) { const pad = padBlank(a, ins); if (pad) { ins = pad + ins; if (caret != null) caret += pad.length; } }
      let keep = null;          // the format of what this edit takes away (see firstFmtIn)
      let up = false, ck = null, olGone = 0;
      if (user && a === b && acceptMd) { const am = afterMarker(a); if (am !== a) { if (caret != null) caret += am - a; a = b = am; } }   // a caret parked before a hidden "# " / "- " means after it
      if (user && b > a) {
        if (acceptMd) {
          const a0 = a; if (type !== "nlsel") a = wholeCallout(a, b);
          const j = joinPrefix(a, headPos(a, b), ins); a = j.a; b = j.b; up = j.up; if (caret != null) caret += a - a0;
          // a numbered item joined to the line above leaves the list: the items under it close up
          const L2 = inlineLine(b); if (isDel && L2.type === "ol" && b <= L2.ls + L2.mlen && a < L2.ls && !up) olGone = parseInt(text.slice(L2.ls), 10) || 0;
          if (up) { const L1 = inlineLine(a); if (L1.type === "ol") olGone = parseInt(text.slice(L1.ls), 10) || 0; }
        }
        ck = cmtKeep(up ? lineStart(a) : a, b);
        if (acceptMd && (isDel || type === "type" || type === "rep")) keep = firstFmtIn(a, b);   // with raw marks shown they are text, edited as text
      }
      pendInline = null;   // any real edit disarms an armed format; the end of this function may arm one
      // 1.25.2: a user's ranged edit never takes half a style span — the surviving partner's marker
      // is kept (styleKeep). Programmatic rewrites (block, list, table, chip, the "nl" rewrites; find-replace never calls edit()) write
      // their own markup and are left alone. Kept markers follow the inserted text, so typing over
      // a selection that starts in a coloured run stays coloured; an insert with newlines inside a
      // run closes and reopens it at each line break (styleSplice).
      if ((type === "paste" || type === "drop") && ins) ins = styleStripOrphans(ins);
      let insEff = ins, lead = 0, mg = null;
      if (up && text.slice(b, curLineRange(b)[1]) !== "") keep = null;   // the caret is on the next line's own text now, in its format
      if (up) mg = takeLines(a, b, ck);
      else if (user && acceptMd) { const star = starTrap(a, b, ins) || (ins.indexOf("\n> ") >= 0 && !!calloutAt(a)) || ((b > a || type === "paste" || type === "drop") && stealsMark(a, b, ins)); if (star || b > a || ins.indexOf("\n") >= 0) { const sm = snapMarks(a, b); mg = mergeCut(sm[0], sm[1], ins, type, keep, ck, star); } }
      if (!mg && (b > a || ins.indexOf("\n") >= 0) && user) { const k = styleSplice(text, a, b, ins); a = k.a; b = k.b; insEff = k.ins; lead = k.lead; }
      if (!mg && ck) { const nl = insEff.indexOf("\n"); if (nl >= 0 && ck.close) { insEff = insEff.slice(0, nl) + ck.close + insEff.slice(nl) + ck.open; lead += ck.close.length; } else insEff += ck.close + ck.open; }
      // any ranged replace treats hidden emphasis-marker pairs as units (never orphans one)
      let extra = null;
      if (!mg && acceptMd && b > a) { const bal = balanceEmphasis(a, b); a = bal.a; b = bal.b; extra = bal.extra; }
      // was the delete's line a heading BEFORE the splice? (see dropEmptiedHeading)
      const headAt = ((type === "del" || type === "cut") && !ins && headingLineAt(lineStart(a))) ? lineStart(a) : -1;
      snapshot(type);
      let removedBefore = 0;
      if (mg) { text = text.slice(0, mg.from) + mg.body + text.slice(mg.to); caret = mg.car; }
      else if (extra && extra.length) {
        const segs = extra.map(sg => [sg[0], sg[1], false]).concat([[a, b, true]]).sort((x, y) => y[0] - x[0]);
        for (const sg of segs) {
          if (sg[2]) text = text.slice(0, a) + insEff + text.slice(b);
          else { text = text.slice(0, sg[0]) + text.slice(sg[1]); if (sg[1] <= a) removedBefore += sg[1] - sg[0]; }
        }
      } else {
        text = text.slice(0, a) + insEff + text.slice(b);
      }
      if (findOpenState) findAnchor = rebasePos(findAnchor, a, b - a, insEff.length);
      let metaAt = -1, metaLen = 0;
      if (ck && ck.meta.length) { const sp = metaInsertSplice(mg ? mg.car : a, ck.meta.join("\n")); if (!sp.ord) { metaAt = sp.at; metaLen = sp.ins.length; } text = text.slice(0, sp.at) + sp.ins + text.slice(sp.at); }
      if (olGone) closeUpOl(lineStart(mg ? mg.car : a), olGone, up);
      render();
      let car = (caret == null ? a + ins.length : caret);
      if (lead && car >= a) car += lead;
      car -= removedBefore;
      if (metaAt >= 0 && car >= metaAt) car += metaLen;
      if (isDel) car = dropEmptySpanAt(sweepStyleAt(car));   // first: may empty a ** pair
      if ((type === "del" || type === "cut") && !ins) car = sweepEmptyEmph(car);
      if (ck && ck.ids.size && commentsEnabled) { car = tidyCmtAnchors(car, ck.ids, !isDel); if (!isDel) car = sweepOrphanCmt(car, ck.ids); }
      if ((type === "del" || type === "cut") && !ins && commentsEnabled) car = sweepOrphanCmt(car);
      if ((type === "del" || type === "cut") && !ins) car = sweepOrphanSug(car);
      if (acceptMd && user) car = afterMarker(car);   // never in front of a hidden "> " / "- "
      if (headAt >= 0) { const t0 = text; car = dropEmptiedHeading(car); if (text !== t0) keep = null; }   // body text again, plain
      setCaret(Math.max(0, Math.min(car, text.length)));
      if (user && selA !== car && onHidden(car) && !/^\s*%%/.test(text.slice(lineStart(car)))) noteAt = { seen: selA, raw: car };
      if (keep && !ambientAt(selA).fm.code) {
        if (isDel) pendSet(selA, keep);   // the format of what was deleted stays ready for what is typed next
        else formatBefore(Array.from(ins).length, keep, true);   // typing over a selection takes its first character's format
      }
      onInput();
      syncMenu();
    }
    // 1.25.2: after a delete, the caret's line drops orphan style markers and emptied spans
    // (styleSweep; the caret's own empty span stays so typing keeps its colour). Same undo step.
    function sweepStyleAt(car) {
      const r = styleSweep(text, car, car, car);
      if (r.text === text) return car;
      text = r.text;
      if (findOpenState) findAnchor = Math.min(findAnchor, text.length);
      render();
      return r.car;
    }

    function headingLineAt(ls) {
      if (!acceptMd) return false;
      let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
      if (classify(text.slice(ls, le), ls, le).type !== "h") return false;
      const lines = text.split("\n"), hid = hiddenSourceLines(lines), li = text.slice(0, ls).split("\n").length - 1;
      return !hid[li] && !fenceLines(lines, hid)[li];
    }
    function dropEmptiedHeading(car) {
      const ls = lineStart(car);
      if (!headingLineAt(ls)) return car;
      let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
      const b = classify(text.slice(ls, le), ls, le);
      // "shows nothing" = the body less comment anchors and style markers (1.25.2), which render as nothing
      if (b.raw.slice(b.mlen).replace(CMARK_G_RE, "").replace(STY_G_RE, "").trim() !== "") return car;
      text = text.slice(0, ls) + text.slice(ls + b.mlen);
      if (findOpenState) findAnchor = rebasePos(findAnchor, ls, b.mlen, 0);
      render();
      return car > ls + b.mlen ? car - b.mlen : ls;
    }
    function restore(stack, other) {
      if (!stack.length) return;
      other.push({ text, selA, selB });
      const st = stack.pop();
      pendInline = null;
      text = st.text; render(); setCaret(st.selA, st.selB); lastType = null; onInput();
      closeMenu();
    }
    // Undo/redo route through these so a collab binding can swap in a CRDT-aware history
    // (Y.UndoManager, local-edits-only) without the editor knowing. extUndo/extRedo null ⇒
    // the built-in stacks run, identical to before. Used by keydown, beforeinput, and cmd().
    function doUndo() { pendInline = null; cellPend = null; if (extUndo) extUndo(); else restore(undo, redo); }
    function doRedo() { pendInline = null; cellPend = null; if (extRedo) extRedo(); else restore(redo, undo); }

    // Rebase an absolute offset across a remote splice (the standard CRDT caret rule).
    function rebasePos(pos, index, deleteLen, insLen) {
      if (pos <= index) return pos;                       // before the edit — unmoved
      if (pos >= index + deleteLen) return pos + insLen - deleteLen;   // after — shifted
      return index + insLen;                              // inside the deleted span — clamp to insert end
    }
    // Apply ONE remote edit {index, deleteLen, insert}. Mutates text, rebases the caret,
    // re-renders, restores the caret (only if WE hold focus, so it never steals selection
    // from a peer editing in the same page), and fires NEITHER onInput NOR onChange (no echo).
    function applyRemote(index, deleteLen, insert) {
      index = Math.max(0, Math.min(index | 0, text.length));
      deleteLen = Math.max(0, Math.min(deleteLen | 0, text.length - index));
      insert = insert == null ? "" : String(insert);
      if (!deleteLen && !insert) return;
      dropChipOffer();   // 1.25.0: a collaborator's edit moves the offsets the paste offer holds
      remoteApplying = true;
      try {
        text = text.slice(0, index) + insert + text.slice(index + deleteLen);
        selA = rebasePos(selA, index, deleteLen, insert.length);
        selB = rebasePos(selB, index, deleteLen, insert.length);
        if (pendInline) pendInline.at = rebasePos(pendInline.at, index, deleteLen, insert.length);
        findAnchor = rebasePos(findAnchor, index, deleteLen, insert.length);   // the current find match rides the edit
        if (pickRange) { pickRange.a = rebasePos(pickRange.a, index, deleteLen, insert.length); pickRange.b = rebasePos(pickRange.b, index, deleteLen, insert.length); }
        if (cmtPending) { cmtPending[0] = rebasePos(cmtPending[0], index, deleteLen, insert.length); cmtPending[1] = rebasePos(cmtPending[1], index, deleteLen, insert.length); }
        const focused = (document.activeElement === surface);
        render();
        if (focused) setCaret(selA, selB);   // keep our live caret put; render already reveals at selA/selB
        if (pickRange) markPending(pickRange.a, pickRange.b);   // render replaced the shaded nodes
      } finally {
        remoteApplying = false;
      }
    }
    // Several remote splices (one Yjs update's delta, in order — each index is in the text as
    // left by the ops before it) with ONE render. A peer's Replace All arrives as one update of
    // N ops; rendering per op made every peer rebuild the document N times.
    function applyRemoteBatch(ops) {
      if (!ops || !ops.length) return;
      dropChipOffer();
      remoteApplying = true;
      try {
        let any = false;
        for (const op of ops) {
          const index = Math.max(0, Math.min((op && op.index) | 0, text.length));
          const deleteLen = Math.max(0, Math.min((op && op.deleteLen) | 0, text.length - index));
          const insert = (op && op.insert != null) ? String(op.insert) : "";
          if (!deleteLen && !insert) continue;
          text = text.slice(0, index) + insert + text.slice(index + deleteLen);
          selA = rebasePos(selA, index, deleteLen, insert.length);
          selB = rebasePos(selB, index, deleteLen, insert.length);
          if (pendInline) pendInline.at = rebasePos(pendInline.at, index, deleteLen, insert.length);
          findAnchor = rebasePos(findAnchor, index, deleteLen, insert.length);
          if (pickRange) { pickRange.a = rebasePos(pickRange.a, index, deleteLen, insert.length); pickRange.b = rebasePos(pickRange.b, index, deleteLen, insert.length); }
          if (cmtPending) { cmtPending[0] = rebasePos(cmtPending[0], index, deleteLen, insert.length); cmtPending[1] = rebasePos(cmtPending[1], index, deleteLen, insert.length); }
          any = true;
        }
        if (!any) return;
        const focused = (document.activeElement === surface);
        render();
        if (focused) setCaret(selA, selB);
        if (pickRange) markPending(pickRange.a, pickRange.b);
      } finally {
        remoteApplying = false;
      }
    }
    // Remote-cursor overlay. setRemoteCarets([]) tears the layer's contents down (zero cost);
    // a non-empty list lazily builds an absolutely-positioned layer over the surface.
    function ensureCaretLayer() {
      if (caretLayer) return caretLayer;
      caretLayer = document.createElement("div");
      caretLayer.className = "mde-remote-layer";
      caretLayer.setAttribute("contenteditable", "false");
      caretLayer.setAttribute("aria-hidden", "true");

      const layerHost = (surface.parentNode && surface.parentNode.nodeType === 1) ? surface.parentNode : surface;
      if (layerHost !== surface && getComputedStyle(layerHost).position === "static") layerHost.style.position = "relative";
      layerHost.appendChild(caretLayer);
      surface.addEventListener("scroll", positionRemoteCarets, { passive: true });
      if (scrollParent && scrollParent !== surface) scrollParent.addEventListener("scroll", positionRemoteCarets, { passive: true });
      window.addEventListener("resize", positionRemoteCarets);
      return caretLayer;
    }
    function rectForOffset(off) {
      const dom = offsetToDom(off);
      const r = document.createRange();
      try { r.setStart(dom.node, dom.offset); } catch (_) { return null; }
      r.collapse(true);
      const rects = r.getClientRects();
      const rect = (rects && rects.length) ? rects[rects.length - 1] : r.getBoundingClientRect();
      return (rect && (rect.height || rect.width || rect.top)) ? rect : null;
    }
    function positionRemoteCarets() {
      if (!caretLayer || !surface.isConnected) return;
      // overlay the surface's border box (sibling ⇒ shared offsetParent ⇒ matching offset coords)
      caretLayer.style.left = surface.offsetLeft + "px";
      caretLayer.style.top = surface.offsetTop + "px";
      caretLayer.style.width = surface.offsetWidth + "px";
      caretLayer.style.height = surface.offsetHeight + "px";
      caretLayer.textContent = "";
      if (!remoteCarets.length) return;
      const sb = surface.getBoundingClientRect();
      for (const c of remoteCarets) {
        if (!c) continue;
        const color = peerColor(c.color) || "var(--mde-green)";
        const a = Math.max(0, Math.min(+c.a || 0, text.length));
        const b = (c.b == null) ? a : Math.max(0, Math.min(+c.b || 0, text.length));
        const lo = Math.min(a, b), hi = Math.max(a, b);
        if (hi > lo) {   // colored selection highlight, one box per client rect (per visual line)
          const r = document.createRange();
          const pa = offsetToDom(lo), pb = offsetToDom(hi);
          try { r.setStart(pa.node, pa.offset); r.setEnd(pb.node, pb.offset); } catch (_) {}
          const rects = r.getClientRects();
          for (let i = 0; i < rects.length; i++) {
            const rc = rects[i]; if (!rc.width && !rc.height) continue;
            const sel = document.createElement("div");
            sel.className = "mde-remote-sel";
            sel.style.left = (rc.left - sb.left) + "px"; sel.style.top = (rc.top - sb.top) + "px";
            sel.style.width = rc.width + "px"; sel.style.height = rc.height + "px";
            sel.style.background = color;
            caretLayer.appendChild(sel);
          }
        }
        const cr = rectForOffset(b);   // 2px caret bar at the focus end
        if (cr) {
          const bar = document.createElement("div");
          bar.className = "mde-remote-caret";
          bar.style.left = (cr.left - sb.left) + "px"; bar.style.top = (cr.top - sb.top) + "px";
          bar.style.height = (cr.height || 18) + "px"; bar.style.background = color;
          caretLayer.appendChild(bar);
          if (c.name) {   // small name label riding just above the caret
            const lab = document.createElement("div");
            lab.className = "mde-remote-label"; lab.textContent = c.name;
            lab.style.left = (cr.left - sb.left) + "px"; lab.style.top = (cr.top - sb.top) + "px";
            lab.style.background = color;
            caretLayer.appendChild(lab);
          }
        }
      }
    }
    function setRemoteCarets(list) {
      remoteCarets = Array.isArray(list) ? list.filter(c => c && c.a != null) : [];
      if (!remoteCarets.length) { if (caretLayer) caretLayer.textContent = ""; return; }
      ensureCaretLayer();
      positionRemoteCarets();
    }

    /* ----- word / grapheme boundaries ----- */
    function prevG(a) {
      if (a >= 2) { const lo = text.charCodeAt(a - 1), hi = text.charCodeAt(a - 2); if (lo >= 0xDC00 && lo <= 0xDFFF && hi >= 0xD800 && hi <= 0xDBFF) return a - 2; }
      return a - 1;
    }
    function nextG(a) {
      const hi = text.charCodeAt(a); if (hi >= 0xD800 && hi <= 0xDBFF && a + 2 <= text.length) return a + 2;
      return a + 1;
    }
    function wordLeft(a) { let i = a; while (i > 0 && /\s/.test(text[i - 1])) i--; while (i > 0 && !/\s/.test(text[i - 1])) i--; return i; }
    function wordRight(a) { let i = a, n = text.length; while (i < n && /\s/.test(text[i])) i++; while (i < n && !/\s/.test(text[i])) i++; return i; }
    // offset 0 is spelled out: lastIndexOf reads a negative start as 0, so with a blank first line
    // lineStart(0) said 1, a command there acted on line two, and prevOlLineStart never ended (a frozen tab)
    function lineStart(a) { return a <= 0 ? 0 : text.lastIndexOf("\n", a - 1) + 1; }
    function atomicBefore(pos) { for (const lf of leaves) if (lf.atomic && lf.s + lf.len === pos) return lf; return null; }
    function atomicAfter(pos) { for (const lf of leaves) if (lf.atomic && lf.s === pos) return lf; return null; }

    // checklist: flip the [ ]/[x] inside a task line's hidden marker
    function toggleTask(s, mlen) {
      if (readOnly || sugPreview) return;   // belt-and-suspenders: the checkbox is also disabled at render
      const idx = text.indexOf("[", s);
      if (idx < 0 || idx >= s + mlen) return;
      const now = text[idx + 1];
      snapshot("task");
      text = text.slice(0, idx + 1) + (now === " " ? "x" : " ") + text.slice(idx + 2);
      render(); setCaret(selA, selB); onInput();
    }

    /* ----- smart lists: Enter continues a bullet/numbered/checklist item (next
       marker, numbers auto-increment); Enter on an EMPTY item exits the list.
       Returns true when it handled the keystroke, so the caller skips the plain newline. */
    // What marker should the line AFTER this list item carry? Split out of smartListEnter so
    // enterCollapsed can borrow the answer while still writing its own single splice (a
    // formatting split has to ride along in the SAME edit, or it lands as two undo steps).
    // Returns null (not a list), {empty} (Enter on an empty item ⇒ outdent/exit), or {prefix}.
    function listEnterSpec(ls, le) {
      const line = text.slice(ls, le);
      let m;
      if ((m = line.match(/^( *)([-*+])\s+\[(?: |x|X)\]\s+(.*)$/)))
        return m[3].trim() === "" ? { empty: true, lead: m[1], type: "ul" } : { prefix: m[1] + m[2] + " [ ] " };
      if ((m = line.match(/^( *)([-*+]\s+)(.*)$/)))
        return m[3].trim() === "" ? { empty: true, lead: m[1], type: "ul" } : { prefix: m[1] + m[2] };
      if ((m = line.match(/^( *)(\d+)\.(\s+)(.*)$/)))
        return m[4].trim() === "" ? { empty: true, lead: m[1], type: "ol" } : { prefix: m[1] + (parseInt(m[2], 10) + 1) + "." + m[3] };
      return null;
    }
    function smartListEnter(pos) {
      const ls = lineStart(pos);
      let le = text.indexOf("\n", pos); if (le < 0) le = text.length;
      const spec = listEnterSpec(ls, le);
      if (!spec) return false;
      if (spec.empty) return emptyListItem(ls, le, spec.lead, spec.type);
      const ins = "\n" + spec.prefix;
      edit(pos, pos, ins, pos + ins.length, "nl");
      if (spec.type !== "ul" && /^ *\d+\./.test(spec.prefix)) fixOlFollowers(pos + 1);   // the new item's line starts after the "\n"
      return true;
    }

    function isListNeutralLine(ln) { return ln.trim() === "" || /^\s*%%[^%]*%%\s*$/.test(ln) || /^\s*<!--.*-->\s*$/.test(ln); }
    // Nearest same-depth ordered item ABOVE `ls` within the same run (the run computeListMarkers
    // recognizes: neutral lines and deeper items don't break it; a same-or-shallower line does).
    // Returns its line start, or -1 when the run doesn't reach back to one.
    function prevOlLineStart(ls, depth) {
      let p = ls;
      while (p > 0) {
        const ps = lineStart(p - 1);
        const ln = text.slice(ps, p - 1);
        if (isListNeutralLine(ln)) { p = ps; continue; }          // blank / hidden directive — keep looking back
        let mm;
        if ((mm = ln.match(/^( *)(\d+)\.\s+/))) {
          const d = Math.floor(mm[1].length / LIST_INDENT);
          if (d === depth) return ps;
          if (d < depth) return -1;                               // shallower ol — run doesn't reach back
          p = ps; continue;                                       // deeper ol — doesn't affect this depth
        }
        if ((mm = ln.match(/^( *)([-*+])\s+/))) {
          if (Math.floor(mm[1].length / LIST_INDENT) <= depth) return -1;   // same/shallower bullet — run broken
          p = ps; continue;                                                 // deeper bullet — doesn't affect this depth
        }
        return -1;                                                  // plain non-list line — run doesn't reach back
      }
      return -1;
    }
    function nextOlDigit(ls, depth) {
      const p = prevOlLineStart(ls, depth);
      return p < 0 ? 1 : parseInt(text.slice(p).match(/^ *(\d+)\./)[1], 10) + 1;
    }

    function renumberOlFollowers(ls) {
      let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
      const m = text.slice(ls, le).match(/^( *)(\d+)\.\s+/); if (!m) return false;
      const depth = Math.floor(m[1].length / LIST_INDENT);
      let count = parseInt(m[2], 10), changed = false, end = le;
      while (end < text.length) {
        const ns = end + 1; let ne = text.indexOf("\n", ns); if (ne < 0) ne = text.length;
        const ln = text.slice(ns, ne);
        if (isListNeutralLine(ln)) { end = ne; continue; }
        const mb = ln.match(/^( *)([-*+])\s+/), mo = ln.match(/^( *)(\d+)(\.\s+)(.*)$/);
        if (mb) { if (Math.floor(mb[1].length / LIST_INDENT) <= depth) break; end = ne; continue; }
        if (!mo) break;
        const d = Math.floor(mo[1].length / LIST_INDENT);
        if (d < depth) break;
        if (d > depth) { end = ne; continue; }
        count++;
        if (parseInt(mo[2], 10) !== count) { const repl = mo[1] + count + mo[3] + mo[4]; text = text.slice(0, ns) + repl + text.slice(ne); ne = ns + repl.length; changed = true; }
        end = ne;
      }
      return changed;
    }
    // An ordered item numbered `n` just left the run around line `ls` (joined into it, or taken out of the
    // list): when the next item still counts on from it, it closes up. Text only; the caller renders.
    function closeUpOl(ls, n, incl) {
      let p = incl ? ls : text.indexOf("\n", ls) + 1; if (!incl && !p) return;
      while (p < text.length) {
        const le = curLineRange(p)[1], ln = text.slice(p, le), m = /^( *)(\d+)\.\s/.exec(ln);
        if (!m && isListNeutralLine(ln) && le < text.length) { p = le + 1; continue; }
        if (!m || +m[2] !== n + 1) return;
        const d = nextOlDigit(p, Math.floor(m[1].length / LIST_INDENT));
        if (d !== +m[2]) { text = text.slice(0, p) + m[1] + d + text.slice(p + m[1].length + m[2].length); renumberOlFollowers(p); }
        return;
      }
    }
    // Post-step for the structural list edits above: fix the followers of the run at `ls` (and of
    // the run an item just LEFT — `prevLs`, the previous same-depth item — when given), then
    // re-render inside the SAME undo step (no new snapshot) with the caret where edit() left it.
    // Every renumbered line sits AFTER the caret's line, so selA/selB need no adjustment.
    function fixOlFollowers(ls, prevLs) {
      let changed = renumberOlFollowers(ls);
      if (prevLs != null && prevLs >= 0) changed = renumberOlFollowers(prevLs) || changed;
      if (changed) { render(); setCaret(selA, selB); onInput(); }
    }
    // Word-style per-paragraph first-line indent: Tab/Shift+Tab at the very start of a plain
    // paragraph steps its hidden %%ind:N%% line (see IND_LINE_RE above) instead of the
    // document-wide default. Reads the (possibly absent) meta line directly above `ls`.
    function paraIndentLevel(ls) {
      if (ls === 0) return { level: 0, fmt: paraFmtOf(""), metaStart: -1, metaEnd: -1 };
      const prevStart = lineStart(ls - 1), prevLine = text.slice(prevStart, ls - 1);
      if (!IND_LINE_RE.test(prevLine)) return { level: 0, fmt: paraFmtOf(""), metaStart: -1, metaEnd: -1 };
      const fmt = paraFmtOf(prevLine);
      return { level: fmt.h || fmt.f, fmt, metaStart: prevStart, metaEnd: ls };
    }
    // Rewrite (insert / replace / drop) the format line above the line at `ls` so it says `fm`.
    // Mutates `text` only — the caller owns snapshot/render. Returns [position, length delta].
    function writeParaFmt(ls, fm) {
      const cur = paraIndentLevel(ls), line = paraFmtLine(fm), repl = line ? line + "\n" : "";
      const s = cur.metaStart >= 0 ? cur.metaStart : ls, e = cur.metaStart >= 0 ? cur.metaEnd : ls;
      text = text.slice(0, s) + repl + text.slice(e);
      return [s, repl.length - (e - s)];
    }
    // Tab/Shift+Tab at a paragraph's start (and the indent/outdent commands): step whichever
    // special indent the paragraph carries — hanging if it has one, else first-line — and keep
    // its alignment.
    function adjustParaIndent(ls, delta) { return keepPend(() => adjustParaIndent0(ls, delta)); }
    function adjustParaIndent0(ls, delta) {
      const cur = paraIndentLevel(ls), fm = Object.assign({}, cur.fmt);
      const next = Math.max(0, Math.min(6, cur.level + delta));
      if (next === cur.level) return;
      if (fm.h) fm.h = next; else fm.f = next;
      snapshot("block");
      const [s, d] = writeParaFmt(ls, fm);
      render(); setCaret(s + (ls - s) + d); onInput();
    }
    // Lines a paragraph format can apply to, across the selection (or the caret's line): plain
    // paragraphs, headings, quotes and blank lines for alignment; plain paragraphs (and blank
    // lines, so the next thing typed there inherits it) for indents. Never lists, table rows,
    // fenced code, rules or hidden lines.
    function paraFmtTargets(forIndent) {
      const c = readSel() || [selA, selB];
      const lines = text.split("\n"), hidden = hiddenSourceLines(lines), fences = fenceLines(lines, hidden);
      const starts = []; for (let k = 0, o = 0; k < lines.length; o += lines[k].length + 1, k++) starts.push(o);
      const lineOf = off => { let k = 0; while (k + 1 < lines.length && starts[k + 1] <= off) k++; return k; };
      const L0 = lineOf(c[0]); let L1 = lineOf(c[1]);
      if (L1 > L0 && starts[L1] === c[1]) L1--;
      const out = [];
      for (let k = L0; k <= L1; k++) {
        if (hidden[k] || fences[k] || isRow(lines[k]) || /^\s*%%[\w-]+:.*%%\s*$/.test(lines[k])) continue;
        const t = classify(lines[k], starts[k], starts[k] + lines[k].length).type;
        if (t === "p" || t === "blank" || (!forIndent && (t === "h" || t === "bq"))) out.push(starts[k]);
      }
      return { sel: c, starts: out };
    }
    // Apply `patch` ({a} and/or {f,h}) to every target line in one undo step, keeping the
    // selection on the same characters.
    function setParaFmt(patch) { return keepPend(() => setParaFmt0(patch)); }
    function setParaFmt0(patch) {
      if (readOnly || cellBlock("Alignment and indents")) return false;
      const forIndent = ("f" in patch) || ("h" in patch);
      const { sel, starts } = paraFmtTargets(forIndent);
      if (!starts.length) { toast(forIndent ? "Indents apply to paragraphs" : "Alignment applies to paragraphs and headings"); return false; }
      const before = text;
      let a = sel[0], b = sel[1], snapped = false;
      for (let k = starts.length - 1; k >= 0; k--) {   // bottom-up, so earlier offsets stay valid
        const ls = starts[k], fm = Object.assign({}, paraIndentLevel(ls).fmt, patch);
        if (fm.h) fm.f = 0;
        if (paraFmtLine(fm) === paraFmtLine(paraIndentLevel(ls).fmt)) continue;
        if (!snapped) { snapshot("block"); snapped = true; }
        const [s, d] = writeParaFmt(ls, fm);
        if (s <= a) a += d;
        if (s <= b) b += d;
      }
      if (text === before) return true;
      render(); setCaret(a, b); onInput();
      return true;
    }
    function curParaFmt() {
      const c = readSel() || [selA, selB];
      return paraIndentLevel(curLineRange(c[0])[0]).fmt;
    }
    // Enter on an EMPTY list item: outdent one level if nested, else exit the list (Docs/Word).
    function emptyListItem(ls, le, lead, type) {
      if (lead.length >= LIST_INDENT) {
        const depth = Math.floor((lead.length - LIST_INDENT) / LIST_INDENT);
        const marker = type === "ol" ? (nextOlDigit(ls, depth) + ". ") : "- ";
        const repl = lead.slice(LIST_INDENT) + marker;
        edit(ls, le, repl, ls + repl.length, "nl");
        if (type === "ol") fixOlFollowers(ls);   // it joined the shallower run — keep that run's digits consecutive
      } else {
        edit(ls, le, "", ls, "nl");
      }
      return true;
    }

    // Every inline run a newline at `p` would cut in half, outermost first. Read from a FRESH
    // parse of the caret's line rather than emphTokens(), because style spans (@{s:…}…@{/s}) are
    // deliberately absent from `toks` — they never reveal as raw syntax — yet they split exactly
    // like emphasis does. One shape fits all of them: [s,is) opens, [ie,e) closes.
    function inlineRuns(ls, le, mlen) {
      const out = [];
      if (!acceptMd) return out;
      (function walk(content, base) {
        for (const t of parseInline(content, base)) {
          if (t.kind === "style") { out.push({ s: t.s, is: t.openEnd, ie: t.closeStart, e: t.e }); walk(t.inner, t.openEnd); }
          else if (t.kind === "code") out.push({ s: t.s, is: t.s + 1, ie: t.e - 1, e: t.e });
          else if (t.kind === "link") out.push({ s: t.s, is: t.s + 1, ie: t.s + 1 + t.ltext.length, e: t.e });
          else if (t.kind === "strong" || t.kind === "em" || t.kind === "del") {
            const m = t.mark.length;
            out.push({ s: t.s, is: t.s + m, ie: t.e - m, e: t.e });
            walk(t.inner, t.s + m);
          }
        }
      })(text.slice(ls + mlen, le), ls + mlen);
      return out;
    }
    // A caret resting just AFTER an opening marker belongs before it; one resting just BEFORE a
    // closing marker belongs after it — so the whole run travels to one side of the split.
    // (skipMarksRight did the second half and the OPPOSITE of the first: at t.s it hopped INTO
    // the run, which is how `**bold** rest` became `**` / `bold** rest`.) Terminates: a left hop
    // lands on some run's `s` and a right hop on some `e`, and non-overlapping/properly-nested
    // runs can never have one run's `s` equal another's `ie` — the guard is belt-and-braces.
    function enterSplitPos(p, runs) {
      for (let g = 0; g < 64; g++) {
        let moved = false, m;
        // the end of a comment stays with the text it ends, its start goes with the text it starts
        if ((m = /^@\{\/c:[a-z0-9]{4,}\}/.exec(text.slice(p, p + 40)))) { p += m[0].length; continue; }
        if ((m = /@\{c:[a-z0-9]{4,}\}$/.exec(text.slice(Math.max(0, p - 40), p)))) { p -= m[0].length; continue; }
        for (const t of runs) {
          // a comment's anchor at the run's edge is not text: "*it¦@{/c:x}*" is the end of the italics (2.0.0)
          if (t.ie < t.e && (t.ie === p || p > t.is && p < t.ie && /^(?:@\{\/?c:[a-z0-9]{4,}\})+$/.test(text.slice(p, t.ie)))) { p = t.e; moved = true; break; }
          if (t.s < t.is && (t.is === p || p > t.is && p < t.ie && /^(?:@\{\/?c:[a-z0-9]{4,}\})+$/.test(text.slice(t.is, p)))) { p = t.s; moved = true; break; }
        }
        if (!moved) break;
      }
      return p;
    }

    function calloutEnter(p, co) {
      const L = inlineLine(p), cs = L.ls + L.mlen, seen = lineModel(text.slice(cs, L.le), cs).filter(it => !it.zero), nextIn = () => { let k = co.k + 1; while (k <= co.last && co.hid[k]) k++; return k <= co.last ? k : -1; };
      if (co.k === co.first) {
        const n = nextIn(); if (n < 0 || seen.some(it => it.s >= p)) return false;
        const m = classify(co.lines[n], 0, co.lines[n].length).mlen; if (co.lines[n].slice(m) !== "" || n !== co.last) return false;
        setCaret(co.starts[n] + m); return true;
      }
      if (!seen.length && co.k === co.last) {
        const under = co.lines[co.k + 1]; if (under === "") { edit(L.ls, cs, "", L.ls, "nl"); setCaret(L.le - L.mlen + 1); } else edit(L.ls, cs, "\n", L.ls + 1, "nl");
        return true;
      }
      if (seen.length && !seen.some(it => it.s < p)) { const mk = quoteMark(L, true); edit(cs, cs, "\n" + mk, cs + 1 + mk.length, "nl"); return true; }   // at a line's start: an empty line opens above it
      return false;
    }
    // what the line after a quoted one starts with: the quote mark, and the list it goes on with
    function quoteMark(L, inBlock) { return L.li ? "> " + L.li[1] + (/\d/.test(L.li[2]) ? parseInt(L.li[2], 10) + 1 + "." : L.li[2]) + L.li[3] + (L.li[4] ? "[ ] " : "") : inBlock ? "> " : ""; }
    // an empty item ends the list: still in its block, or out of a plain quote (where Enter leaves the quote anyway)
    function quoteItemEnds(L) { if (!L.li || lineModel(text.slice(L.ls + L.mlen, L.le), 0).some(it => !it.zero)) return false; const from = calloutAt(L.ls) ? L.ls + L.q : L.ls; edit(from, L.ls + L.mlen, "", from, "nl"); return true; }
    function enterCollapsed(a) {
      const Lq = inlineLine(a), co = acceptMd ? calloutAt(a) : null; if (acceptMd && quoteItemEnds(Lq)) return; if (co && calloutEnter(Math.max(a, Lq.ls + Lq.mlen), co)) return;
      let ls = lineStart(a);
      let le = text.indexOf("\n", a); if (le < 0) le = text.length;
      const b0 = classify(text.slice(ls, le), ls, le);
      const p = enterSplitPos(a, inlineRuns(ls, le, b0.mlen || 0));
      // the hop can cross a line boundary in principle; re-derive rather than assume
      ls = lineStart(p); le = text.indexOf("\n", p); if (le < 0) le = text.length;
      const b = classify(text.slice(ls, le), ls, le);
      const cs = ls + (b.mlen || 0);                        // first CONTENT offset of the line
      const spec = listEnterSpec(ls, le);
      // A paragraph-format line (%%ind / %%pf, see IND_LINE_RE) belongs to THIS line: a newline
      // opened above the line goes above that format line too, or the format would slide onto
      // the new empty line and off the text it was set on.
      const pm = paraIndentLevel(ls), above = pm.metaStart >= 0 ? pm.metaStart : ls;
      if (p === ls) { edit(above, above, "\n", p + 1, "nl"); return; }   // before the marker: nothing to carry
      if (spec && spec.empty) { emptyListItem(ls, le, spec.lead, spec.type); return; }
      // rule 1 — at content start, with content to move: the block goes down intact
      if (!spec && acceptMd && p === cs && p < le && (b.type === "h" || b.type === "bq")) {
        edit(above, above, "\n", p + 1, "nl"); return;
      }
      // rule 2 — the marker the tail carries. Lists continue even at end-of-line (that IS the
      // smart-list feature); a heading/quote only carries over on a genuine mid-line split.
      const tailMark = spec ? spec.prefix : acceptMd && b.type === "bq" && quoteMark(b, co) ? quoteMark(b, co)
        : (acceptMd && p < le && (b.type === "h" || b.type === "bq")) ? text.slice(ls, ls + b.mlen)
        : "";
      // rule 3 — close the cut runs innermost-first, reopen them outermost-first, using the
      // document's OWN delimiters so `__b__` / `_i_` / `[t](url)` variants survive verbatim.
      const runs = inlineRuns(ls, le, b.mlen || 0).filter(t => t.is < p && p < t.ie)
        .sort((x, y) => x.s - y.s || y.e - x.e);
      let close = "", open = "";
      for (let i = runs.length - 1; i >= 0; i--) close += text.slice(runs[i].ie, runs[i].e);
      for (let i = 0; i < runs.length; i++) open += text.slice(runs[i].s, runs[i].is);

      let q = p, r = p;
      const inner = runs.length ? runs[runs.length - 1] : null;
      if (inner) {
        while (q > inner.is && /\s/.test(text[q - 1])) q--;
        while (r < inner.ie && /\s/.test(text[r])) r++;
        if (!text.slice(inner.is, q).trim() || !text.slice(r, inner.ie).trim()) { q = r = p; }
      }
      // the new line inherits the paragraph's alignment and indent (Docs/Word) when it is the
      // same kind of block: a paragraph's tail, or a heading split mid-line. A heading's
      // end-of-line Enter starts body text, which does not inherit a centered title.
      const carry = pm.metaStart >= 0 && (b.type === "p" || (b.type === "h" && tailMark)) ? paraFmtLine(pm.fmt) : "";
      const repl = close + text.slice(q, p) + "\n" + (carry ? carry + "\n" : "") + tailMark + text.slice(p, r) + open;
      // 2.0.0: the document's own delimiters can collide once they close somewhere new ("**a *b*" + "**"
      // is "***", which reads back as raw asterisks). When either half would not read back as the text it
      // holds, both are written from the flat model instead.
      if (runs.length && acceptMd) {
        const vis = its => its.map(it => it.zero ? "" : it.text).join(""), its = lineModel(text.slice(cs, le), cs);
        const L = its.filter(it => it.s < p), R = its.filter(it => it.s >= p);
        if (!its.some(it => it.atom && it.s < p && it.s + it.text.length > p) &&
            (vis(lineModel(text.slice(cs, q) + close + text.slice(q, p), 0)).trim() !== vis(L).trim() || vis(lineModel(text.slice(p, r) + open + text.slice(r, le), 0)).trim() !== vis(R).trim())) {
          const l = serializeModel(L), rr = serializeModel(R), head = l.text + "\n" + (carry ? carry + "\n" : "") + tailMark;
          const i = R.findIndex(it => !it.zero);
          edit(cs, le, head + rr.text, cs + head.length + (i >= 0 ? rr.pos[i] : 0), "nl");
          if (spec && spec.type !== "ul" && /^ *\d+\./.test(spec.prefix)) fixOlFollowers(cs + l.text.length + 1);
          return;
        }
      }
      // "* words*" at the head of the new line is an italic run that begins with a space, not a bullet (2.0.0)
      if (acceptMd && /^\s*\*\s/.test(text.slice(p, r) + open + text.slice(r, le))) {
        const R = lineModel(text.slice(cs, le), cs).filter(it => it.s >= p), v = R.find(it => !it.zero && !/^\s$/.test(it.text));
        if (v && v.fm && v.fm.em && v.text !== "*") {
          const ser = serializeModel(R), i = R.findIndex(it => !it.zero), head = close + text.slice(q, p) + "\n" + (carry ? carry + "\n" : "") + tailMark;
          edit(q, le, head + ser.text, q + head.length + (i >= 0 ? ser.pos[i] : 0), "nl"); return;
        }
      }
      edit(q, r, repl, q + repl.length, "nl");
      // an ordered item split this way continues its run exactly like smartListEnter does
      if (spec && spec.type !== "ul" && /^ *\d+\./.test(spec.prefix)) fixOlFollowers(q + close.length + (p - q) + 1);
    }

    /* ----- delete hardening around hidden lines + invisible comment anchors -----
       Three hazards, all fixed here (see the 1.2.0 hidden-line corruption class):
       (1) a collapsed backspace/forward-delete must HOP an invisible @{c:ID}/@{/c:ID}
           anchor marker (atomic leaf) and act on the char the user SEES — never delete
           the marker itself (that would silently kill a comment + orphan its partner);
       (2) a collapsed delete that crosses a line boundary into a hidden %%…%% line must
           JOIN the two nearest VISIBLE lines, floating the intact hidden line(s) below —
           merging a hidden line into visible text leaks/corrupts raw %% syntax;
       (3) a word-delete range must never partially cut a hidden line (its body has spaces
           wordLeft/Right happily stop inside), so clamp the range at hidden-line edges. */
    function isCmk(lf) { return lf && lf.el && lf.el.classList && lf.el.classList.contains("cmk"); }
    function skipCmtLeft(p)  { let moved = true; while (moved) { moved = false; for (const lf of leaves) if (isCmk(lf) && lf.s + lf.len === p) { p = lf.s; moved = true; break; } } return p; }
    function skipCmtRight(p) { let moved = true; while (moved) { moved = false; for (const lf of leaves) if (isCmk(lf) && lf.s === p) { p = lf.s + lf.len; moved = true; break; } } return p; }
    // 1.25.2: a style-span marker (@{s:…} / @{/s}) is hopped the same way. Before, a Backspace just
    // after a coloured run's end, or a Delete just before its start, removed the invisible marker
    // whole (an atomic leaf) and stranded its partner as raw "@{/s}" text.
    function isStyMk(lf) { return lf && lf.el && lf.el.classList && lf.el.classList.contains("stymk"); }
    function skipStyLeft(p)  { let moved = true; while (moved) { moved = false; for (const lf of leaves) if (isStyMk(lf) && lf.s + lf.len === p) { p = lf.s; moved = true; break; } } return p; }
    function skipStyRight(p) { let moved = true; while (moved) { moved = false; for (const lf of leaves) if (isStyMk(lf) && lf.s === p) { p = lf.s + lf.len; moved = true; break; } } return p; }
    // hop past hidden emphasis markers (acceptMd), comment anchors and style markers, until stable
    function hopHiddenLeft(p)  { let prev; do { prev = p; p = skipMarksLeft(p); p = skipCmtLeft(p); p = skipStyLeft(p); } while (p !== prev); return p; }
    function hopHiddenRight(p) { let prev; do { prev = p; p = skipMarksRight(p); p = skipCmtRight(p); p = skipStyRight(p); } while (p !== prev); return p; }
    function lineTable(lines) {
      const starts = []; { let o = 0; for (let k = 0; k < lines.length; k++) { starts.push(o); o += lines[k].length + 1; } }
      return { starts, at: pos => { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= pos) k++; return k; } };
    }
    // Two lines into one, `hi` after `lo`: → [text, caret offset at the seam]. As they are, unless the marks
    // at the seam would read back differently once they touch; then from the flat model (2.0.0).
    function glueLines(lo, hi) {
      const m = classify(lo, 0, lo.length).mlen || 0, seen = its => its.map(it => it.zero ? "" : it.text).join("");
      const A = lineModel(lo.slice(m), 0), B = lineModel(hi, 0);
      if (!acceptMd || !lo || !hi || seen(lineModel(lo.slice(m) + hi, 0)) === seen(A) + seen(B)) return [lo + hi, lo.length];
      const ser = serializeModel(A.concat(B)), i = A.length - 1;
      return [lo.slice(0, m) + ser.text, m + (i >= 0 ? ser.pos[i] + A[i].text.length : 0)];
    }
    // dir<0 backspace at a visible line START, dir>0 forward-delete at a visible line END:
    // merge the two nearest VISIBLE lines, keeping any hidden line(s) between them intact.
    function joinAcrossHidden(p, dir) {
      const lines = text.split("\n"); const hidden = hiddenSourceLines(lines);
      const { starts, at } = lineTable(lines);
      if (dir < 0) {
        const L = at(p); if (starts[L] !== p || L === 0 || !hidden[L - 1]) return null;
        let P = L - 1; while (P >= 0 && hidden[P]) P--;
        if (P < 0) return null;
        // the absorbed line's own format line (directly above it) goes with it — floated below
        // the merge it would restyle the NEXT paragraph instead
        const mid = lines.slice(P + 1, L).filter((ln, k) => !(P + 1 + k === L - 1 && IND_LINE_RE.test(ln)));
        const g = glueLines(lines[P], lines[L]), out = lines.slice(0, P).concat([g[0]], mid, lines.slice(L + 1));
        return { text: out.join("\n"), caret: starts[P] + g[1] };
      } else {
        const L = at(p); const le = starts[L] + lines[L].length;
        if (p !== le || L >= lines.length - 1 || !hidden[L + 1]) return null;
        let N = L + 1; while (N < lines.length && hidden[N]) N++;
        if (N >= lines.length) return null;
        const mid = lines.slice(L + 1, N).filter((ln, k) => !(L + 1 + k === N - 1 && IND_LINE_RE.test(ln)));
        const nx = acceptMd && lines[L] !== "" ? lines[N].slice(classify(lines[N], 0, lines[N].length).mlen || 0) : lines[N];   // 2.0.0: its marker goes with the newline
        const g = glueLines(lines[L], nx), out = lines.slice(0, L).concat([g[0]], mid, lines.slice(N + 1));
        return { text: out.join("\n"), caret: starts[L] + g[1] };
      }
    }
    function hiddenAt(pos) { const lines = text.split("\n"); return !!hiddenSourceLines(lines)[lineTable(lines).at(pos)]; }
    function applyJoin(res) { snapshot("del"); text = res.text; render(); setCaret(res.caret); onInput(); }
    // clamp a word-delete so it never crosses INTO a hidden line (whose body has spaces)
    // 2.0.0: nor into a block marker. From inside a line it stops at the text's start; AT the text's
    // start it takes the marker whole ("- [ ] " used to go one bracket at a time, leaving "- [ ").
    function safeWordLeft(a) {
      const La = inlineLine(a), cs0 = La.ls + La.mlen;
      if (La.mlen && a === cs0) return La.ls;
      let p = wordLeft(a); if (La.mlen && a > cs0) p = Math.max(p, cs0);
      const lines = text.split("\n"); const hidden = hiddenSourceLines(lines);
      let off = 0; for (let k = 0; k < lines.length; k++) { const hs = off, he = off + lines[k].length; if (hidden[k] && he >= p && hs <= a) p = Math.max(p, Math.min(a, he + 1)); off = he + 1; }
      return chipSnap(p, -1);
    }
    function safeWordRight(b) {
      const Lb = inlineLine(b);
      let x = wordRight(b);
      if (b < Lb.le && !text.slice(b, Lb.le).trim()) x = Lb.le;   // only spaces left on this line: stop at its end
      else if (b === Lb.le && b < text.length) { const N = inlineLine(b + 1); if (N.mlen || N.ls === N.le) x = b + 1; }   // the newline (joinPrefix takes the marker)
      const lines = text.split("\n"); const hidden = hiddenSourceLines(lines);
      let off = 0; for (let k = 0; k < lines.length; k++) { const hs = off, he = off + lines[k].length; if (hidden[k] && he >= b && hs <= x) x = Math.min(x, Math.max(b, hs > 0 ? hs - 1 : 0)); off = he + 1; }
      return chipSnap(x, 1);
    }

    function chipSnap(p, dir) {
      const ls = lineStart(p); let le = text.indexOf("\n", p); if (le < 0) le = text.length;
      for (const sp of chipSpansOf(text.slice(ls, le))) { const a = ls + sp[0], b = ls + sp[1]; if (p > a && p < b) return dir < 0 ? a : b; }
      return p;
    }

    function softEdge(p, dir) {
      const s = document.getSelection();
      if (!s || !s.modify || !s.isCollapsed || !s.rangeCount || !surface.contains(s.anchorNode)) return null;
      const n = s.anchorNode, o = s.anchorOffset; let q = null;
      const was = suppress; suppress = true;
      try { s.modify("extend", dir < 0 ? "backward" : "forward", "lineboundary"); q = domToOffset(s.focusNode, s.focusOffset); }
      catch (_) { q = null; }
      finally { s.collapse(n, o); suppress = was; }
      if (q == null) return null;
      const L = inlineLine(p);
      q = Math.max(L.ls + L.mlen, Math.min(q, L.le));
      return dir < 0 ? Math.min(q, p) : Math.max(q, p);
    }
    // ⌘⌫ ("line"): back to the start of the line as drawn. Already there, it takes one character, as
    // every Mac text field does, so repeated presses keep climbing the paragraph. "para" is the whole
    // paragraph to the caret; ⌃K and friends are the mirror (delForward).
    function lineDelRange(p, mode, dir) {
      const L = inlineLine(p), cs = L.ls + L.mlen, soft = mode === "line" ? softEdge(p, dir) : null;
      const q = soft != null ? soft : dir < 0 ? Math.min(cs, p) : L.le;
      const lo = Math.min(p, q), hi = Math.max(p, q);
      const seen = L.plain ? hi > lo : lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s >= lo && it.s < hi);
      return seen ? [lo, hi] : null;
    }
    // Backspace / Delete against something that is not a line of text: a rule goes whole; a table or a
    // code block's fence is never glued to the paragraph beside it. true = handled.
    function joinIsland(sk, dir) {
      const lines = text.split("\n"), hidden = hiddenSourceLines(lines), { starts, at } = lineTable(lines);
      const cur = at(dir < 0 ? sk : sk); let k = cur + dir;
      while (k >= 0 && k < lines.length && hidden[k]) k += dir;   // the neighbour a reader sees
      if (k < 0 || k >= lines.length || lines[cur] === "") return false;   // an empty line simply goes
      const fences = fenceLines(lines, hidden), other = lines[k];
      if (!fences[k] && classify(other, 0, other.length).type === "hr") {
        if (dir < 0) edit(starts[k], starts[k + 1], "", sk - (starts[k + 1] - starts[k]), "island"); else edit(starts[k] - 1, starts[k] + other.length, "", sk, "island");
        return true;
      }
      const solid = i => !!fences[i] || isRow(lines[i]) || isColsLine(lines[i]);
      if (solid(k) === solid(cur) || lines[k] === "") return false;
      return true;
    }
    // Backspace at the start of a block's line. Its text joins the line above, as in any text box; at the title the
    // block comes apart into the plain lines it holds.
    function calloutBack(co, L, a) {
      const cs = L.ls + L.mlen; if (lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s < a)) return false;
      if (co.k === co.first) { recastCallouts([co], ""); return true; }
      let P = co.k - 1; while (co.hid[P]) P--;
      const mid = co.lines.slice(P + 1, co.k).filter((ln, i) => !(P + 1 + i === co.k - 1 && IND_LINE_RE.test(ln))), g = glueLines(co.lines[P], text.slice(cs, L.le));
      applyJoin({ text: co.lines.slice(0, P).concat([g[0]], mid, co.lines.slice(co.k + 1)).join("\n"), caret: co.starts[P] + g[1] }); return true;
    }
    function delBackward(a, mode) {
      if (mode === "line" || mode === "para") { const r = lineDelRange(a, mode, -1); if (r) { edit(r[0], r[1], "", r[0], "del"); return; } mode = "char"; }
      const sk = hopHiddenLeft(a);
      if (sk <= 0) return;
      if (acceptMd) {
        const L = inlineLine(a), cs = L.ls + L.mlen;   // right after a bullet inside a quote: the bullet goes, the quote stays
        if (L.li && !lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s < a)) { edit(L.ls + L.q, cs, "", L.ls + L.q, "block"); return; }
        const co = calloutAt(a); if (co && calloutBack(co, L, a)) return;
      }
      if (text[sk - 1] === "\n" && joinIsland(sk, -1)) return;
      if (text[sk - 1] === "\n") {
        const jn = joinAcrossHidden(sk, -1); if (jn) { applyJoin(jn); return; }
        // only hidden lines above (the document starts with them): gluing this line to one would put its
        // source on screen. The line's own indent / alignment goes, as Backspace does in Word; else nothing.
        const pm = paraIndentLevel(sk); if (pm.metaStart >= 0) { edit(pm.metaStart, sk, "", pm.metaStart, "block"); return; }
        if (hiddenAt(sk - 1)) return;
      }
      if (mode === "word") { let p = safeWordLeft(sk); if (p >= sk) p = prevG(sk); edit(p, sk, "", p, "del"); return; }
      const ch = atomicBefore(sk);
      if (ch) edit(ch.s, sk, "", ch.s, "del"); else { const p = prevG(sk); edit(p, sk, "", p, "del"); }
    }
    // forward: the typing format is the text to the LEFT, so nothing is armed unless the line is now empty
    function delForward(b, mode) {
      delForwardCore(b, mode);
      if (pendInline && selA === selB) { const L = inlineLine(selA); if (text.slice(L.ls + L.mlen, L.le) !== "") pendSet(selA, null); }
    }
    function delForwardCore(b, mode) {
      if (mode === "line" || mode === "para") { const r = lineDelRange(b, mode, 1); if (r) { edit(r[0], r[1], "", r[0], "del"); return; } mode = "char"; }
      const sk = hopHiddenRight(b);
      if (sk >= text.length) return;
      if (text[sk] === "\n" && joinIsland(sk, 1)) return;
      if (text[sk] === "\n") { const jn = joinAcrossHidden(sk, 1); if (jn) { applyJoin(jn); return; } if (hiddenAt(sk + 1)) return; }   // only hidden lines below
      if (mode === "word") { let x = safeWordRight(sk); if (x <= sk) x = nextG(sk); edit(sk, x, "", sk, "del"); return; }
      const ch = atomicAfter(sk);
      if (ch) edit(sk, ch.s + ch.len, "", sk, "del"); else { const x = nextG(sk); edit(sk, x, "", sk, "del"); }
    }

    function unwrapParagraphs() {
      if (readOnly) return 0;
      const lines = text.split("\n"), hidden = hiddenSourceLines(lines), fences = fenceLines(lines, hidden);
      const starts = []; for (let k = 0, o = 0; k < lines.length; o += lines[k].length + 1, k++) starts.push(o);
      const lineOf = off => { let k = 0; while (k + 1 < lines.length && starts[k + 1] <= off) k++; return k; };
      const whole = selA === selB;
      const L0 = whole ? 0 : lineOf(selA);
      let L1 = whole ? lines.length - 1 : lineOf(selB);
      // a selection ending AT a line start (Shift+Down, or a drag to the next line) does not own that line
      if (!whole && L1 > L0 && starts[L1] === selB) L1--;
      const BLOCK = /^\s*(#{1,6}\s|>|\||(-{3,}|\*{3,}|_{3,})\s*$|`{3,}|~{3,}|!\[)/;
      const LIST = /^\s*([-*+]|\d+[.)])\s+/;
      const kind = k => {
        const ln = lines[k];
        // any whole-line %%key:…%% directive (a table's %%cols:%% is not in hiddenSourceLines)
        if (hidden[k] || fences[k] || !ln.trim() || BLOCK.test(ln) || isRow(ln) || /^\s*%%[\w-]+:.*%%\s*$/.test(ln)) return "x";
        return LIST.test(ln) ? "li" : "p";
      };
      const out = []; let joined = 0;
      for (let k = L0; k <= L1; k++) {
        let cur = lines[k], ck = kind(k);
        while (ck !== "x" && k < L1) {
          const nk = kind(k + 1), nxt = lines[k + 1];
          const hardBreak = / {2,}$|\\$/.test(cur);
          // a list item only swallows an INDENTED continuation; a flush line is a new paragraph
          const ok = nk === "p" && !hardBreak && (ck === "p" || /^\s+\S/.test(nxt));
          if (!ok) break;
          cur = cur.replace(/\s+$/, "") + " " + nxt.trim();
          k++; joined++;
        }
        out.push(cur);
      }
      if (!joined) { toast(whole ? "No hard-wrapped paragraphs found" : "No hard-wrapped lines in the selection"); return 0; }
      const rs = starts[L0], re = starts[L1] + lines[L1].length, seg = out.join("\n");
      edit(rs, re, seg, rs + seg.length, "unwrap");
      toast("Joined " + joined + " wrapped line" + (joined === 1 ? "" : "s"));
      return joined;
    }

    /* ----- input handling (everything goes through here) ----- */
    // 1.23.3: { at, text } while the last keystroke was the space that turned "N." into a numbered
    // item; the very next Backspace there makes it literal text instead (see deleteContentBackward)
    let olAuto = null;
    let markRun = null;   // the row of one mark being typed: { d, n, src, at } = the line before it, and f, the format it stands in
    // Enter carries the typing format to the next line, as Word and Docs do: blue notes stay blue
    // from one paragraph to the next. A heading's next line is body text and starts plain.
    // the end of the last visible line above `ls` (never above `floor`), and the start of the next visible one below `p`
    function lineEndAbove(ls, floor) { let e = ls - 1; while (e > floor && hiddenAt(e) && lineStart(e) > floor) e = lineStart(e) - 1; return Math.max(e, floor); }
    function nextLineStart(p) { let q = curLineRange(p)[1] + 1; while (q < text.length && hiddenAt(q)) q = curLineRange(q)[1] + 1; return afterMarker(Math.min(q, text.length)); }
    // Lines whose shape IS the marker: a rule, a code fence's opening line, a table row.
    const isStructure = v => /^\s*(-{3,}|\*{3,})\s*$/.test(v) || FENCE_OPEN_RE.test(v) || isRow(v);
    // Typed in a carried or armed format they came out as "**---**": text, not a rule. When all a line shows
    // is one of those, it is written bare, and the format stays armed for what comes after.
    function bareStructure() {
      if (!acceptMd || selA !== selB) return;
      const L = inlineLine(selA), raw = text.slice(L.ls, L.le); if (L.plain || L.mlen || isStructure(raw)) return;
      const its = lineModel(raw, L.ls); if (its.some(it => !it.ch)) return;
      const v = its.map(it => it.text).join(""); if (v === raw || !isStructure(v)) return;
      const f = typingFormat(selA), n = its.reduce((q, it) => q + (it.s < selA ? it.text.length : 0), 0);
      putLine(L.ls, L.le, v, L.ls + n); pendSet(selA, f);
    }
    function enterCarry(p, enter) {
      const L0 = inlineLine(p), f = L0.type === "h" || FENCE_OPEN_RE.test(text.slice(L0.ls, L0.le)) || isRow(text.slice(L0.ls, L0.le)) ? null : carryFmt(typingFormat(p));
      enter(p);
      if (selA === selB) pendSet(selA, f && inlineLine(selA).type !== "h" ? f : null);
    }
    // Enter over a selection: the text goes, then the line breaks where it was, in one undo step. A
    // plain "\n" splice tore any bold or italic run it landed in and dropped the tail's bullet.
    function enterOver(a, b) {
      b = headPos(a, b);
      const depth = undo.length, L2 = inlineLine(b);
      if (acceptMd && a < L2.ls && !L2.plain && b <= L2.ls + L2.mlen) {   // (a triple-click, then Enter): the line's text goes, the next line stays put
        const e = lineEndAbove(L2.ls, a);
        if (e > a) edit(a, e, "", a, "del");
        setCaret(nextLineStart(selA)); return;
      }
      edit(a, b, "", a, "del");
      const L = inlineLine(selA), spec = listEnterSpec(L.ls, L.le);
      if (spec && spec.empty) {   // the whole item was selected: a fresh item below it, not an exit from the list
        const pre = text.slice(L.ls, L.le), om = /^( *)(\d+)(\.\s+)$/.exec(pre), ins = "\n" + (om ? om[1] + (+om[2] + 1) + om[3] : pre.replace(/\[[xX]\]/, "[ ]"));
        edit(L.le, L.le, ins, L.le + ins.length, "nl"); if (om) fixOlFollowers(L.le + 1);
      } else enterCarry(selA, enterCollapsed);
      if (!extUndo && undo.length > depth + 1) undo.length = depth + 1;
    }

    function autoBlock(d) {
      if (d !== " " || !acceptMd || readOnly || selA !== selB) return false;
      const at = selA, L = inlineLine(at), cs = L.ls + L.mlen;
      // "- " typed at the head of a plain quote line makes the line a bullet, as over any other block marker
      if (L.type === "bq" && L.li && !L.li[4] && !/\d/.test(L.li[2]) && at === cs && !L.plain && !suggestingOn() && !calloutAt(at)) { putLine(L.ls, L.le, L.li[0] + text.slice(cs, L.le), L.ls + L.li[0].length, true); onInput(); syncMenu(); return true; }
      if (L.plain || at <= cs || isRow(text.slice(L.ls, L.le))) return false;
      if (suggestingOn() && L.type !== "p") return false;   // swapping one block for another would be an untracked change
      const items = lineModel(text.slice(cs, L.le), cs);
      let v = "", n = 0, last = null;
      for (const it of items) {
        if (it.s >= at) break; if (it.zero) continue;
        if (it.atom && it.s + it.text.length > at && /^\[/.test(it.text)) {   // the line starts with a link: its label took the keys
          const lk = parseInline(it.text, 0)[0], k = at - it.s - 1;
          if (!lk || lk.kind !== "link" || k > lk.ltext.length) return false;
          v += lk.ltext.slice(0, k); it.text = "[" + lk.ltext.slice(k) + "](" + lk.url + ")"; break;
        }
        if (!it.ch || it.fm.code || v.length > 11) return false;
        v += it.text; last = it; n++;
      }
      const pfx = text.slice(L.ls, cs), lead = (/^ */.exec(pfx) || [""])[0], T = L.type, inBlock = T === "bq" && !!calloutAt(at);
      const ind = T === "p" ? (/^ */.exec(v) || [""])[0] : ""; if (ind) v = v.slice(ind.length);   // "  - " typed on a formatted line: a nested item
      let np = null, m;   // the line's new block marker (np === pfx: it already is one, the typed copy just goes)
      if (/^#{1,6} $/.test(v)) np = v;
      else if (v === "> ") np = T === "bq" ? pfx : v;
      else if (/^[-*+] $/.test(v)) np = T === "li" ? pfx : lead + v;
      else if (/^[-*+] \[[ xX]\] $/.test(v)) np = lead + v;
      else if (/^\[[ xX]\] $/.test(v)) np = T === "li" ? pfx + v : T === "task" ? pfx : null;
      else if ((m = /^(\d{1,9})\. $/.exec(v))) {
        const blk = blocks.find(b => b.s === L.ls);
        if (T === "p") np = v; else if (T === "li" || T === "task") np = lead + v;
        else if (T === "ol" && (m[1] === String(parseInt(pfx, 10)) || (blk && blk.el.dataset.marker === m[1] + "."))) np = pfx;
      }
      if (inBlock && v !== "> ") np = !L.call && /^([-*+]|\d{1,9}\.) $/.test(v) ? pfx.slice(0, L.q) + (L.li ? L.li[1] : "") + v : L.li && !L.li[4] && /^\[[ xX]\] $/.test(v) ? pfx + v : null;   // the line cannot leave its block, so only a list starts there
      if (np == null || (ind && !/^[-*+\d]/.test(np))) return false;
      np = ind + np;
      let left = n; const rest = items.filter(it => it.zero || left-- <= 0), ser = serializeModel(rest);
      const i = rest.findIndex(it => !it.zero), f = last ? carryFmt(last) : null;
      fireBeforeDiscreteOp();   // a collab undo handler groups by time: keep this apart from the keystrokes, so one ⌘Z undoes it alone
      lastType = null; snapshot("autofmt"); lastType = null;
      putLine(L.ls, L.le, np + ser.text, L.ls + np.length + (i >= 0 ? ser.pos[i] + (n || !rest[i].atom ? 0 : 1) : ser.text.length), true);
      if (suggestingOn()) setCaret(sweepOrphanSug(selA));
      if (m && T !== "ol") { const c = selA, t0 = text.length; fixOlFollowers(L.ls); if (text.length !== t0) setCaret(c); olAuto = { at: selA, text }; }
      if (f) pendSet(selA, f);
      onInput(); syncMenu(); fireBeforeDiscreteOp();
      return true;
    }
    surface.addEventListener("beforeinput", e => {
      const inCell = cellOf(e.target);
      if (inCell) {   // table cells edit natively, then reserialize; a format armed there takes the next character
        if (!composing && e.inputType === "insertText" && (cellTypeSrc(inCell, e.data) || cellTypeArmed(inCell, e.data))) e.preventDefault(); else cellPend = null;
        return;
      }
      if (composing) return;
      const t = e.inputType;
      if (codeEdgePend) codeEdgeFlush();   // 1.27.2: an arrow's code-edge repair that has not run yet
      const cur = readSel() || [selA, selB];
      let a = cur[0], b = cur[1];
      if (a === b && hidRuns.length) {
        const raw = noteRaw(a);
        if (raw != null) {   // right after an HTML comment typed by hand: go on there
          if (/^delete/.test(t)) { e.preventDefault(); if (/Backward$/.test(t)) { const lo = /Content/.test(t) ? raw - 1 : lineStart(raw); if (lo < raw) edit(lo, raw, "", lo, "del"); } return; }
          a = b = cur[0] = cur[1] = raw;
        } else if (onHidden(a)) { if (/^delete/.test(t)) { e.preventDefault(); return; } a = b = cur[0] = cur[1] = seatLine(a); }
      }
      // SUGGESTING (1.16.0): typing, deleting and Enter become suggestions (see sugInsertText)
      if (suggestingOn() && /^(insertText|insertReplacementText|insertParagraph|insertLineBreak|delete)/.test(t)) {
        e.preventDefault();
        if (a === b && acceptMd && t[0] === "i") { const am = afterMarker(a); if (am !== a) { a = b = am; setCaret(am); } }   // a caret in front of a hidden marker (⌥⌫ there leaves it so) writes after it
        if (t === "insertText") {
          const d = e.data == null ? "" : e.data; if (!d) return;
          const f = a !== b ? firstFmtIn(a, b) : pendInline && pendInline.at === a ? copyFmt(pendInline) : null;   // 2.0.0: the typing format holds here too
          sugInsertText(a, b, d, "type"); if (f) formatBefore(Array.from(d).length, f); autoBlock(d); return;
        }
        if (t === "insertReplacementText") { const d = (e.dataTransfer && e.dataTransfer.getData("text")) || e.data || ""; sugInsertText(a, b, d, "rep"); return; }
        if (t === "insertParagraph" || t === "insertLineBreak") { if (a === b) enterCarry(a, sugEnter); else sugEnterOver(a, b); return; }
        const dir = /Forward$/.test(t) ? 1 : -1;
        const mode = /Word/.test(t) ? "word" : /HardLine/.test(t) ? "para" : /Line/.test(t) ? "line" : "char";
        sugDelete(a, b, mode, dir);
        return;
      }
      if (a === b && acceptMd && /^delete/.test(t)) a = b = afterMarker(a);   // in front of a hidden "- " means after it
      if (t === "insertText") {
        e.preventDefault();
        const d = e.data == null ? "" : e.data;
        if (a === b && acceptMd) { const am = afterMarker(a); if (am !== a) { setCaret(am); edit(am, am, d, am + d.length, "type"); return; } }   // a caret in front of a hidden marker types after it
        // a format armed at this caret (⌘B or a colour on a blank line, a run just deleted)
        if (d && a === b && pendInline && pendInline.at === a) { insertFormatted(a, d, copyFmt(pendInline)); olAuto = null; bareStructure(); autoBlock(d); return; }
        // a literal * _ ~ or ` typed inside bold or italic: spelled so it cannot pair with the run's own marks
        if (a === b && acceptMd && /^[*_~`]$/.test(d)) {
          // a row of one mark is judged as a whole: half way through "____" the line can read as formatted ("__the __")
          const L = inlineLine(a), cs = L.ls + L.mlen, run = markRun && markRun.d === d && markRun.end === a && markRun.text === text ? markRun : { d, n: 0, src: text.slice(cs, L.le), at: a - cs, f: ambientAt(a) }, f = run.f, n = run.n + 1;
          const at = run.at, near = !L.plain && a >= cs && !f.fm.code, was = near ? lineModel(run.src, 0) : [], next = run.src.slice(0, at) + d.repeat(n) + run.src.slice(at), now = near ? lineModel(next, 0) : [];
          // …and the row that reads right as typed is left as typed, whatever its first marks looked like on their own
          let k = was.findIndex(it => it.s >= at); if (k < 0) k = was.length;
          const fits = near && n > 1 && modelKey(now) === modelKey(was.slice(0, k).concat(Array.from(d.repeat(n)).map(ch => ({ ch: true, text: ch, s: at, fm: f.fm, st: f.st })), was.slice(k)));
          const soon = d === "`" || !near || run.src.indexOf(d) < 0 ? false : losesFormat(was, lineModel(run.src.slice(0, at) + d.repeat(n) + "x" + run.src.slice(at), 0), at, n + 1);   // "_" now, "_two" next: it would pair with the mark of "_six_"
          const steals = near && !fits && run.src.indexOf(d) >= 0 && (soon || losesFormat(was, now, at, n)), plain = text.slice(0, a) + d + text.slice(a);
          if ((soon || !fits) && !f.fm.code && (soon || f.fm.b || f.fm.em || f.fm.del || steals)) insertFormatted(a, d, f, soon ? "respell" : true); else edit(a, a, d, a + 1, "type");
          olAuto = null; if (text === plain) markRun = { d, n, src: run.src, at, f, end: selA, text };
          bareStructure(); if (!steals && !(f.fm.b || f.fm.em || f.fm.del)) autoBlock(d); return;
        }

        if (d === " " && a === b) {
          const ls = lineStart(a), m = /^(#{1,6}) (#{1,6})$/.exec(text.slice(ls, a));
          if (m) {
            const lines = text.split("\n"), hid = hiddenSourceLines(lines), li = text.slice(0, ls).split("\n").length - 1;
            // a "# ##" banner inside fenced code (shell, Python) is code, not a heading
            if (!hid[li] && !fenceLines(lines, hid)[li]) { const lvl = m[2]; edit(ls, a, lvl + " ", ls + lvl.length + 1, "relevel"); return; }
          }
        }
        // 1.23.3: remember when THIS space is what made the line a numbered item ("1." + space),
        // so a Backspace straight after it can turn the line back into the literal text "1. "
        const olFrom = (acceptMd && d === " " && a === b && !readOnly) ? text.slice(lineStart(a), a) : null;
        edit(a, b, d, a + d.length, "type");
        olAuto = null;
        if (olFrom != null && /^\s*\d+\.$/.test(olFrom)) {
          const ls = lineStart(a + 1), le = curLineRange(a + 1)[1];
          const bl = classify(text.slice(ls, le), ls, le);
          if (bl.type === "ol" && ls + bl.mlen === a + 1) olAuto = { at: a + 1, text };
        }
        bareStructure(); autoBlock(d);
      }
      else if (t === "insertReplacementText") { e.preventDefault(); const d = (e.dataTransfer && e.dataTransfer.getData("text")) || e.data || ""; edit(a, b, d, a + d.length, "rep"); }
      else if (t === "insertParagraph" || t === "insertLineBreak") {
        e.preventDefault();
        // a collapsed Enter is formatting-aware in both directions: see enterCollapsed (a \n must
        // never splice BETWEEN a marker and the text it formats, on either side of the caret).
        if (a === b) enterCarry(a, enterCollapsed); else enterOver(a, b);
      }
      else if (t === "deleteContentBackward") {
        e.preventDefault();
        // 1.23.3: Backspace right after "1." + space became a numbered item undoes that
        // auto-format only: the line keeps its "1. " as plain text (source "1\. ", see olEscLeaf).
        // Anywhere else Backspace at an item's start still removes the numbering, as before.
        const ol = olAuto; olAuto = null;
        if (a === b && ol && ol.at === a && ol.text === text) {
          const ls = lineStart(a), m = /^(\s*\d+)\.\s/.exec(text.slice(ls, a));
          if (m) { edit(ls + m[1].length, ls + m[1].length, "\\", a + 1, "unlist"); return; }
        }
        if (a !== b) edit(a, b, "", a, "del"); else delBackward(a, "char");
      }
      else if (t === "deleteContentForward")  { e.preventDefault(); if (a !== b) edit(a, b, "", a, "del"); else delForward(b, "char"); }
      else if (t === "deleteWordBackward")    { e.preventDefault(); if (a !== b) edit(a, b, "", a, "del"); else delBackward(a, "word"); }
      else if (t === "deleteWordForward")     { e.preventDefault(); if (a !== b) edit(a, b, "", a, "del"); else delForward(b, "word"); }
      else if (t === "deleteSoftLineBackward" || t === "deleteHardLineBackward") { e.preventDefault(); if (a !== b) edit(a, b, "", a, "del"); else delBackward(a, t === "deleteSoftLineBackward" ? "line" : "para"); }
      else if (t === "deleteSoftLineForward" || t === "deleteHardLineForward") { e.preventDefault(); if (a !== b) edit(a, b, "", a, "del"); else delForward(b, t === "deleteSoftLineForward" ? "line" : "para"); }   // ⌃K
      else if (t === "historyUndo") { e.preventDefault(); doUndo(); }
      else if (t === "historyRedo") { e.preventDefault(); doRedo(); }
      else { e.preventDefault(); } // paste/cut/drop handled by their own events; ignore the rest
    });

    const MD_MIME = "application/x-mde-markdown";
    // stripCmtSyntax (comments never travel on copy/paste) is a module-scope pure function above.
    // a chip's visible text: the label every plain view (copy, word count, HTML, portable) shows
    function chipPlain(t) { return t.ctype === "date" ? fmtDateLabel(t.cval) : t.ctype === "file" ? fileChipLabel(t.cval) : t.ctype === "link" ? linkChipLabel(t.cval) : t.cval; }
    // noStrike === true (strictly: .map(inlineToPlain) passes an index) drops ~~struck~~ text — the
    // smart word count's section rule (1.26.0). Every other caller keeps struck text, as before.
    function inlineToPlain(content, noStrike) {
      let out = "";
      const ns = noStrike === true;
      for (const t of parseInline(content, 0)) {
        if (t.kind === "text") out += t.text.replace(STY_G_RE, "");   // 1.25.2: an unpaired style marker is hidden, so not counted
        else if (t.kind === "chip") out += chipPlain(t);
        else if (t.kind === "comment") { /* drop */ }
        else if (t.kind === "cmark") { /* drop — anchor markers carry no text */ }
        else if (t.kind === "img") { /* images aren't text — drop from plain export/counts */ }
        else if (t.kind === "code") out += t.inner;
        else if (t.kind === "link") out += t.ltext;
        else if (t.kind === "style") out += inlineToPlain(t.inner, ns);
        else if (t.kind === "del" && ns) { /* struck: not counted in a section */ }
        else out += inlineToPlain(t.inner, ns);   // strong / em / del
      }
      return out;
    }
    function inlineToHtml(content) {
      let out = "";
      for (const t of parseInline(content, 0)) {
        if (t.kind === "text") out += esc(t.text.replace(STY_G_RE, ""));   // 1.25.2: unpaired style markers stay hidden in a paste too
        else if (t.kind === "chip") { const h = t.ctype === "link" ? safeHref(parseLinkChip(t.cval).url) : null; out += h ? '<a href="' + esc(h) + '">' + esc(chipPlain(t)) + "</a>" : esc(chipPlain(t)); }
        else if (t.kind === "comment") { /* drop */ }
        else if (t.kind === "cmark") { /* drop — anchor markers carry no text */ }
        else if (t.kind === "img") {
          const src = safeImgSrc(t.url), o = parseImgSpec(t.spec);
          if (src) out += '<img src="' + esc(src) + '" alt="' + esc(t.alt || "") + '"' + (o.w != null ? ' style="width:' + o.w + '%"' : "") + ">";
        }
        else if (t.kind === "code") out += "<code>" + esc(t.inner) + "</code>";
        else if (t.kind === "link") { const href = safeHref(t.url); out += href ? '<a href="' + esc(href) + '">' + esc(t.ltext) + "</a>" : esc(t.ltext); }
        else if (t.kind === "style") { const css = styleSpecToCss(t.spec); out += css ? "<span style='" + css + "'>" + inlineToHtml(t.inner) + "</span>" : inlineToHtml(t.inner); }
        else if (t.kind === "strong") out += "<strong>" + inlineToHtml(t.inner) + "</strong>";
        else if (t.kind === "del") out += "<del>" + inlineToHtml(t.inner) + "</del>";
        else out += "<em>" + inlineToHtml(t.inner) + "</em>";
      }
      return out;
    }
    function tableRunEnd(lines, i) {   // [hdrIdx, bodyEnd) for a table starting at line i, or null
      const colsMeta = isColsLine(lines[i]) && i + 2 < lines.length && isRow(lines[i + 1]) && isDelim(lines[i + 2]);
      const tableTop = isRow(lines[i]) && i + 1 < lines.length && isDelim(lines[i + 1]);
      if (!colsMeta && !tableTop) return null;
      const hdr = colsMeta ? i + 1 : i;
      let j = hdr + 2; while (j < lines.length && isRow(lines[j])) j++;
      return [hdr, j];
    }
    function rangeToPlain(md, absStart) {
      const lines = md.split("\n"), out = []; let i = 0;
      // hiddenSourceLines (not just commentLines) so the %%…%% directive lines — dropped below as
      // `meta` anyway — don't reset the list counters the way a plain paragraph would.
      const hidden = hiddenSourceLines(lines), quoted = quoteMarkers(lines, hidden);

      let listInfo;
      if (absStart != null) {
        const all = text.split("\n"), allInfo = computeListMarkers(all, hiddenSourceLines(all));
        let first = 0; for (let k = 0; k < absStart && k < text.length; k++) if (text.charCodeAt(k) === 10) first++;
        listInfo = lines.map((_, k) => allInfo[first + k] || null);
      } else listInfo = computeListMarkers(lines, hidden);
      while (i < lines.length) {
        if (hidden[i]) { i++; continue; }   // <!--…--> comment block / %%…%% directive: never exported
        const tr = tableRunEnd(lines, i);
        if (tr) {
          const [hdr, j] = tr;
          out.push(splitCells(lines[hdr]).map(inlineToPlain).join("\t"));
          for (let k = hdr + 2; k < j; k++) out.push(splitCells(lines[k]).map(inlineToPlain).join("\t"));
          i = j; continue;
        }
        const ln = lines[i], b = classify(ln, 0, ln.length);
        if (b.type === "meta") { i++; continue; }                 // drop %%…%% line
        if (b.type === "hr") { out.push(""); i++; continue; }
        const li = listInfo[i], ind = li ? " ".repeat(li.depth * LIST_INDENT) : "";
        if (b.li) { out.push(b.li[1] + quoted[i] + " " + inlineToPlain(ln.slice(b.mlen))); i++; continue; }
        if (b.type === "h" || b.type === "bq") out.push(inlineToPlain(unescOl(ln.slice(b.mlen))) || (b.call ? calloutName(b.call) : ""));
        else if (b.type === "task") out.push(ind + (b.checked ? "☑ " : "☐ ") + inlineToPlain(ln.slice(b.mlen)));
        else if (b.type === "li") out.push(ind + (li ? li.marker : "•") + " " + inlineToPlain(ln.slice(b.mlen)));
        else if (b.type === "ol") out.push(ind + (li ? li.marker : "1.") + " " + inlineToPlain(ln.slice(b.mlen)));
        else if (b.type === "blank") out.push("");
        else out.push(inlineToPlain(unescOl(ln)));
        i++;
      }
      return out.join("\n");
    }
    function rangeToHtml(md) {
      const lines = md.split("\n"); let html = "", i = 0, listType = null, buf = [], olCount = 0, olPrevSrc = null;

      const hidden = hiddenSourceLines(lines), boxes = calloutLines(lines, hidden), quoted = quoteMarkers(lines, hidden);

      const flush = () => { if (listType) { html += "<" + listType + ">" + buf.join("") + "</" + listType + ">"; listType = null; buf = []; } olCount = 0; olPrevSrc = null; };
      while (i < lines.length) {
        if (hidden[i]) { i++; continue; }   // <!--…--> comment block: never exported
        const tr = tableRunEnd(lines, i);
        if (tr) {
          flush(); const [hdr, j] = tr;
          let t = "<table><thead><tr>"; splitCells(lines[hdr]).forEach(c => t += "<th>" + inlineToHtml(c) + "</th>"); t += "</tr></thead><tbody>";
          for (let k = hdr + 2; k < j; k++) { t += "<tr>"; splitCells(lines[k]).forEach(c => t += "<td>" + inlineToHtml(c) + "</td>"); t += "</tr>"; }
          html += t + "</tbody></table>"; i = j; continue;
        }
        const ln = lines[i], b = classify(ln, 0, ln.length);
        if (b.type === "task") { if (listType !== "ul") { flush(); listType = "ul"; } buf.push("<li>" + (b.checked ? "☑ " : "☐ ") + inlineToHtml(ln.slice(b.mlen)) + "</li>"); i++; continue; }
        if (b.type === "li") { if (listType !== "ul") { flush(); listType = "ul"; } buf.push("<li>" + inlineToHtml(ln.slice(b.mlen)) + "</li>"); i++; continue; }
        if (b.type === "ol") {
          if (listType !== "ol") { flush(); listType = "ol"; }

          const dm = ln.match(/^( *)(\d+)\./), indented = !!(dm && dm[1].length > 0);
          let restart = false, val = olCount + 1;
          if (!indented) {
            const srcNum = dm ? parseInt(dm[2], 10) : val;
            restart = olCount >= 1 && srcNum === 1 && olPrevSrc !== 1;
            if (restart) val = 1;
            olCount = val; olPrevSrc = srcNum;
          }
          buf.push("<li" + (restart ? ' value="' + val + '"' : "") + ">" + inlineToHtml(ln.slice(b.mlen)) + "</li>");
          i++; continue;
        }
        flush();
        if (b.call) {   // a block pastes into Docs or Word as one tinted box
          const co = boxes[i], hex = CALLOUTS[calloutId(b.call)][2], tint = "#" + [1, 3, 5].map(q => Math.round(255 - (255 - parseInt(hex.slice(q, q + 2), 16)) * .1).toString(16).padStart(2, "0")).join("");
          html += '<blockquote style="margin:0;padding:8px 14px;border-left:3px solid ' + hex + ";background:" + tint + '"><p style="margin:0;color:' + hex + '"><strong>' + (inlineToHtml(unescOl(ln.slice(b.mlen))) || esc(calloutName(b.call))) + "</strong></p>";
          for (i++; i <= co.last; i++) if (!hidden[i]) { const m = classify(lines[i], 0, lines[i].length).mlen; html += '<p style="margin:0">' + (quoted[i] ? quoted[i] + " " : "") + (inlineToHtml(unescOl(lines[i].slice(m))) || "<br>") + "</p>"; }
          html += "</blockquote>"; continue;
        }
        if (b.type === "meta") { /* drop */ }
        else {
          // the paragraph-format line above (alignment / first-line / hanging indent) as inline
          // CSS, so a paste into Docs or Word keeps it; 3em per step, as on the surface
          const fm = i > 0 ? paraFmtOf(lines[i - 1]) : paraFmtOf("");
          let css = fm.a ? "text-align:" + { c: "center", r: "right", j: "justify" }[fm.a] + ";" : "";
          if (b.type === "p" && fm.h) css += "padding-left:" + (fm.h * 3) + "em;text-indent:-" + (fm.h * 3) + "em;";
          else if (b.type === "p" && fm.f) css += "text-indent:" + (fm.f * 3) + "em;";
          const st = css ? ' style="' + css + '"' : "";
          if (b.type === "h") html += "<h" + b.lvl + st + ">" + inlineToHtml(unescOl(ln.slice(b.mlen))) + "</h" + b.lvl + ">";
          else if (b.type === "bq") html += "<blockquote" + st + ">" + (b.li ? quoted[i] + " " : "") + inlineToHtml(unescOl(ln.slice(b.mlen))) + "</blockquote>";
          else if (b.type === "hr") html += "<hr>";
          else if (b.type === "blank") { /* skip */ }
          else html += "<p" + st + ">" + inlineToHtml(unescOl(ln)) + "</p>";
        }
        i++;
      }
      flush();
      return html;
    }

    function portableFixComment(s) { return String(s).trim().replace(/--/g, "- -"); }
    // This engine paints `<tag>` and `&entity;` as literal text; CommonMark reads them as raw HTML
    // (a `<placeholder>` would vanish for the reader) and as entities. Escape them in text — except
    // inside table rows (rawHtml), where cells use `<br>` for line breaks by this engine's own rule.
    function portableText(s, rawHtml) {
      return rawHtml ? s : s.replace(/<(?=[a-zA-Z\/!?])/g, "\\<").replace(/&(?=(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, "\\&");
    }
    function portableInline(content, rawHtml) {
      let out = "";
      for (const t of parseInline(content, 0)) {
        if (t.kind === "text") out += portableText(t.text, rawHtml);
        else if (t.kind === "chip" && t.ctype === "link") out += chipToLinkMd(t.cval);   // 1.25.0
        else if (t.kind === "chip" && t.ctype === "file" && drefHeadMd(t.cval)) out += drefHeadMd(t.cval);   // a heading of this tab: [label](#slug)
        else if (t.kind === "chip") out += chipPlain(t);
        else if (t.kind === "comment") out += (t.open === "%%" ? "<!-- " + portableFixComment(t.inner) + " -->" : t.open + t.inner + t.close);
        else if (t.kind === "cmark") { /* anchor marker — its metadata line is dropped too */ }
        else if (t.kind === "img") out += "![" + t.alt + "](" + t.url + ")";          // %%img:…%% spec dropped
        else if (t.kind === "code") out += "`" + t.inner + "`";
        else if (t.kind === "link") out += "[" + t.ltext + "](" + t.url + ")";        // ltext is painted raw by the surface too
        else if (t.kind === "style") out += portableInline(t.inner, rawHtml);      // colour/font/size/underline: no markdown form
        else out += t.mark + portableInline(t.inner, rawHtml) + t.mark;               // strong / em / del, as written
      }
      // sweep: an unpaired @{s:…} / @{/s} / anchor that fell through as text must not leak
      return out.replace(/@\{s:[^}]*\}|@\{\/s\}|@\{\/?c:[a-z0-9]{4,}\}/g, "");
    }
    function isPortableDirective(ln) {
      return DOC_LINE_RE.test(ln) || IND_LINE_RE.test(ln) || MDC_LINE_RE.test(ln) || MDR_LINE_RE.test(ln) || MDS_LINE_RE.test(ln) || isColsLine(ln);
    }
    // a fence opener — but NOT a struck line that merely starts with a literal ~ (`~~~5 min~~`), which
    // this engine renders as strikethrough: the rest of a fence line may carry no further ` or ~
    const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})[^`~]*$/;
    const HR_LIKE_RE = /^([-*_])( *\1){2,}\s*$/;
    // absStart: when the caller knows where the slice sits in the document, list numbers come from
    // the WHOLE document (same rule as rangeToPlain), so copying items 3–4 exports "3. 4." — what
    // the surface shows — and CommonMark honours that start number.
    function toPortableMarkdown(md, absStart) {
      const lines = String(md == null ? "" : md).replace(/\r\n?/g, "\n").split("\n");
      const hidden = hiddenSourceLines(lines);
      let listInfo;
      if (absStart != null) {
        const all = text.split("\n"), allInfo = computeListMarkers(all, hiddenSourceLines(all));
        let first = 0; for (let k = 0; k < absStart && k < text.length; k++) if (text.charCodeAt(k) === 10) first++;
        listInfo = lines.map((_, k) => allInfo[first + k] || null);
      } else listInfo = computeListMarkers(lines, hidden);
      const out = [];
      // a blank line after a paragraph line: the hard-break spaces that line may carry are moot
      // before a paragraph break (CommonMark ignores a trailing hard break), so drop them
      const gap = () => { if (out.length && out[out.length - 1] !== "") { out[out.length - 1] = out[out.length - 1].replace(/  $/, ""); out.push(""); } };
      const nextVisible = k => { for (let n = k + 1; n < lines.length; n++) if (!isPortableDirective(lines[n]) && !hidden[n]) return n; return -1; };
      // list context — alive across blank lines exactly like computeListMarkers: `chain` is the
      // open items (depth → content column), `lastType[d]` the kind of the last item at depth d,
      // `ctx` what the previous block was ("list" | "bq" | null) for the lazy-continuation guard.
      let chain = [], lastType = [], ctx = null; const closed = fenceLines(lines, hidden);
      const endList = () => { chain = []; lastType = []; };
      let i = 0;
      while (i < lines.length) {
        const ln = lines[i];
        if (isPortableDirective(ln)) { i++; continue; }
        if (hidden[i]) {   // <!--…--> line / clean block: verbatim — unless the "line" is two comments with
                           // visible text between them, which this engine hides and CommonMark shows
          const closes = ln.match(/-->/g);
          out.push(closes && closes.length > 1 ? "<!-- " + portableFixComment(ln) + " -->" : ln);
          i++; continue;
        }
        const fence = closed[i] ? FENCE_OPEN_RE.exec(ln) : null;   // an unclosed "~~~~" is text here, and is escaped below
        if (fence) {
          endList(); ctx = null; gap();
          const ch = fence[1][0], len = fence[1].length;
          const closeRe = new RegExp("^ {0,3}" + (ch === "`" ? "`" : "~") + "{" + len + ",}\\s*$");
          out.push(ln.trim()); i++;
          while (i < lines.length) { const l = lines[i]; out.push(l); i++; if (closeRe.test(l)) break; }
          continue;
        }
        const tr = tableRunEnd(lines, i);
        if (tr) {
          const [hdr, j] = tr;
          endList(); ctx = null; gap();
          const hdrCells = splitCells(lines[hdr]).length;
          for (let k = hdr; k < j; k++) {
            if (k === hdr + 1) { const d = lines[k].trim(); out.push(splitCells(d).length === hdrCells ? d : "|" + " --- |".repeat(hdrCells)); }
            else out.push(portableInline(lines[k].trim(), true));   // rows keep raw HTML: cells break lines with <br> here
          }
          i = j;
          const nv = nextVisible(i - 1);
          if (nv >= 0 && lines[nv].trim() !== "") out.push("");
          continue;
        }
        if (ln.trim() === "") { out.push(""); i++; continue; }   // blank (whitespace-only too) — keeps a list alive, as here
        const b = classify(ln, 0, ln.length);
        if (b.type === "meta") {                                   // a whole-line user %%aside%% (directives are gone by now)
          const m = /^\s*%%(.*)%%\s*$/.exec(ln);
          out.push(m ? "<!-- " + portableFixComment(m[1]) + " -->" : ln.trim());
          i++; continue;
        }
        if (b.type === "hr") { endList(); ctx = null; gap(); out.push("---"); i++; continue; }
        if (b.type === "li" || b.type === "ol" || b.type === "task") {
          const li = listInfo[i], depth = li ? li.depth : 0;
          while (chain.length && chain[chain.length - 1].depth >= depth) chain.pop();   // nearest OPEN shallower item is the parent
          lastType.length = depth + 1;                                                    // deeper runs end here (their counters do too)
          const indent = chain.length ? chain[chain.length - 1].col : 0;
          const isOl = b.type === "ol", count = isOl ? (li && li.count ? li.count : 1) : 0;
          if (isOl && count === 1 && lastType[depth] === "ol") { out.push(""); out.push(" ".repeat(indent) + "<!-- -->"); out.push(""); }   // "Restart numbering"
          const marker = isOl ? count + "." : "-";
          let body = portableInline(ln.slice(b.mlen));
          if (HR_LIKE_RE.test(marker + " " + body)) body = "\\" + body;                 // "- - -" is a rule in CommonMark, a bullet here
          out.push(" ".repeat(indent) + marker + " " + (b.type === "task" ? (b.checked ? "[x] " : "[ ] ") : "") + body);
          chain.push({ depth, col: indent + marker.length + 1 });
          lastType[depth] = isOl ? "ol" : "ul";
          ctx = "list"; i++; continue;
        }
        endList();                                                 // any other block ends the list context
        if (b.type === "h") { out.push("#".repeat(b.lvl) + " " + portableInline(ln.slice(b.mlen))); ctx = null; i++; continue; }
        const nv = nextVisible(i), nb = (nv >= 0 && lines[nv].trim() !== "") ? classify(lines[nv], 0, lines[nv].length) : null;
        if (b.call) {
          if (ctx) gap(); const t = portableInline(ln.slice(b.mlen));
          out.push(ln.slice(0, b.mlen).trim().replace(/^>\s*/, "> ").replace(/\[!.*?\]/, m => m.toLowerCase()) + (t ? " " + t : "") + (t && nb && nb.type === "bq" && !nb.call ? "  " : "")); ctx = "bq"; i++; continue;
        }
        if (b.type === "bq") { out.push("> " + (b.li ? b.li[1] + b.li[2] + " " + (b.li[4] ? "[" + b.li[4] + "] " : "") : "") + portableInline(ln.slice(b.mlen)) + (nb && nb.type === "bq" && !nb.call ? "  " : "")); ctx = "bq"; i++; continue; }
        // paragraph
        if (ctx) gap();                                            // never a lazy continuation of the item / quote above
        ctx = null;
        let raw = ln.replace(/^\s+/, "");
        if (/^[=-]+\s*$/.test(raw)) gap();                                                              // never a setext underline for the line above
        // literal text here, a block there: escape the character that would start it (`<tag>` lines
        // are covered by portableText, which escapes inline HTML anywhere in paragraph text)
        // (`~~~…` too: a struck line that begins with a literal ~ opens a tilde FENCE in CommonMark
        // and swallows the rest of the export as code)
        if (/^#{1,6}\s/.test(raw) || HR_LIKE_RE.test(raw) || /^(~{3,}|`{3,})/.test(raw)) raw = "\\" + raw;
        else if (/^\d+\)\s/.test(raw)) raw = raw.replace(/^(\d+)\)/, "$1\\)");
        out.push(portableInline(raw) + (nb && nb.type === "p" ? "  " : ""));                          // one source line = one rendered line
        i++;
      }
      while (out.length && out[out.length - 1] === "") out.pop();
      return out.join("\n") + (out.length ? "\n" : "");
    }
    // Download name: the host's opts.exportName (string | fn) → else the first visible heading, read
    // the way the surface paints it → else the page title → else "document". Filesystem-hostile
    // characters become " - "; ".md" is appended unless the name already ends in .md/.markdown.
    function portableFileName() {
      let name = "";
      try { name = typeof opts.exportName === "function" ? opts.exportName() : opts.exportName; } catch (_) {}
      if (!name) {
        const ls = text.split("\n"), hid = hiddenSourceLines(ls);
        for (let k = 0; k < ls.length && !name; k++) {
          if (hid[k]) continue;
          const b = classify(ls[k], 0, ls[k].length);
          if (b.type === "h") name = inlineToPlain(ls[k].slice(b.mlen));
        }
      }
      if (!name) name = (typeof document !== "undefined" && document.title) || "";
      name = String(name || "").replace(/\s*[\/\\:*?"<>|\r\n]+\s*/g, " - ").replace(/\s+/g, " ").trim().slice(0, 80).trim() || "document";
      return /\.(md|markdown)$/i.test(name) ? name : name + ".md";
    }
    function downloadText(name, body, mime) {
      const blob = new Blob([body], { type: mime || "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = name; a.style.display = "none";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function copyPortableAll() {   // selection when there is one, else the whole doc — same rule as copyCleanAll
      const sel = selA !== selB, r = sel ? expandToMarker(selA, selB) : [0, text.length];
      const md = sel ? text.slice(r[0], r[1]) : text;
      copyToClipboard(toPortableMarkdown(md, sel ? r[0] : 0), sel ? "Selection copied as markdown" : "Document copied as markdown");
    }
    function exportPortableAll() { downloadText(portableFileName(), toPortableMarkdown(text, 0)); }

    function cmtClipboardPayload(md) {
      const m = scanCmtModel(md);                 // only pairs that open AND close inside the slice
      const keep = new Set();                     // marker offsets (in md) to preserve
      for (const [id, pairs] of m.anchors) for (const p of pairs) { keep.add(p.a - (id.length + 5)); keep.add(p.b); }
      let body = md.replace(CMARK_G_RE, (s, _cl, _id, off) => keep.has(off) ? s : "");
      body = body.split("\n").filter(ln => !MDC_LINE_RE.test(ln) && !MDR_LINE_RE.test(ln)).join("\n");
      if (!m.anchors.size) return body;
      const metas = [];
      for (const ln of text.split("\n")) {
        const mm = MDC_LINE_RE.exec(ln) || MDR_LINE_RE.exec(ln);
        if (mm && (m.anchors.has(unescMeta(splitMeta(mm[1], "|")[0] || "")) || m.anchors.has(mdcReplyParent(ln)))) metas.push(ln);
      }
      return metas.length ? body + "\n" + metas.join("\n") : body;
    }
    // Paste side: keep only ids that arrive COMPLETE (≥1 anchor pair AND a metadata line); re-mint
    // any id the destination already uses (pasting a commented passage next to its original), and
    // rewrite markers + metadata together — so the one-ID-per-doc invariant holds WITHOUT stripping.
    // Returns { body, metas }: the metadata lines are inserted separately, on their own line after
    // the pasted text, because a %%…%% directive only parses as a WHOLE line (a mid-paragraph paste
    // would otherwise glue the rest of the caret's line onto it and leak raw syntax).
    function importCmtPayload(d) {
      if (!commentsEnabled) return { body: stripCmtSyntax(d), metas: [] };
      const metaLines = [], bodyLines = [];
      for (const ln of d.split("\n")) { if (MDC_LINE_RE.test(ln) || MDR_LINE_RE.test(ln)) metaLines.push(ln); else bodyLines.push(ln); }
      const idOf = ln => { const mm = MDC_LINE_RE.exec(ln) || MDR_LINE_RE.exec(ln); return mm ? unescMeta(splitMeta(mm[1], "|")[0] || "") : ""; };
      let body = bodyLines.join("\n");
      const m = scanCmtModel(body), metaIds = new Set(metaLines.map(idOf));
      const live = new Set(); for (const id of m.anchors.keys()) if (metaIds.has(id)) live.add(id);
      const keep = new Set();
      for (const id of live) for (const p of m.anchors.get(id)) { keep.add(p.a - (id.length + 5)); keep.add(p.b); }
      body = body.replace(CMARK_G_RE, (s, _cl, _id, off) => keep.has(off) ? s : "");
      if (!live.size) return { body, metas: [] };
      const cur = getCmtModel(), ren = new Map(), minted = new Set();
      const taken = x => cur.anchors.has(x) || cur.comments.some(c => c.id === x) || cur.reactions.some(r => r.id === x);
      for (const id of live) if (taken(id)) { let nid = mintId(); while (minted.has(nid) || live.has(nid)) nid = mintId(); minted.add(nid); ren.set(id, nid); }
      if (ren.size) body = body.replace(CMARK_G_RE, (s, cl, id) => ren.has(id) ? "@{" + cl + "c:" + ren.get(id) + "}" : s);
      // replies ride along with a live parent; a reply's OWN id is re-minted when taken, and its
      // ">PARENT" reference follows the parent's re-mint
      const replyLines = metaLines.filter(ln => live.has(mdcReplyParent(ln)));
      for (const ln of replyLines) { const rid = idOf(ln); if (taken(rid)) { let nid = mintId(); while (minted.has(nid) || live.has(nid)) nid = mintId(); minted.add(nid); ren.set(rid, nid); } }
      const metas = metaLines.filter(ln => live.has(idOf(ln)) || live.has(mdcReplyParent(ln)))
        .map(ln => ln.replace(/^(\s*%%md[cr]:)([a-z0-9]+)\|/, (s, pre, id) => ren.has(id) ? pre + ren.get(id) + "|" : s)
                     .replace(/^(\s*%%mdc:[a-z0-9]+\|>)([a-z0-9]+)\|/, (s, pre, pid) => ren.has(pid) ? pre + ren.get(pid) + "|" : s));
      return { body, metas };
    }

    function expandToMarker(a, b) {
      if (a >= b) return [a, b];
      const ls = lineStart(a);
      let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
      if (b < le) return [a, b];                       // stops short of the line end: partial
      const info = classify(text.slice(ls, le), ls, le);
      if (!info.mlen || a !== ls + info.mlen) return [a, b];
      return [ls, b];
    }
    /* A copy or a cut that starts in a block (2.0.0). From its title down it is the block. Words from inside are words:
       the quote marks stay behind, so they paste anywhere as plain lines, and a cut leaves the block standing.
       → { md, a, b } or null when the selection does not start in a block, or runs on past it */
    function blockCopy(a, b) {
      const co = acceptMd ? calloutAt(a) : null; if (!co) return null;
      const L = inlineLine(a), cs = L.ls + L.mlen, end = co.starts[co.last] + co.lines[co.last].length; if (b > end) return null;
      if (co.k === co.first && a <= cs && b > L.le) return { md: text.slice(L.ls, b), a, b };
      const parts = text.slice(Math.max(a, cs), b).split("\n"), hid = hiddenSourceLines(parts);
      return { md: (L.li && a <= cs && b > L.le ? L.li[0] : "") + parts.map((ln, k) => k && !hid[k] ? ln.slice(classify(ln, 0, ln.length).q || 0) : ln).join("\n"), a, b };
    }
    function writeClipboard(e, a, b, words) {
      const md = words != null ? words : text.slice(a, b);
      e.clipboardData.setData("text/plain", rangeToPlain(md, words != null ? null : a));
      try { e.clipboardData.setData("text/html", rangeToHtml(md)); } catch (_) {}
      // internal round-trip (comments ride along). Suggestions do not: the copy carries the text as
      // it reads with every mark visible, and a pasted copy is never a second claim on one id.
      try { e.clipboardData.setData(MD_MIME, cmtClipboardPayload(stripSugSyntax(md))); } catch (_) {}
    }

    // lines pasted or dropped into a block stay in it
    function intoCallout(pos, d, end) {
      if (d.indexOf("\n") < 0 || !acceptMd || !calloutAt(pos)) return d;
      if (end > pos) { const L = inlineLine(pos); if (pos < L.ls + L.mlen) return d; }   // the block's own mark is replaced too
      const parts = d.split("\n"), hid = hiddenSourceLines(parts);
      return parts.map((ln, k) => !k || hid[k] || /^\s*>/.test(ln) ? ln : "> " + ln).join("\n");
    }
    surface.addEventListener("paste", e => {
      if (cellOf(e.target)) return;
      e.preventDefault();
      const cd = e.clipboardData || window.clipboardData;
      const internal = (cd.getData(MD_MIME) || "");   // paste WITHIN the editor → raw markdown (+ its comments)
      let d = internal;
      if (!d) d = (cd.getData("text/plain") || "");  // from elsewhere → as typed
      if (!d && cd.files && cd.files.length && /^image\//.test(cd.files[0].type || "")) { insertImageFile(cd.files[0]); return; }   // pasted image (screenshot etc.)
      d = d.replace(/\r\n?/g, "\n");
      let cur = readSel() || [selA, selB];
      if (cur[0] === cur[1] && hidRuns.length) { const raw = noteRaw(cur[0]), q = raw != null ? raw : seatLine(cur[0]); cur = [q, q]; }
      if (cur[0] !== cur[1] && acceptMd && !suggestingOn()) cur = [wholeCallout(cur[0], cur[1]), cur[1]];   // over a whole block: in its place, not into it
      d = stripSugSyntax(d);   // neither path may inject suggestion markers (1.16.0)
      if (suggestingOn()) { sugInsertText(cur[0], cur[1], intoCallout(cur[0], stripCmtSyntax(d), cur[1]), "paste"); return; }
      if (!internal) {
        const plain = intoCallout(cur[0], stripCmtSyntax(d), cur[1]);
        const armed = cur[0] === cur[1] && pendInline && pendInline.at === cur[0] && !/\n/.test(plain) ? copyFmt(pendInline) : null;
        edit(cur[0], cur[1], plain, null, "paste");   // outside text never injects comment syntax
        if (armed) formatBefore(lineModel(plain, 0).filter(it => it.ch).length, armed);   // 2.0.0: pasted words take the armed format
        // 1.25.0: an address pasted on its own that Docs would chip gets the "tab to replace" offer
        const um = /^(\s*)(\S+)\s*$/.exec(plain);
        if (um && !/\n/.test(plain) && linkChipKind(um[2]) && selA === selB && selA === cur[0] + plain.length) offerChip(cur[0] + um[1].length, um[2], selA, clipLinkName(cd.getData("text/html") || "", um[2]));
        return;
      }
      let { body, metas } = importCmtPayload(d);

      if (BLOCK_RE.test(body) && cur[0] > 0 && text[cur[0] - 1] !== "\n") {
        const L = inlineLine(cur[0]), cs = L.ls + L.mlen;   // 2.0.0: the visible start of an unmarked line is a line start too
        if (L.mlen || L.plain || lineModel(text.slice(cs, L.le), cs).some(it => !it.zero && it.s < cur[0])) body = "\n" + body;
        else if (cur[0] === cur[1]) cur[0] = cur[1] = L.ls;
      }
      edit(cur[0], cur[1], intoCallout(cur[0], body, cur[1]), null, "paste");
      // Both follow-ups share the paste's undo step (no second snapshot).
      const t0 = text; let car = selA;
      // The metadata lands right after the line the paste ended on — adjacency keeps a collab
      // binding's diff local (metaInsertSplice).
      if (metas.length) { const sp = metaInsertSplice(car, metas.join("\n")); text = text.slice(0, sp.at) + sp.ins + text.slice(sp.at); }

      if (cur[0] !== cur[1] && commentsEnabled) car = sweepOrphanCmt(car);
      if (cur[0] !== cur[1]) car = sweepOrphanSug(car);
      if (text !== t0) { render(); setCaret(car, car); onInput(); }
    });
    surface.addEventListener("copy", e => {
      if (cellOf(e.target)) return;
      const cur = readSel(); if (!cur || cur[0] === cur[1]) return;
      const r = expandToMarker(cur[0], cur[1]), bc = blockCopy(cur[0], cur[1]);
      e.preventDefault(); writeClipboard(e, r[0], r[1], bc && bc.md);
    });
    surface.addEventListener("cut", e => {
      if (cellOf(e.target)) return;
      const cur = readSel(); if (!cur) return;
      e.preventDefault();
      if (cur[0] === cur[1]) return;
      // one range for both halves, or the cut would copy "# Hello" and delete only "Hello"
      const bc = blockCopy(cur[0], cur[1]), r = bc ? cur : expandToMarker(cur[0], cur[1]);
      writeClipboard(e, r[0], r[1], bc && bc.md);
      if (suggestingOn()) { sugDelete(cur[0], cur[1], "char", 0); return; }   // cut while suggesting marks it deleted
      edit(r[0], r[1], "", r[0], "cut");
    });
    surface.addEventListener("drop", e => {
      if (cellOf(e.target)) return;
      const fs = e.dataTransfer && e.dataTransfer.files;
      if (fs && fs.length && /^image\//.test(fs[0].type || "")) { e.preventDefault(); insertImageFile(fs[0]); return; }   // dropped image file
      const d = e.dataTransfer && e.dataTransfer.getData("text/plain");
      if (!d) return;
      e.preventDefault(); const cur = readSel() || [selA, selB];
      if (suggestingOn()) { sugInsertText(cur[0], cur[1], stripSugSyntax(stripCmtSyntax(d.replace(/\r\n?/g, "\n"))), "drop"); return; }
      edit(cur[0], cur[1], intoCallout(cur[0], d.replace(/\r\n?/g, "\n"), cur[1]), null, "drop");
    });
    // Clicking the surface padding above/below a table that sits at the document's very
    // top/bottom: native caret placement has no editable line to land on there (the wrap is
    // one contenteditable-false island), so conjure it. Any other padding click keeps the
    // native nearest-line behavior — this only fires when the boundary block is a table.
    surface.addEventListener("mousedown", e => {
      // plain left-click only: right-click must stay a pure contextmenu, and shift-click is
      // a selection extension — neither may mutate the document through the conjure path
      if (readOnly || e.button !== 0 || e.shiftKey || e.target !== surface) return;
      const kids = [...surface.children].filter(el => !el.classList.contains("cmh"));
      if (!kids.length) return;
      const first = kids[0], last = kids[kids.length - 1];
      if (first.classList.contains("mtable-wrap") && e.clientY < first.getBoundingClientRect().top) { e.preventDefault(); exitTable(first, -1); }
      else if (last.classList.contains("mtable-wrap") && e.clientY > last.getBoundingClientRect().bottom) { e.preventDefault(); exitTable(last, 1); }
    });
    surface.addEventListener("compositionstart", e => { if (cellOf(e.target)) return; composing = true; compAt = readSel() || [selA, selB]; if (compAt[0] === compAt[1] && hidRuns.length) { const raw = noteRaw(compAt[0]); if (raw != null) compAt = [raw, raw]; } });
    surface.addEventListener("compositionend", e => {
      if (cellOf(e.target)) return;
      composing = false; const c = compAt || [selA, selB]; compAt = null;
      if (c[0] === c[1] && !noteAt && onHidden(c[0])) c[0] = c[1] = seatLine(c[0]);
      // an accent, an IME or a phone keyboard composes its first letters: they take the armed format too
      const d = e.data || "", f = d && c[0] === c[1] && pendInline && pendInline.at === c[0] ? copyFmt(pendInline) : null;
      if (suggestingOn()) { sugInsertText(c[0], c[1], d, "type"); if (f) formatBefore(Array.from(d).length, f); return; }
      if (f) insertFormatted(c[0], d, f); else edit(c[0], c[1], d, null, "type");
    });
    surface.addEventListener("keydown", e => {
      // 1.25.0: the paste offer takes Tab; every other key (bar the bare modifiers) declines it
      if (chipOffer && !/^(Shift|Meta|Control|Alt|CapsLock)$/.test(e.key)) {
        if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && chipOffer.ready && selA === selB && selA === chipOffer.caret) {
          e.preventDefault(); if (acceptChipOffer()) return;
        }
        dropChipOffer();
      }
      if (dpOpen) {
        const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (mv) { e.preventDefault(); dpMove(mv); return; }
        if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); dpMonth(e.key === "PageUp" ? -1 : 1); return; }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insertDate(dpSel); return; }
        if (e.key === "Escape") { e.preventDefault(); closeDatePicker(); return; }
        // anything else is typing: the picker steps aside and the key proceeds normally
        closeDatePicker();
      }
      if (gridOpen) {
        if (e.key === "Escape") { e.preventDefault(); closeGrid(); return; }
        // arrow keys grow/shrink the selection: rows run vertically, columns horizontally
        if (e.key === "ArrowDown")  { e.preventDefault(); gR = Math.min(GMAX, gR + 1); paintGrid(); return; }
        if (e.key === "ArrowUp")    { e.preventDefault(); gR = Math.max(1, gR - 1); paintGrid(); return; }
        if (e.key === "ArrowRight") { e.preventDefault(); gC = Math.min(GMAX, gC + 1); paintGrid(); return; }
        if (e.key === "ArrowLeft")  { e.preventDefault(); gC = Math.max(1, gC - 1); paintGrid(); return; }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insertTable(gR, gC); return; }
      }
      if (menuOpen) {
        if (e.key === "ArrowDown") { e.preventDefault(); if (items.length) { msel = (msel + 1) % items.length; highlightMenu(true); } return; }
        if (e.key === "ArrowUp")   { e.preventDefault(); if (items.length) { msel = (msel - 1 + items.length) % items.length; highlightMenu(true); } return; }
        if (e.key === "Enter" || e.key === "Tab") { if (items.length) { e.preventDefault(); commit(msel); return; } }
        if (e.key === "Escape") { e.preventDefault(); closeMenu(); return; }
      }
      // Escape disarms a pending inline format without swallowing the key from other handlers
      if (e.key === "Escape" && pendInline) { pendInline = null; if (barRefresh) barRefresh(); }
      // FIND: ⌘F / ⌥⌘F / ⌘G (Ctrl+F / Ctrl+H / Ctrl+G / F3 elsewhere) — before the format keys;
      // Escape with the bar open closes it and leaves the selection where it is.
      if (!composing && findHotkey(e)) return;
      if (e.key === "Escape" && findOpenState && !e.defaultPrevented) { e.preventDefault(); closeFind(false); return; }
      const mod = e.metaKey || e.ctrlKey;
      // 1.27.2: the two caret stops at each edge of an inline code span (codeEdgeStep)
      if (acceptMd && !composing && !mod && !e.altKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !selInCell()) {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (codeEdgePend) codeEdgeFlush();   // the previous arrow's repair, if a held key outran its timer
        if (codeEdgeStep(dir)) { e.preventDefault(); return; }
        const c0 = readSel();
        if (c0 && c0[0] === c0[1]) { codeEdgePend = { dir, before: c0[0] }; setTimeout(codeEdgeFlush, 0); }
      }
      // SUGGESTIONS: ⌘⌥⇧X suggesting on/off · ⌘⌥Enter accept · ⌘⌥⌫ reject (the one at the caret)
      if (sugEnabled && mod && e.altKey && e.shiftKey && e.code === "KeyX") {
        e.preventDefault();
        if (!readOnly && !sugPreview) { setSuggesting(!suggesting); toast(suggesting ? "Suggesting: your edits are suggestions" : "Editing: your edits change the text"); }
        return;
      }
      if (sugEnabled && !readOnly && mod && e.altKey && !e.shiftKey && (e.key === "Enter" || e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        const ok = e.key === "Enter" ? acceptSuggestion() : rejectSuggestion();
        if (!ok) toast("Put the cursor in a suggestion first");
        return;
      }
      if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
      if (mod && e.key === "y") { e.preventDefault(); doRedo(); return; }
      if (mod && !e.shiftKey && (e.key === "b" || e.key === "B")) { e.preventDefault(); toggleInline("b"); return; }
      if (mod && (e.key === "i" || e.key === "I")) { e.preventDefault(); toggleInline("em"); return; }
      if (mod && (e.key === "u" || e.key === "U")) { e.preventDefault(); toggleUnderline(); return; }
      if (mod && e.shiftKey && (e.key === "x" || e.key === "X")) { e.preventDefault(); toggleInline("del"); return; }
      if (mod && (e.key === "k" || e.key === "K")) { e.preventDefault(); insertLink(); return; }

      if (mod && !e.shiftKey && !e.altKey && (e.code === "Backslash" || e.key === "\\")) { e.preventDefault(); if (!readOnly) clearFormatting(); return; }
      if (mod && e.shiftKey && !e.altKey && e.code === "Digit7") { e.preventDefault(); if (!readOnly) togglePrefix(/^(\s*)\d+\.\s+/, "1. "); return; }
      if (mod && e.shiftKey && !e.altKey && e.code === "Digit8") { e.preventDefault(); if (!readOnly) togglePrefix(/^(\s*)[-*+]\s+(?!\s*\[(?: |x|X)\]\s)/, "- "); return; }
      if (mod && e.shiftKey && !e.altKey && e.code === "Digit9") { e.preventDefault(); if (!readOnly) togglePrefix(/^(\s*)[-*+]\s+\[(?: |x|X)\]\s+/, "- [ ] "); return; }
      if (mod && e.altKey && !e.shiftKey && /^Digit[0-3]$/.test(e.code)) { e.preventDefault(); if (!readOnly) { const lvl = +e.code.slice(5); lvl ? setHeading(lvl) : setNormalText(); } return; }
      if (mod && !e.shiftKey && !e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft")) { e.preventDefault(); if (!readOnly) indentCmd(e.code === "BracketRight" ? 1 : -1); return; }
      if (mod && !e.shiftKey && !e.altKey && e.code === "KeyE") { e.preventDefault(); if (!readOnly) toggleInline("code"); return; }
      if (mod && e.altKey && !e.shiftKey && e.code === "KeyM") { e.preventDefault(); if (commentsEnabled && !readOnly) { if (selA !== selB) openComposer(); else toast("Select the words to comment on first"); } return; }
      // Docs' paragraph alignment chords: ⇧⌘L / ⇧⌘E / ⇧⌘R / ⇧⌘J (e.code, so a non-US layout's
      // letters still map to the physical keys Docs uses)
      if (mod && e.shiftKey && !e.altKey && PARA_ALIGN_KEYS[e.code] != null) { e.preventDefault(); setParaFmt({ a: PARA_ALIGN_KEYS[e.code] }); return; }
      if (mod && (e.key === "s" || e.key === "S")) { e.preventDefault(); onSave(); return; }

      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.code === "Slash" || e.key === "/")) { e.preventDefault(); openPalette(); return; }

      if (mod && e.shiftKey && (e.code === "KeyC" || e.key === "c" || e.key === "C")) { e.preventDefault(); openWordCount(); return; }
      if (e.key === "Tab") {
        e.preventDefault();
        const c = readSel() || [selA, selB], lr = curLineRange(c[0]);
        if (indentListLine(e.shiftKey ? -1 : 1)) return;               // in a list item → indent / outdent the line
        if (acceptMd && indentQuoteItem(readSel() || [selA, selB], e.shiftKey ? -1 : 1)) return;
        if (c[0] === c[1] && c[0] === lr[0]) {
          // Word-style: Tab/Shift+Tab with a collapsed caret at the very START of a plain
          // paragraph sets/steps that paragraph's first-line indent (0.5in/3em per step),
          // instead of inserting literal spaces — mid-line Tab below still inserts spaces.
          adjustParaIndent(lr[0], e.shiftKey ? -1 : 1);
        } else if (!e.shiftKey) { edit(c[0], c[1], "  ", c[0] + 2, "type"); }
        return;
      }
    });
    // Indent (dir 1) or outdent (dir -1) the caret's line when it is a list item; false when it is
    // not. Shared by the Tab key and the host toolbar's "indent"/"outdent" commands (the iPhone has
    // no Tab key).
    function indentListLine(dir) { return keepPend(() => indentListLine0(dir)); }
    function indentListLine0(dir) {
        const c = readSel() || [selA, selB], lr = curLineRange(c[0]), ln = text.slice(lr[0], lr[1]);
        if (!/^ *([-*+]\s+|\d+\.\s+)/.test(ln)) return false;
          const lead = (ln.match(/^ */) || [""])[0].length;
          // An ORDERED item's source digit is rewritten to continue the run at its NEW depth
          // (nextOlDigit), so the source stays consecutive and a stale digit can never read as a
          // restart — the shape of the 2026-09-05 numbering bug (see computeListMarkers). Bullets
          // have no digit; their line just gains/loses LIST_INDENT spaces as before.
          const om = ln.match(/^( *)(\d+)(\.\s+)/);
          const reprefix = newLead => {
            const repl = " ".repeat(newLead) + nextOlDigit(lr[0], Math.floor(newLead / LIST_INDENT)) + om[3];
            const oldLen = om[0].length;
            const car = c[0] < lr[0] + oldLen ? lr[0] + repl.length : c[0] + (repl.length - oldLen);
            edit(lr[0], lr[0] + oldLen, repl, car, "block");
            // keep BOTH runs consecutive: the one the item joined (at lr[0]) and the one it left
            // (its previous same-depth sibling, whose followers now skip over this deeper/shallower line)
            fixOlFollowers(lr[0], prevOlLineStart(lr[0], Math.floor(lead / LIST_INDENT)));
          };
          if (dir < 0) {
            const strip = Math.min(LIST_INDENT, lead);
            if (strip) { if (om) reprefix(lead - strip); else edit(lr[0], lr[0] + strip, "", Math.max(lr[0], c[0] - strip), "block"); }
          } else if (lead < LIST_INDENT * 6) {
            if (om) reprefix(lead + LIST_INDENT); else edit(lr[0], lr[0], " ".repeat(LIST_INDENT), c[0] + LIST_INDENT, "block");
          }
        return true;
    }
    // The toolbar's indent/outdent: a list item nests or un-nests; any other line steps its
    // paragraph's first-line indent, wherever the caret sits (a button has no "mid-line Tab").
    function indentCmd(dir) { return keepPend(() => indentCmd0(dir)); }
    // a list item inside a quote steps in or out by one level; true when the line is one
    function indentQuoteItem(c, dir) {
      const L = inlineLine(c[0]); if (!L.li) return false;
      const n = Math.max(0, Math.min(8, Math.floor(L.li[1].length / LIST_INDENT) + (dir < 0 ? -1 : 1))) * LIST_INDENT - L.li[1].length; if (!n) return true;
      const at = L.ls + L.q; if (n > 0) edit(at, at, " ".repeat(n), c[0] + n, "block"); else edit(at, at - n, "", c[0] + n, "block");
      return true;
    }
    function indentCmd0(dir) {
      if (cellBlock("Indents")) return;
      if (indentListLine(dir)) return;
      const c = readSel() || [selA, selB], ls = curLineRange(c[0])[0], before = text.length;
      if (inlineLine(c[0]).type === "bq") { indentQuoteItem(c, dir); return; }
      adjustParaIndent(ls, dir);
      // adjustParaIndent parks the caret at the line's start (right for Tab, which only fires there);
      // a button keeps it where it was: the hidden %%ind%% line above shifted the line by the delta.
      if (text.length !== before) setCaret(c[0] + (text.length - before));
    }

    // scan the whole source for balanced @{s:…}…@{/s} spans (innermost-resolvable)
    function scanStyleSpans(txt) {
      const spans = [], stack = []; let i = 0; const n = txt.length;
      while (i < n) {
        if (txt[i] === "@" && txt[i + 1] === "{") {
          if (txt.startsWith("s:", i + 2)) { const cl = txt.indexOf("}", i + 2); if (cl > 0) { stack.push({ s: i, openEnd: cl + 1 }); i = cl + 1; continue; } }
          else if (txt.startsWith("/s}", i + 2)) { const o = stack.pop(); if (o) spans.push({ s: o.s, openEnd: o.openEnd, closeStart: i, e: i + 5 }); i += 5; continue; }
        }
        i++;
      }
      return spans;
    }
    function specOf(sp) { return text.slice(sp.s + 4, sp.openEnd - 1); }
    // innermost style span whose INNER fully contains [a,b]
    function enclosingStyleSpan(a, b) {
      let target = null;
      for (const sp of scanStyleSpans(text))
        if (sp.openEnd <= a && sp.closeStart >= b && (!target || (sp.e - sp.s) < (target.e - target.s))) target = sp;
      return target;
    }

    function applyStyle(props) {
      if (readOnly) return;
      { const cell = activeCell(); if (cell) { cellFormat(cell, { st: props }); return; } }
      const c = readSel() || [selA, selB]; let a = c[0], b = c[1], car = null;
      if (a === b) {
        if (!inWordAt(a)) { pendStyle(props, a); return; }   // 2.0.0: nothing to style yet, so it is what gets typed next
        car = a;
        const host = enclosingStyleSpan(a, b);
        if (host) { a = host.openEnd; b = host.closeStart; }
        else { const w = wordRangeAt(a); a = w[0]; b = w[1]; }
        if (a === b) return;
      }
      const s2 = snapMarks(a, b); a = s2[0]; b = s2[1];
      const segs = lineSegments(a, b);
      if (!segs.length) return;
      const r = reformat(segs, it => { for (const k in props) { if (props[k] === null || props[k] === "") delete it.st[k]; else it.st[k] = props[k]; } }, null, "style", car);
      if (!r) return;
      render(); if (r.car != null) setCaret(r.car); else setCaret(r.lo, r.hi); onInput();  // keep inner selected so styles stack
    }
    // Cmd/Ctrl-U — underline on/off over the selection, the styled run, or the caret word
    function toggleUnderline() {
      if (readOnly) return;
      { const cell = activeCell(); if (cell) { cellFormat(cell, { st: { u: caretFormats().u ? null : "1" } }); return; } }
      const c = readSel() || [selA, selB]; let a = c[0], b = c[1];
      if (a === b) {
        // same rule as toggleInline: inside a word (or a run's middle) it acts there, else on what is typed next
        const host = enclosingStyleSpan(a, b), on = host && parseStyleSpec(specOf(host)).u === "1";
        if (!inWordAt(a) || (on && (a === host.closeStart || a === host.openEnd))) { pendStyle({ u: typingFormat(a).st.u === "1" ? null : "1" }, a); return; }
        applyStyle({ u: on ? null : "1" }); return;
      }
      // ON ⇔ every visible character in range is underlined — the same read caretFormats gives the
      // toolbar, so the button and the click agree (a range spanning two underlined spans and the
      // plain space between them reads OFF and turns the whole thing on, never half of it)
      const items = affectedItems(a, b), host = enclosingStyleSpan(a, b);
      const on = items.length ? items.every(it => it.st.u === "1") : !!(host && parseStyleSpec(specOf(host)).u === "1");
      applyStyle({ u: on ? null : "1" });
    }
    function clearRange(sp) {   // remove both markers of one span, keep inner
      snapshot("style");
      text = text.slice(0, sp.closeStart) + text.slice(sp.e);    // close first (higher offset)
      text = text.slice(0, sp.s) + text.slice(sp.openEnd);
      const openLen = sp.openEnd - sp.s;
      render(); setCaret(sp.openEnd - openLen, sp.closeStart - openLen); onInput();
    }
    function clearStyle() {   // unwrap the innermost style span enclosing the selection
      const c = readSel() || [selA, selB], a = c[0], b = c[1];
      let target = null;
      for (const sp of scanStyleSpans(text))
        if (sp.s <= a && sp.e >= b && (!target || (sp.e - sp.s) < (target.e - target.s))) target = sp;
      if (target) clearRange(target);
    }
    // Docs-style CLEAR FORMATTING: over the selection (or the styled run / word at
    // the caret) remove emphasis (bold/italic/strike/code), every @{s:…} style span,
    // and any heading prefix on the touched lines. Links, lists, chips and comments
    // survive — this clears looks, not structure.
    function clearFormatting() {
      if (readOnly) return;
      { const cell = activeCell(); if (cell) { cellFormat(cell, { clear: true }); return; } }
      const c = readSel() || [selA, selB]; let a = c[0], b = c[1], car = null;
      if (a === b) {
        if (pendInline && pendInline.at === a) { pendSet(a, { fm: {}, st: {} }); return; }   // 2.0.0: an armed format is what there is to clear
        car = a;
        const host = enclosingStyleSpan(a, b);
        if (host) { a = host.s; b = host.e; }
        else { const w = wordRangeAt(a); a = w[0]; b = w[1]; }
      }
      const headAt = p => /^#{1,6}[ \t]+/.test(text.slice(lineStart(p), lineStart(p) + 10));
      if (a === b && !headAt(a)) return;
      snapshot("style");

      { const s2 = snapMarks(a, b); a = s2[0]; b = s2[1]; }
      const segs = lineSegments(a, b);
      if (segs.length) {
        const r = reformat(segs, it => { it.fm = {}; it.st = {}; }, null, null, car);
        if (r) { a = r.lo; b = r.hi; car = r.car; }
      }
      // 3) heading lines in the range → normal text
      const starts = [];
      let ls = lineStart(a);
      while (ls <= b) {
        starts.push(ls);
        let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
        if (le >= b || le >= text.length) break;
        ls = le + 1;
      }
      for (let i = starts.length - 1; i >= 0; i--) {
        const s0 = starts[i], m = text.slice(s0, s0 + 10).match(/^#{1,6}[ \t]+/);
        if (!m) continue;
        text = text.slice(0, s0) + text.slice(s0 + m[0].length);
        if (a > s0) a = Math.max(s0, a - m[0].length);
        if (b > s0) b = Math.max(s0, b - m[0].length);
        if (car != null && car > s0) car = Math.max(s0, car - m[0].length);
      }
      render(); if (car != null) setCaret(Math.min(car, text.length)); else setCaret(a, Math.min(b, text.length)); onInput();
    }

    /* ----- block-format ops (also exposed through the palette) ----- */
    function curLineRange(pos) { const s = lineStart(pos); let e = text.indexOf("\n", pos); if (e < 0) e = text.length; return [s, e]; }
    const BLOCK_RE = /^(#{1,6}\s+|>\s?(?:\[![A-Za-z][\w-]*\][+-]?[ \t]*|[ \t]*(?:[-*+]|\d{1,9}\.)[ \t]+(?:\[[ xX]\][ \t]+)?)?|[-*+]\s+\[(?: |x|X)\]\s+|[-*+]\s+|\d+\.\s+)/;
    // ⌘⌥0 / the palette's "Normal text": a heading line loses its prefix; any other line is left alone.
    function setNormalText() {
      if (activeCell()) return;
      const c = readSel() || [selA, selB];
      blockLines(prefixTargets(c, true), c, ln => { const m = /^#{1,6}\s+/.exec(ln); return m ? ["", ln.slice(m[0].length)] : null; });
    }
    // Every selected line (2.0.0; it took only the first), or the caret's. When all of them already are
    // this level they go back to body text.
    function setHeading(lvl) {
      if (cellBlock("Headings")) return;
      const c = readSel() || [selA, selB], tg = outsideCallouts(prefixTargets(c, true), "Headings"), at = new RegExp("^#{" + lvl + "}\\s"); if (!tg) return;
      const off = tg.every(ls => at.test(text.slice(ls, curLineRange(ls)[1])));
      blockLines(tg, c, ln => {
        // any other marker goes, its indent with it ("  - x" used to become "#   - x"), and so does a
        // "# " left as text inside a quote
        const bare = ln.replace(/^\s+/, ""), body = (BLOCK_RE.test(bare) ? bare.replace(BLOCK_RE, "") : bare).replace(/^#{1,6}\s+/, "");
        return [off ? "" : "#".repeat(lvl) + " ", body];
      });
    }
    /* Rewrite block markers line by line (2.0.0; one path for headings, lists and quotes). fn(line, start)
       returns [new marker, body] where body is the end of the old line unchanged, or null to skip. One
       undo step. The caret or selection stays on the same characters: it used to jump to the line's end,
       past the closing marks of a bold line, so the next words came out plain. The armed format stays. */
    function blockLines(starts, c, fn) {
      if (sugPreview || readOnly || !starts.length) return -1;
      return keepPend(() => {
        const before = text; let a = c[0], b = c[1], shift = 0, lastLs = -1, snapped = false;
        for (const ls0 of starts) {   // top-down
          const ls = ls0 + shift, le = curLineRange(ls)[1], ln = text.slice(ls, le), r = fn(ln, ls);
          if (!r) continue;
          const nl = r[0] + r[1], oldPre = ln.length - r[1].length, newPre = r[0].length;
          if (nl === ln) { lastLs = ls; continue; }
          if (!snapped) { snapshot("block"); snapped = true; }
          const mv = p => p < ls ? p : p >= ls + oldPre ? p + newPre - oldPre : ls + newPre;   // a point inside the old marker lands after the new one
          a = mv(a); b = mv(b);
          text = text.slice(0, ls) + nl + text.slice(le);
          shift += nl.length - ln.length; lastLs = ls;
        }
        if (text === before) return -1;
        if (findOpenState) findAnchor = Math.min(findAnchor, text.length);
        render(); setCaret(a, b); onInput(); syncMenu();
        return lastLs;
      });
    }
    // A line INTO the list type: its indent stays and any other block prefix goes ("  - b" under
    // ⇧⌘7 is "  1. b", where it used to be "1.   - b"; a quote has no indent). Returns [marker, body].
    function prefixedLine(ln, re, pfx) {
      const lead = (ln.match(/^ */) || [""])[0];
      let body = re.test(ln) ? ln.replace(re, "") : ln.slice(lead.length).replace(BLOCK_RE, "");
      if (re.test(body)) body = body.replace(re, "");   // "> - x" made a bullet is "- x", not "- - x"
      return [(/^> /.test(pfx) ? "" : lead) + pfx, body];
    }
    // Lines a list toggle takes when the selection crosses lines: each selected non-blank line
    // (a selection ending at a line's start does not take that line), never hidden directive or
    // metadata lines, fenced code, table rows or rules. Line starts, top-down.
    // `one`: a caret, or a selection with one line to act on, takes the caret's line even when it is blank.
    function prefixTargets(c, one) {
      if (one) {
        const tg = c[0] !== c[1] ? prefixTargets(c) : []; if (tg.length) return tg;
        const L = inlineLine(c[0]); return L.plain || isRow(text.slice(L.ls, L.le)) ? [] : [L.ls];
      }
      const lines = text.split("\n"), hidden = hiddenSourceLines(lines), fences = fenceLines(lines, hidden);
      const starts = []; for (let k = 0, o = 0; k < lines.length; o += lines[k].length + 1, k++) starts.push(o);
      const lineOf = off => { let k = 0; while (k + 1 < lines.length && starts[k + 1] <= off) k++; return k; };
      const L0 = lineOf(c[0]); let L1 = lineOf(c[1]);
      if (L1 > L0 && starts[L1] === c[1]) L1--;
      const out = [];
      for (let k = L0; k <= L1; k++) {
        if (!lines[k].trim() || hidden[k] || fences[k] || isRow(lines[k]) || /^\s*%%[\w-]+:.*%%\s*$/.test(lines[k])) continue;
        const t = classify(lines[k], starts[k], starts[k] + lines[k].length).type;
        if (t !== "hr" && t !== "meta") out.push(starts[k]);
      }
      return out;
    }
    /* ----- blocks (CALLOUTS) -----
       Whole lines rewritten in one undo step. put[k]: { mark, from } — the line becomes `mark` + its text from `from` on —
       or null, the line goes. above[k] / below[k]: lines to add there. The caret stays on its character. */
    function rewriteLines(lines, put, above, below, a, b, at) {
      const out = []; let s = 0, o = 0, na = null, nb = null, due = [];
      const add = ln => { out.push(ln); o += ln.length + 1; };
      lines.forEach((ln, k) => {
        (above[k] || []).forEach(add);
        const p = put[k], e = s + ln.length, has = q => q >= s && q <= e;
        if (p === null) { if (has(a)) due.push("a"); if (has(b)) due.push("b"); s = e + 1; return; }
        const mark = p ? p.mark : "", from = p ? p.from : 0, to = q => o + mark.length + Math.max(0, q - s - from);
        if (due.length) { if (due.indexOf("a") >= 0) na = to(s); if (due.indexOf("b") >= 0) nb = to(s); due = []; }
        if (has(a)) na = to(a); if (has(b)) nb = to(b);
        add(mark + ln.slice(from)); (below[k] || []).forEach(add); s = e + 1;
      });
      const next = out.join("\n"); if (next === text) return false;
      snapshot("block"); lastType = null; text = next;
      if (findOpenState) findAnchor = Math.min(findAnchor, text.length);
      render(); if (at != null) setCaret(at); else setCaret(na == null ? text.length : na, nb == null ? text.length : nb);
      onInput(); syncMenu(); return true;
    }
    // blocks → another kind; "" → the plain lines they hold; ">" → a quote. An empty title has nothing to leave behind.
    function recastCallouts(list, to) {
      if (readOnly || sugPreview || !list.length) return;
      const { lines, hid } = list[0], put = {};
      for (const c of list) for (let k = c.first; k <= c.last; k++) {
        if (hid[k]) continue;
        const b = classify(lines[k], 0, lines[k].length), top = k === c.first;
        if (to && to !== ">") { if (top) put[k] = { mark: lines[k].slice(0, b.mlen).replace(/\[![\w-]+\]/, "[!" + to + "]"), from: b.mlen }; }
        else if (top && c.last > c.first && lines[k].slice(b.mlen).trim() === "") put[k] = null;
        else if (top || !to) put[k] = { mark: to ? "> " : "", from: b.q };
      }
      keepPend(() => rewriteLines(lines, put, {}, {}, selA, selB));
    }
    // the blocks a selection touches, each once
    function calloutsIn(a, b) {
      if (text.indexOf("[!") < 0) return [];
      const lines = text.split("\n"), hid = hiddenSourceLines(lines), T = lineTable(lines), L0 = T.at(a); let L1 = T.at(b); if (L1 > L0 && T.starts[L1] === b) L1--;
      return [...new Set(calloutLines(lines, hid).slice(L0, L1 + 1).filter(Boolean))].map(c => Object.assign({ lines, hid, starts: T.starts }, c));
    }
    /* The palette's "note" and "question" (and the other kinds). On an empty line: a new block, the caret in its title,
       Enter goes on to its text. On text: the lines become the block's text and the caret stays where it is. In a block:
       that block changes kind, or, when it is this kind already, turns back into plain lines, as Quote and Bullets do. */
    function setCallout(id) {
      if (cellBlock("Blocks") || readOnly || sugPreview) return;
      const c = readSel() || [selA, selB], a = Math.min(c[0], c[1]), b = Math.max(c[0], c[1]), here = calloutsIn(a, b);
      if (here.length) { recastCallouts(here, here.every(x => calloutId(x.call) === id) ? "" : id); return; }
      const lines = text.split("\n"), hid = hiddenSourceLines(lines), fen = fenceLines(lines, hid), T = lineTable(lines);
      let L0 = T.at(a), L1 = T.at(b); if (L1 > L0 && T.starts[L1] === b) L1--;
      while (L0 < L1 && (hid[L0] || !lines[L0].trim())) L0++; while (L1 > L0 && (hid[L1] || !lines[L1].trim())) L1--;
      if (hid[L0]) return;
      const type = k => classify(lines[k], 0, lines[k].length).type, seen = (k, d) => { do k += d; while (k >= 0 && k < lines.length && hid[k]); return k >= 0 && k < lines.length ? k : -1; };
      const put = {}, above = {}, below = {}, title = "> [!" + id + "] ";

      const up = seen(L0, -1), dn = seen(L1, 1), gapUp = up >= 0 && type(up) === "bq", gapDn = dn >= 0 && lines[dn].trim() !== "";
      if (L0 === L1 && !lines[L0].trim()) {
        put[L0] = { mark: title, from: lines[L0].length }; above[L0] = gapUp ? [""] : []; below[L0] = ["> "].concat(gapDn ? [""] : []);
        keepPend(() => rewriteLines(lines, put, above, below, a, b, T.starts[L0] + (gapUp ? 1 : 0) + title.length)); return;
      }
      for (let k = L0; k <= L1; k++) if (!hid[k] && (fen[k] || isRow(lines[k]) || type(k) === "hr" || type(k) === "meta")) { toast("Tables, code and rules can\u2019t go inside a block"); return; }
      for (let k = L0; k <= L1; k++) { if (hid[k]) continue; const m = classify(lines[k], 0, lines[k].length); put[k] = { mark: "> ", from: m.type === "h" ? m.mlen : m.type === "bq" ? m.q : 0 }; }
      let top = L0; while (top > 0 && IND_LINE_RE.test(lines[top - 1])) top--;   // over the first line's own alignment
      above[top] = (gapUp ? [""] : []).concat([title]); below[L1] = gapDn ? [""] : [];
      keepPend(() => rewriteLines(lines, put, above, below, a, b));
    }
    // Bullets, Numbers or Checklist on a block's lines, or on a list in a plain quote: the marker goes after the quote
    // mark. All of them that kind already: it goes.   kind: "ul" | "ol" | "task"
    function listInQuotes(tg, a, b, kind) {
      const lines = text.split("\n"), T = lineTable(lines), put = {}, at = k => k >= 0 ? classify(lines[k], 0, lines[k].length) : {}, isNum = x => !!x && /\d/.test(x[2]), num = kind === "ol", kindOf = x => !x ? "" : x[4] ? "task" : isNum(x) ? "ol" : "ul";
      const ks = tg.map(ls => T.at(ls)).filter(k => !at(k).call); if (!ks.length) return false;
      const off = ks.every(k => kindOf(at(k).li) === kind); let n = 0, last = -2;
      for (const k of ks) {
        const L = at(k); if (last !== k - 1) n = num && isNum(at(k - 1).li) ? parseInt(at(k - 1).li[2], 10) : 0; n++; last = k;
        put[k] = { mark: lines[k].slice(0, L.q) + (off ? "" : (L.li ? L.li[1] : "") + (num ? n + ". " : kind === "task" ? "- [ ] " : "- ")), from: L.mlen };
      }
      keepPend(() => rewriteLines(lines, put, {}, {}, a, b)); return true;
    }
    // headings have no place inside a block: → the lines a command may act on, or null (it said so)
    function outsideCallouts(tg, what) {
      if (text.indexOf("[!") < 0) return tg;
      const rest = tg.filter(ls => !calloutAt(ls)); if (rest.length || !tg.length) return rest;
      toast(what + " can\u2019t go inside a block"); return null;
    }

    function togglePrefix(re, prefix) {
      { const cell = activeCell();
        if (cell) { if (prefix === "- " || /^\d/.test(prefix)) cellToggleList(cell, prefix === "- " ? "ul" : "ol"); else cellBlock(/^>/.test(prefix) ? "Quotes" : "Checklists"); return; } }
      const c = readSel() || [selA, selB];
      if (prefix === "> ") { const here = calloutsIn(Math.min(c[0], c[1]), Math.max(c[0], c[1])); if (here.length) { recastCallouts(here, ">"); return; } }
      const all = prefixTargets(c, true), tg = prefix === "> " ? all : all.filter(ls => !inlineLine(ls).li && !calloutAt(ls));
      if (!tg.length && all.length) {
        if (!listInQuotes(all, Math.min(c[0], c[1]), Math.max(c[0], c[1]), /^\d/.test(prefix) ? "ol" : prefix.indexOf("[") >= 0 ? "task" : "ul")) toast("A block\u2019s title can\u2019t be a list");
        return;
      }
      const off = tg.every(ls => re.test(text.slice(ls, curLineRange(ls)[1])));
      const om = /^(\d+)(\.\s+)$/.exec(prefix);
      const was = tg.length ? parseInt(text.slice(tg[0]), 10) || 0 : 0;
      keepPend(() => {
        const last = blockLines(tg, c, (ln, ls) => {
          if (off) return ["", ln.replace(re, "")];
          if (!om && re.test(ln)) return null;   // already this type
          const lead = (ln.match(/^ */) || [""])[0];
          return prefixedLine(ln, re, om ? nextOlDigit(ls, Math.floor(lead.length / LIST_INDENT)) + om[2] : prefix);
        });
        if (last >= 0 && om && off && tg.length === 1) { const a = selA, b = selB, t0 = text; closeUpOl(last, was); if (text !== t0) { render(); setCaret(a, b); onInput(); } }
        if (last < 0 || !om || off) return;
        // the items below continue from the last one; the digits' width may move what is after them
        const a = selA, b = selB, t0 = text;
        if (tg.length > 1) renumberOlFollowers(last); else fixOlFollowers(last);
        if (text !== t0) { render(); setCaret(a, b); onInput(); }
      });
    }
    function insertLink() {
      if (cellBlock("Links")) return;
      const c = readSel() || [selA, selB];
      let a = c[0], b = c[1];

      if (a !== b) {
        const segs = lineSegments(a, b);
        if (!segs.length) { toast("Select text to link"); return; }
        a = segs[0][0]; b = segs[0][1];
      }

      if (a === b) { const t = urlTokenAt(a); if (t) { a = t[0]; b = t[1]; } }
      const href = a !== b ? urlTarget(text.slice(a, b)) : null;
      if (href) {
        const lbl = text.slice(a, b);
        edit(a, b, "[" + lbl + "](" + linkDest(href) + ")", a + 1 + lbl.length, "link");
        setCaret(a + 1, a + 1 + lbl.length);   // select the label
        return;
      }
      // Anything else asks for the destination instead of writing a "url" placeholder: a
      // placeholder nobody replaces is a live link to the relative path "url" (1.14.0).
      openLinkPicker(a, b);
    }
    // a link destination may not carry a space or a bare paren (the link would end there)
    // (the inline parser ends a link at its first ")"; encodeURIComponent leaves parens alone)
    function linkDest(u) { return String(u).replace(/[()\s]/g, m => (m === "(" ? "%28" : m === ")" ? "%29" : "%20")); }
    // The link target a run of text names, or null when it does not read as a URL. Only an
    // explicit scheme, "www.", or a bare host with a dotted TLD qualifies — a plain word or a
    // sentence never does — and the result goes through safeHref, so javascript: stays out.
    function urlTarget(s) {
      if (!s || /\s/.test(s)) return null;
      if (/^www\./i.test(s)) s = "https://" + s;
      if (!/^(https?:\/\/|mailto:)/i.test(s) && !/^[\w\-]+(\.[\w\-]+)*\.[a-z]{2,}(\/|$|\?|#)/i.test(s)) return null;
      const h = safeHref(s);
      return h && /^(https?|mailto):/i.test(h) ? h : null;
    }
    // [start, end) of the whitespace-delimited URL the caret touches, or null. Sentence
    // punctuation glued to the end ("see example.com.") and an unbalanced ")" are left out.
    function urlTokenAt(pos) {
      const [ls, le] = curLineRange(pos);
      let s = pos, e = pos;
      while (s > ls && !/\s/.test(text[s - 1])) s--;
      while (e < le && !/\s/.test(text[e])) e++;
      for (;;) {
        const c = text[e - 1];
        if (e > s && /[.,;:!?'"]/.test(c)) { e--; continue; }
        if (e > s && c === ")") {
          const tok = text.slice(s, e);
          if ((tok.match(/\(/g) || []).length < (tok.match(/\)/g) || []).length) { e--; continue; }
        }
        break;
      }
      return e > s && urlTarget(text.slice(s, e)) ? [s, e] : null;
    }

    const mdeToast = document.createElement("div"); mdeToast.className = "mde-toast";
    mdeToast.setAttribute("role", "status"); mdeToast.setAttribute("aria-live", "polite");
    document.body.appendChild(mdeToast);
    let mdeToastTimer = null;
    function toast(msg) {
      mdeToast.textContent = msg; mdeToast.classList.add("show");
      if (mdeToastTimer) clearTimeout(mdeToastTimer);
      mdeToastTimer = setTimeout(() => mdeToast.classList.remove("show"), 1600);
    }

    function copyToClipboard(value, okMsg) {
      const v = String(value == null ? "" : value);
      const fallback = () => {
        try {
          const ta = document.createElement("textarea"); ta.value = v;
          ta.style.position = "fixed"; ta.style.opacity = "0"; ta.setAttribute("readonly", "");
          document.body.appendChild(ta); ta.focus(); ta.select();
          const ok = document.execCommand("copy"); document.body.removeChild(ta);
          toast(ok ? (okMsg || "Copied") : "Couldn’t copy"); return ok;
        } catch (_) { toast("Couldn’t copy"); return false; }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(v).then(() => toast(okMsg || "Copied")).catch(fallback);
        return true;
      }
      return fallback();
    }

    function docRefs() {
      let raw = opts.docRef;
      if (typeof raw === "function") { try { raw = raw(); } catch (_) { raw = null; } }
      if (!raw) return [];
      const list = Array.isArray(raw) ? raw : [raw];
      const out = [];
      list.forEach((r, i) => {
        if (!r || !r.label) return;
        out.push({
          key: r.key || String(i),
          label: String(r.label),
          value: r.value,
          done: r.done || (String(r.label).replace(/^copy\s+/i, "").replace(/…$/, "") + " copied"),
          keywords: "copy clipboard location address where " + (r.keywords || "") + " " + String(r.label).toLowerCase(),
        });
      });
      return out;
    }

    function safeHref(u) {
      u = String(u == null ? "" : u).trim();
      if (!u) return null;

      if (/[\u0000-\u001F\u007F]/.test(u)) return null;
      if (/^(https?|mailto|tel):/i.test(u)) return u;
      if (/^[a-z][a-z0-9+.\-]*:/i.test(u)) return null;    // javascript:, data:, everything else
      if (/^#/.test(u)) return u;                          // same-document anchor
      if (/^(\/\/|\/|\.{0,2}\/)/.test(u) || !/[\s]/.test(u)) {
        // bare "example.com/page" reads as a host, not a relative file, in a document
        if (!/^(\/\/|\/|\.{0,2}\/)/.test(u) && /^[\w.\-]+\.[a-z]{2,}(\/|$|\?|#)/i.test(u)) return "https://" + u;
        return u;
      }
      return null;
    }
    function openHref(u) {
      const href = safeHref(u); if (!href) return false;
      if (href[0] === "#") { let slug = href.slice(1); try { slug = decodeURIComponent(slug); } catch (_) {}
        if (gotoSlug(slug)) return true;
        if (typeof opts.onOpenLink === "function") { try { if (opts.onOpenLink(href) !== false) return true; } catch (_) {} }
        toast("That heading isn’t in this document anymore"); return true; }
      if (typeof opts.onOpenLink === "function") { try { if (opts.onOpenLink(href) !== false) return true; } catch (_) {} }
      try { const w = window.open(href, "_blank", "noopener,noreferrer"); if (w) w.opener = null; } catch (_) { return false; }
      return true;
    }
    const linkPop = document.createElement("div"); linkPop.className = "mde-link-pop"; document.body.appendChild(linkPop);
    let linkTok = null, linkHide = null, linkEditing = false;
    const LINK_ICONS = {
      open: '<svg viewBox="0 0 24 24"><path d="M14 4.5h5.5V10M19.5 4.5L11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>',
      copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 6.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5"/></svg>',
      edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4l10-10a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M13.5 7.5l3 3"/></svg>',
      unlink: '<svg viewBox="0 0 24 24"><path d="M9.5 14.5L7 17a3.5 3.5 0 0 1-5-5l2.5-2.5M14.5 9.5L17 7a3.5 3.5 0 0 1 5 5l-2.5 2.5"/><path d="M4 4l16 16"/></svg>',
      tochip: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="10" rx="5"/><path d="M7.5 12h0.01"/></svg>',
      tolink: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    };
    function linkCoords(tok) {
      return { s: +tok.dataset.ls, e: +tok.dataset.le, us: +tok.dataset.lus, ue: +tok.dataset.lue, url: tok.dataset.href || "" };
    }
    function hideLinkPop(now) {
      if (linkHide) { clearTimeout(linkHide); linkHide = null; }
      if (now) { linkPop.classList.remove("open", "pick", "card"); linkTok = null; linkEditing = false; return; }
      linkHide = setTimeout(() => { if (!linkEditing) { linkPop.classList.remove("open"); linkTok = null; } }, 260);
    }
    function placeLinkPop(tok) {
      const r = tok.getBoundingClientRect();
      const w = linkPop.offsetWidth || 260, h = linkPop.offsetHeight || 34;
      let left = r.left, top = r.bottom + 7;
      if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
      if (top + h > window.innerHeight - 12) top = r.top - h - 7;
      linkPop.style.left = Math.max(12, left) + "px"; linkPop.style.top = Math.max(12, top) + "px";
    }
    function showLinkPop(tok) {
      if (!tok || linkEditing) return;
      if (linkHide) { clearTimeout(linkHide); linkHide = null; }
      linkTok = tok;
      const { url } = linkCoords(tok);
      const head = url[0] === "#" ? headingsOf(text, 6).find(h => h.slug === url.slice(1)) : null;
      const full = head ? "§ " + head.title : url;
      const shown = full.length > 52 ? full.slice(0, 50) + "…" : (full || "(no address)");
      const btn = (k, lab) => '<button type="button" class="mde-link-btn" data-act="' + k + '" title="' + lab + '" aria-label="' + lab + '">' + LINK_ICONS[k] + "</button>";
      linkPop.innerHTML = '<a class="mde-link-url" target="_blank" rel="noopener noreferrer">' + esc(shown) + "</a>" +
        '<span class="mde-link-sep"></span>' + btn("open", "Open link") + btn("copy", "Copy address") +
        (readOnly ? "" : btn("edit", "Edit address") + btn("unlink", "Remove link") + (linkChipKind(url) ? btn("tochip", "Turn into a chip") : ""));
      const a = linkPop.querySelector(".mde-link-url");
      const href = safeHref(url); if (href) a.href = href; else a.removeAttribute("href");
      if (href && href[0] === "#") { a.removeAttribute("target"); a.dataset.anchor = href.slice(1); }   // a page-hash jump would leave the editor
      linkPop.classList.remove("pick", "card"); linkPop.classList.add("open"); placeLinkPop(tok);
    }
    function startLinkEdit() {
      if (!linkTok || readOnly) return;
      const { url } = linkCoords(linkTok);
      linkEditing = true;
      linkPop.innerHTML = '<input class="mde-link-input" spellcheck="false" aria-label="Link address">' +
        '<button type="button" class="mde-link-btn" data-act="save" title="Save" aria-label="Save">' +
        '<svg viewBox="0 0 24 24"><path d="M4.5 12.5l5 5 10-11"/></svg></button>';
      const inp = linkPop.querySelector(".mde-link-input");
      inp.value = url; placeLinkPop(linkTok);
      inp.focus(); inp.select();
      const commitUrl = () => {
        if (!linkEditing || !linkTok) return;
        const next = inp.value.trim(), c = linkCoords(linkTok);
        linkEditing = false; hideLinkPop(true);
        if (!next || next === c.url) { refocus(); return; }
        // the url leaf only — the link text and both marker pairs are untouched
        const dest = linkDest(next);
        edit(c.us, c.ue, dest, c.us + dest.length, "link");
      };
      inp.addEventListener("keydown", ev => {
        if (ev.key === "Enter") { ev.preventDefault(); commitUrl(); }
        else if (ev.key === "Escape") { ev.preventDefault(); linkEditing = false; hideLinkPop(true); refocus(); }
      });
      inp.addEventListener("blur", () => setTimeout(commitUrl, 120));
    }
    function removeLinkAt(tok) {
      if (!tok || readOnly) return;
      const c = linkCoords(tok);
      const ltext = text.slice(c.s + 1, c.us - 2);
      hideLinkPop(true);
      edit(c.s, c.e, ltext, c.s + ltext.length, "link");
    }
    /* ----- link chips (1.25.0): the hover card. The same body-mounted bubble, in "card" mode:
       the chip's icon and title (a link), Copy, and on an editable surface Rename and "Turn back
       into a link"; a YouTube chip adds its thumbnail, as Docs' chip card does. */
    function chipCoords(el) { const s = +el.dataset.s; return { s, e: s + (+el.dataset.len || 0), val: el.dataset.lc || "" }; }
    function chipIcoHtml(kind) { return kind && LINK_ICONS_SVG[kind] ? '<span class="chip-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + LINK_ICONS_SVG[kind] + "</svg></span>" : ""; }
    function showChipPop(el) {
      if (!el || linkEditing || pickClose) return;
      if (linkHide) { clearTimeout(linkHide); linkHide = null; }
      linkTok = el;
      const val = el.dataset.lc || "", p = parseLinkChip(val), href = safeHref(p.url);
      const btn = (k, lab, ico) => '<button type="button" class="mde-link-btn" data-act="' + k + '" title="' + lab + '" aria-label="' + lab + '">' + LINK_ICONS[ico] + "</button>";
      let html = '<div class="mde-chip-card-head">' + chipIcoHtml(p.kind) +
        '<a class="mde-link-url mde-chip-card-title" target="_blank" rel="noopener noreferrer">' + esc(linkChipLabel(val)) + "</a>" +
        btn("copen", "Open", "open") + btn("ccopy", "Copy address", "copy") +
        (readOnly ? "" : btn("crename", "Rename chip", "edit") + btn("ctolink", "Turn back into a link", "tolink")) + "</div>";
      if (p.kind === "youtube" && p.id && opts.linkPreviews !== false) html += '<a class="mde-chip-thumb" target="_blank" rel="noopener noreferrer"><img alt="" loading="lazy" src="https://i.ytimg.com/vi/' + encodeURIComponent(p.id) + '/mqdefault.jpg"></a>';
      linkPop.innerHTML = html;
      for (const a of linkPop.querySelectorAll("a")) { if (href) a.href = href; else a.removeAttribute("href"); }
      linkPop.classList.remove("pick"); linkPop.classList.add("open", "card"); placeLinkPop(el);
    }
    function startChipRename(el) {
      if (!el || readOnly) return;
      const c = chipCoords(el), p = parseLinkChip(c.val);
      linkEditing = true; linkPop.classList.remove("card");
      linkPop.innerHTML = '<input class="mde-link-input" spellcheck="true" aria-label="Chip title">' +
        '<button type="button" class="mde-link-btn" data-act="csave" title="Save" aria-label="Save">' +
        '<svg viewBox="0 0 24 24"><path d="M4.5 12.5l5 5 10-11"/></svg></button>';
      const inp = linkPop.querySelector(".mde-link-input");
      inp.value = linkChipLabel(c.val); placeLinkPop(el); inp.focus(); inp.select();
      let done = false;
      const commit = (keep) => {
        if (done) return; done = true;
        linkEditing = false; hideLinkPop(true);
        const next = inp.value.replace(/\s+/g, " ").trim();
        // the chip may have moved (a collaborator typing above it): re-find it by its token
        const tok = "@{link:" + c.val + "}";
        const at = text.slice(c.s, c.e) === tok ? c.s : text.indexOf(tok);
        if (keep || at < 0 || next === linkChipLabel(c.val)) { refocus(); return; }
        const ins = linkChipToken(p.url, next);
        chipMutate([{ s: at, e: at + tok.length, ins }], at + ins.length);
      };
      inp.addEventListener("keydown", ev => {
        if (ev.key === "Enter") { ev.preventDefault(); commit(false); }
        else if (ev.key === "Escape") { ev.preventDefault(); commit(true); }
      });
      inp.addEventListener("blur", () => setTimeout(() => commit(false), 120));
      chipRenameCommit = () => commit(false);
    }
    let chipRenameCommit = null;
    // a chip → "[title](url)": the link parser ends the text at its first "]" and the address at
    // its first ")", so those two are swapped for look-alikes / escaped rather than corrupting it
    function chipToLinkMd(val) {
      const p = parseLinkChip(val);
      return "[" + linkChipLabel(val).replace(/\[/g, "(").replace(/\]/g, ")") + "](" + p.url.replace(/\)/g, "%29").replace(/\s/g, "%20") + ")";
    }
    function chipToLink(el) {
      if (!el || readOnly) return;
      const c = chipCoords(el); hideLinkPop(true);
      if (text.slice(c.s, c.e) !== "@{link:" + c.val + "}") return;
      const md = chipToLinkMd(c.val);
      chipMutate([{ s: c.s, e: c.e, ins: md }], c.s + md.length);
    }
    /* Every chip write (accept the paste offer, convert, rename, back to a link) is one discrete
       undo step through cmtMutate's splices, NOT edit(): edit() widens a ranged replace over any
       emphasis marker whose partner lies outside it (balanceEmphasis), and a Google address holds
       "_" often enough that "…/d/1ab_cd/edit is _great_" would lose an underscore it never owned.
       Suggesting mode has no "suggest a chip", so conversions wait until it is off. */
    function chipMutate(splices, caretAt) {
      if (readOnly || sugPreview) return false;
      if (suggestingOn()) { toast("Turn off suggesting to make chips"); return false; }

      const order = splices.slice().sort((x, y) => y.s - x.s), before = text, done = [];
      fireBeforeDiscreteOp();
      snapshot("chip"); lastType = null; pendInline = null;
      for (const x of order) { text = text.slice(0, x.s) + x.ins + text.slice(x.e); done.push({ at: x.s, del: x.e - x.s, ins: x.ins }); }
      render();
      if (caretAt != null) setCaret(Math.min(caretAt, text.length)); else setCaret(Math.min(selA, text.length), Math.min(selB, text.length));
      fireChangeListeners({ splices: done, before });
      _hostOnInput();
      fireBeforeDiscreteOp();
      return true;
    }
    // Recognised addresses in [lo, hi]: "[text](url)" links and bare addresses, never inside a
    // closed fence, a table, a hidden line, inline code or another chip. A bare address is found on
    // the raw line, not in text tokens: a Google id's "_" can open an emphasis token mid-address.
    const BARE_URL_RE = /https?:\/\/[^\s<>()\[\]{}|"'`]+/g;
    function chipCandidates(lo, hi) {
      const lines = text.split("\n"), hidden = hiddenSourceLines(lines), fence = fenceLines(lines, hidden);
      const inTable = new Array(lines.length).fill(false);
      for (let i = 0; i < lines.length;) { const tr = tableRunEnd(lines, i); if (tr) { for (let k = i; k < tr[1]; k++) inTable[k] = true; i = tr[1]; } else i++; }
      const out = []; let off = 0;
      for (let k = 0; k < lines.length; off += lines[k].length + 1, k++) {
        const ln = lines[k], ls = off, le = off + ln.length;
        if (hidden[k] || fence[k] || inTable[k] || le < lo || ls > hi) continue;
        const busy = [];
        (function walk(content, base) {
          for (const t of parseInline(content, base)) {
            if (t.kind === "link") {
              busy.push([t.s, t.e]);

              if (linkChipKind(t.url) && !/@\{/.test(t.ltext)) { const lt = inlineToPlain(t.ltext).trim(); out.push({ s: t.s, e: t.e, url: t.url.trim(), title: lt && lt !== t.url.trim() ? lt : null }); }
            }
            else if (t.kind === "code" || t.kind === "chip" || t.kind === "img" || t.kind === "comment" || t.kind === "cmark") busy.push([t.s, t.e]);
            else if (t.kind === "style") walk(t.inner, t.openEnd);
            else if (t.kind === "strong" || t.kind === "em" || t.kind === "del") walk(t.inner, t.s + t.mark.length);
          }
        })(ln, ls);
        BARE_URL_RE.lastIndex = 0; let m;
        while ((m = BARE_URL_RE.exec(ln))) {
          // sentence punctuation never ends an address; "*", "_", "~" only when the same mark opens
          // right before it (the address is wrapped in emphasis), since a Drive id may end in "_"
          let url = m[0].replace(/[.,;:!?]+$/, "");
          const pre = ln[m.index - 1];
          if (pre && "*_~".indexOf(pre) >= 0) url = url.replace(new RegExp("\\" + pre + "+[.,;:!?]*$"), "");
          const a = ls + m.index, b = a + url.length;
          if (busy.some(r => a < r[1] && b > r[0])) continue;
          if (linkChipKind(url)) out.push({ s: a, e: b, url, title: null });
        }
      }
      return out.filter(c => c.s >= lo && c.e <= hi).sort((x, y) => x.s - y.s);
    }
    // Convert the candidates in [lo, hi] (all of them in one undo step) once their titles are in.
    async function convertChipsIn(lo, hi, quiet) {
      if (readOnly) return 0;
      const first = chipCandidates(lo, hi);
      if (!first.length) { if (!quiet) toast("No Google or YouTube links here"); return 0; }

      const before = text, titleOf = new Map();
      await Promise.all(first.filter(c => c.title == null).map(c => resolveLinkTitle(c.url).then(t => titleOf.set(c.url, t))));
      if (text !== before) { const d = text.length - before.length; if (hi >= before.length) hi = text.length; else hi = Math.max(lo, hi + d); }
      const cands = chipCandidates(lo, hi);
      if (!cands.length) return 0;
      const splices = cands.map(c => ({ s: c.s, e: c.e, ins: linkChipToken(c.url, c.title != null ? c.title : titleOf.get(c.url)) }));
      // the caret keeps its place in the text around the converted addresses
      let car = selA;
      for (const x of splices) if (x.e <= selA) car += x.ins.length - (x.e - x.s); else if (x.s < selA) car = x.s + x.ins.length + (car - selA);
      if (!chipMutate(splices, Math.max(0, car))) return 0;
      if (!quiet) toast(cands.length === 1 ? "Made 1 chip" : "Made " + cands.length + " chips");
      return cands.length;
    }
    /* A chip's title. opts.resolveLink(url, kind) first (a host that can see the file, e.g. via
       its own Drive access; string | {title} | null, sync or a promise), then, for YouTube only,
       the public oEmbed endpoint (it answers cross-origin; verified 2026-11-29). With
       opts.linkPreviews === false the engine itself never touches the network. Cached per URL;
       a miss is forgotten after a minute so a later paste can try again. null = no title: the
       chip shows its kind ("Google Doc") and Rename sets one. */
    const linkTitleCache = new Map();
    function resolveLinkTitle(url) {
      if (linkTitleCache.has(url)) return linkTitleCache.get(url);
      const k = linkChipKind(url);
      const pr = (async () => {
        if (typeof opts.resolveLink === "function") {
          try {
            const r = await opts.resolveLink(url, k ? k.kind : null);
            const t = typeof r === "string" ? r : (r && r.title);
            if (t && String(t).trim()) return String(t).replace(/\s+/g, " ").trim();
          } catch (_) {}
        }
        if (k && k.kind === "youtube" && opts.linkPreviews !== false && typeof fetch === "function") {
          try {
            const ac = typeof AbortController === "function" ? new AbortController() : null;
            const timer = ac ? setTimeout(() => ac.abort(), 2500) : 0;
            const res = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + k.id), ac ? { signal: ac.signal } : undefined);
            clearTimeout(timer);
            if (res.ok) { const j = await res.json(); if (j && j.title) return String(j.title).replace(/\s+/g, " ").trim(); }
          } catch (_) {}
        }
        return null;
      })();
      linkTitleCache.set(url, pr);
      pr.then(t => { if (t == null) setTimeout(() => { if (linkTitleCache.get(url) === pr) linkTitleCache.delete(url); }, 60000); });
      return pr;
    }
    /* The paste offer, as in Docs: paste a Google or YouTube address on its own and a hint floats
       over it, "tab to replace with [chip]". Tab (or a click on the hint) swaps the address for
       the chip, in its own undo step; any other key, moving the caret, a click elsewhere or a
       collaborator's edit leaves the address as pasted. */
    let chipOffer = null;   // { s, e, caret, url, title, ready }
    const chipHint = document.createElement("div"); chipHint.className = "mde-chip-hint";
    chipHint.setAttribute("role", "status");
    document.body.appendChild(chipHint);
    chipHint.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); if (chipOffer && chipOffer.ready) acceptChipOffer(); });
    function dropChipOffer() { if (!chipOffer) return; chipOffer = null; chipHint.classList.remove("open"); }
    const chipHintScroll = () => { if (chipOffer) showChipHint(); };
    window.addEventListener("scroll", chipHintScroll, true);
    function offerChip(s, url, caret, given) {
      if (readOnly || !linkChipKind(url)) return;
      // only where a chip could live: not in a fence, inline code, a hidden line, or run into text
      if (!chipCandidates(s, s + url.length).some(c => c.s === s && c.e === s + url.length)) return;
      const offer = { s, e: s + url.length, caret, url, title: given || null, ready: true };
      chipOffer = offer;
      showChipHint();
      if (!given) resolveLinkTitle(url).then(t => {
        if (chipOffer !== offer || !t) return;
        offer.title = t; showChipHint();
      });
    }
    // the visible name of the clipboard HTML's link to `url` (Docs puts the file's title there when
    // its chip or a link is copied), or null when it is absent or only repeats the address
    function clipLinkName(html, url) {
      if (!html || html.indexOf("<a") < 0 || typeof DOMParser !== "function") return null;
      try {
        const doc = new DOMParser().parseFromString(html, "text/html");
        for (const a of doc.querySelectorAll("a[href]")) {
          const t = (a.textContent || "").replace(/\s+/g, " ").trim();
          if (a.getAttribute("href").trim() === url && t && t !== url && !/^https?:\/\//.test(t)) return t;
        }
      } catch (_) {}
      return null;
    }
    function showChipHint() {
      const o = chipOffer; if (!o) return;
      const val = linkChipToken(o.url, o.title).slice(7, -1), k = parseLinkChip(val).kind;
      chipHint.innerHTML = '<kbd>tab</kbd><span class="mde-chip-hint-t">to replace with</span><span class="chip chip-link chip-link-' + (k || "web") + '">' + chipIcoHtml(k) + '<span class="chip-t">' + esc(linkChipLabel(val)) + "</span></span>";
      chipHint.classList.add("open");
      const r = rectForOffset(o.e) || surface.getBoundingClientRect();
      const w = chipHint.offsetWidth, h = chipHint.offsetHeight, M = 8;
      let left = Math.min(Math.max(M, r.left - w / 2), window.innerWidth - w - M);
      let top = r.top - h - 8; if (top < M) top = r.bottom + 8;
      chipHint.style.left = left + "px"; chipHint.style.top = top + "px";
    }
    function acceptChipOffer() {
      const o = chipOffer; dropChipOffer();
      if (!o || readOnly || text.slice(o.s, o.e) !== o.url) return false;
      const tok = linkChipToken(o.url, o.title);
      return chipMutate([{ s: o.s, e: o.e, ins: tok }], o.s + tok.length);
    }

    const LP_ICONS = {
      search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
      head:   '<svg viewBox="0 0 24 24"><path d="M6 4v16M18 4v16M6 12h12"/></svg>',
      web:    '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    };
    function domRange(a, b) {
      try { const p = offsetToDom(a), q = offsetToDom(b), r = document.createRange(); r.setStart(p.node, p.offset); r.setEnd(q.node, q.offset); return r; }
      catch (_) { return null; }
    }
    // the words being linked stay shaded while focus sits in the picker's field (the caret's
    // own selection paints nothing once focus leaves the surface). CSS Custom Highlight where
    // the browser has it; without it the picker still works, just unshaded.
    function markPending(a, b) {
      try { if (a !== b && window.CSS && CSS.highlights && window.Highlight) { const r = domRange(a, b); if (r) CSS.highlights.set("mde-link-pending", new Highlight(r)); } } catch (_) {}
    }
    function clearPending() { try { if (window.CSS && CSS.highlights) CSS.highlights.delete("mde-link-pending"); } catch (_) {} }
    function rangeRect(a, b) {
      try {
        const r = domRange(a, b); if (!r) return surface.getBoundingClientRect();
        const p = offsetToDom(a);
        const rs = [...r.getClientRects()].filter(x => x.width > 0), box = rs.length ? rs[0] : r.getBoundingClientRect();
        if (box && (box.width || box.height)) return box;
        const el = p.node.nodeType === 1 ? p.node : p.node.parentElement;
        if (el && el.getBoundingClientRect) return el.getBoundingClientRect();
      } catch (_) {}
      return surface.getBoundingClientRect();
    }
    // The open picker, if any: its target range (rebased by applyRemote, so a collaborator typing
    // elsewhere never cancels the link) and its close(). One picker per editor at a time.
    let pickRange = null, pickClose = null;
    // the picker list comes from the RENDERED headings — the same blocks gotoSlug walks — so a
    // "#" line inside a fence, or below an unclosed one, can never be offered or go missing.
    // A repeated title gets "-2", "-3" (gotoSlug resolves the nth); headingSlug stays the base.
    function docHeadings() {
      const out = [], seen = Object.create(null);
      for (const b of blocks) {
        if (!b.el || !b.el.classList || !b.el.classList.contains("h")) continue;
        const m = text.slice(b.s, b.e).match(/^\s*(#{1,6})\s+([\s\S]*)$/); if (!m) continue;
        const title = headingPlain(m[2]), base = headingSlug(m[2]); if (!title || !base) continue;
        seen[base] = (seen[base] || 0) + 1;
        out.push({ level: m[1].length, title, slug: seen[base] > 1 ? base + "-" + seen[base] : base });
      }
      return out;
    }
    function openLinkPicker(a, b) {
      if (readOnly) return;
      const sel = text.slice(a, b);
      // the inline parser ends link text at its first "]", so such a selection can't be a label
      if (sel.indexOf("]") >= 0) { toast("Link text can’t contain “]”"); return; }
      if (pickClose) pickClose(false);
      hideLinkPop(true);
      const heads = docHeadings();
      const minLvl = heads.reduce((m, h) => Math.min(m, h.level), 6);
      linkEditing = true;
      linkPop.innerHTML =
        '<div class="mde-lp-row"><span class="mde-lp-ico">' + LP_ICONS.search + '</span>' +
        '<input class="mde-lp-input" spellcheck="false" autocomplete="off" aria-label="Link address or heading"' +
        ' placeholder="' + (heads.length ? "Paste a link or search headings" : "Paste a link") + '">' +
        '<button type="button" class="mde-lp-apply" disabled>Apply</button></div>' +
        '<div class="mde-lp-list" role="listbox"></div>';
      linkPop.classList.remove("card"); linkPop.classList.add("open", "pick");
      const inp = linkPop.querySelector(".mde-lp-input"), list = linkPop.querySelector(".mde-lp-list"),
            apply = linkPop.querySelector(".mde-lp-apply");
      pickRange = { a, b };
      const anchorRect = rangeRect(a, b);
      markPending(a, b);
      let rows = [], cur = -1;
      const close = (refocus) => {
        if (pickClose !== close) return;
        pickClose = null; const r = pickRange; pickRange = null;
        clearPending(); hideLinkPop(true);
        if (refocus) { surface.focus({ preventScroll: true }); setCaret(r.a, r.b); }
      };
      pickClose = close;
      const commit = (href, fallbackLabel) => {
        if (pickClose !== close) return;
        const r = pickRange;
        close(false); surface.focus({ preventScroll: true });
        // the linked words THEMSELVES changed under a collaborator: don't guess what to wrap
        if (text.slice(r.a, r.b) !== sel) { toast("Those words changed while linking. Press ⌘K again."); return; }
        const label = sel || String(fallbackLabel).replace(/\]/g, "");
        const ins = "[" + label + "](" + linkDest(href) + ")";
        edit(r.a, r.b, ins, r.a + ins.length, "link");
      };
      const pick = (i) => { const r = rows[i]; if (r) commit(r.href, r.label); };
      const applyTyped = () => { const u = urlTarget(inp.value.trim()); if (u) commit(u, inp.value.trim()); };
      const paintSel = () => list.querySelectorAll(".mde-lp-item").forEach((el, i) => el.classList.toggle("sel", i === cur));
      const draw = () => {
        const q = inp.value.trim(), url = urlTarget(q), ql = q.toLowerCase();
        apply.disabled = !url;
        rows = url ? [{ kind: "web", label: q, title: q, href: url }]
                   : heads.filter(h => !ql || h.title.toLowerCase().includes(ql))
                          .map(h => ({ kind: "head", label: h.title, title: h.title, href: "#" + h.slug, level: h.level }));
        cur = rows.length && (url || ql) ? 0 : -1;
        list.innerHTML = rows.map((r, i) =>
          '<div class="mde-lp-item' + (i === cur ? " sel" : "") + '" role="option" data-i="' + i + '"' +
          (r.level ? ' style="padding-left:' + (10 + (r.level - minLvl) * 14) + 'px"' : "") + '>' +
          '<span class="mde-lp-ico">' + LP_ICONS[r.kind] + '</span><span class="mde-lp-t">' + esc(r.title) + "</span></div>").join("") +
          (!rows.length && q ? '<div class="mde-lp-empty">No heading matches. A link needs a full address, like example.com</div>' : "");
        list.style.display = list.innerHTML ? "" : "none";
        placeLinkPop({ getBoundingClientRect: () => anchorRect });
      };
      const move = (d) => {
        if (!rows.length) return;
        cur = cur < 0 ? (d > 0 ? 0 : rows.length - 1) : (cur + d + rows.length) % rows.length;
        paintSel();
        const el = list.querySelector(".mde-lp-item.sel"); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
      };
      inp.addEventListener("input", draw);
      inp.addEventListener("keydown", ev => {
        if (ev.key === "ArrowDown") { ev.preventDefault(); move(1); }
        else if (ev.key === "ArrowUp") { ev.preventDefault(); move(-1); }
        else if (ev.key === "Enter") { ev.preventDefault(); if (cur >= 0) pick(cur); }
        else if (ev.key === "Escape") { ev.preventDefault(); close(true); }
      });
      // a pointer press anywhere in the picker keeps the field's focus (see the linkPop mousedown
      // guard below); rows act on click, so a touch tap works the same as a mouse
      list.addEventListener("click", ev => { const it = ev.target.closest && ev.target.closest(".mde-lp-item"); if (it) pick(+it.dataset.i); });
      list.addEventListener("mousemove", ev => {
        const it = ev.target.closest && ev.target.closest(".mde-lp-item");
        if (it && +it.dataset.i !== cur) { cur = +it.dataset.i; paintSel(); }
      });
      apply.addEventListener("click", applyTyped);   // mouse, touch, and Enter/Space after Tab
      draw();
      // focus on the next tick: the palette (and a host's toolbar button) refocuses the surface
      // AFTER running the command, which would blur a field focused synchronously and close it
      setTimeout(() => { if (pickClose === close) inp.focus(); }, 0);
    }
    // a press on the picker's padding, icons or empty-state text must not blur its field
    linkPop.addEventListener("mousedown", e => {
      if (!pickClose) return;
      if (!(e.target.closest && e.target.closest(".mde-lp-input, .mde-lp-apply"))) e.preventDefault();
    });
    // focus left the picker entirely (a click away, Tab past Apply): cancel, writing nothing
    linkPop.addEventListener("focusout", () => setTimeout(() => {
      if (pickClose && !linkPop.contains(document.activeElement)) pickClose(false);
    }, 120));
    function gotoSlug(slug) {
      // an exact slug wins ("step-2" may be a real title); else "notes-2" is the 2nd "Notes"
      const dm = /^(.*)-(\d+)$/.exec(slug), hs = [];
      for (const b of blocks) {
        if (!b.el || !b.el.classList || !b.el.classList.contains("h")) continue;
        const m = text.slice(b.s, b.e).match(/^\s*#{1,6}\s+([\s\S]*)$/);
        if (m) hs.push({ b, slug: headingSlug(m[1]) });
      }
      let hit = hs.find(h => h.slug === slug);
      if (!hit && dm) hit = hs.filter(h => h.slug === dm[1])[(+dm[2]) - 1];
      for (const { b } of hit ? [hit] : []) {
        mdeGlideTo(b.el);   // 1.27.0: distance-scaled, not the native smooth scroll (see mdeGlideTo)
        surface.focus({ preventScroll: true }); setCaret(b.e);
        b.el.classList.remove("mde-flash"); void b.el.offsetWidth; b.el.classList.add("mde-flash");
        setTimeout(() => b.el && b.el.classList.remove("mde-flash"), 1600);
        return true;
      }
      return false;
    }
    linkPop.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest(".mde-link-url[data-anchor]"); if (!a) return;
      e.preventDefault(); hideLinkPop(true); openHref("#" + a.dataset.anchor);
    });
    linkPop.addEventListener("mouseenter", () => { if (linkHide) { clearTimeout(linkHide); linkHide = null; } });
    linkPop.addEventListener("mouseleave", () => { if (!linkEditing) hideLinkPop(); });
    linkPop.addEventListener("mousedown", e => {
      const b = e.target.closest && e.target.closest(".mde-link-btn"); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const act = b.dataset.act, tok = linkTok;
      if (act === "open") { const c = linkCoords(tok); hideLinkPop(true); openHref(c.url); }
      else if (act === "copy") { const c = linkCoords(tok); hideLinkPop(true); copyToClipboard(c.url, "Address copied"); }
      else if (act === "edit") startLinkEdit();
      else if (act === "unlink") removeLinkAt(tok);
      else if (act === "tochip") { const c = linkCoords(tok); hideLinkPop(true); convertChipsIn(c.s, c.e, true); }
      else if (act === "copen") { const c = chipCoords(tok); hideLinkPop(true); openHref(parseLinkChip(c.val).url); }
      else if (act === "ccopy") { const c = chipCoords(tok); hideLinkPop(true); copyToClipboard(parseLinkChip(c.val).url, "Address copied"); }
      else if (act === "crename") startChipRename(tok);
      else if (act === "csave") { if (chipRenameCommit) chipRenameCommit(); }
      else if (act === "ctolink") chipToLink(tok);
    });
    surface.addEventListener("mouseover", e => {
      const chip = e.target.closest && e.target.closest(".chip-link");
      if (chip && !cellOf(chip)) { if (chip !== linkTok) showChipPop(chip); else if (linkHide) { clearTimeout(linkHide); linkHide = null; } return; }
      const tok = e.target.closest && e.target.closest(".tok.a");
      if (tok) { if (tok !== linkTok) showLinkPop(tok); else if (linkHide) { clearTimeout(linkHide); linkHide = null; } }
      else if (linkTok) hideLinkPop();
    });
    surface.addEventListener("mouseleave", () => { if (linkTok) hideLinkPop(); });
    surface.addEventListener("click", e => {
      if (e.button !== 0 || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return;
      const tok = e.target.closest && e.target.closest(".tok.a"); if (!tok) return;
      const sel = document.getSelection();
      if (sel && !sel.isCollapsed) return;      // a drag or a double-click selected text: never navigate
      const c = linkCoords(tok);
      if (openHref(c.url)) { e.preventDefault(); e.stopPropagation(); }
    });
    function chipAtCaret() {
      const pos = Math.min(selA, selB);
      for (const el of surface.querySelectorAll(".chip-link")) { const c = chipCoords(el); if (!cellOf(el) && pos >= c.s && pos <= c.e) return el; }
      return null;
    }
    function linkTokAtCaret() {
      const pos = Math.min(selA, selB);
      for (const el of surface.querySelectorAll(".tok.a")) {
        const s = +el.dataset.ls, en = +el.dataset.le;
        if (pos >= s && pos <= en) return el;
      }
      return null;
    }
    function insertRule() {
      if (cellBlock("A rule")) return;
      const c = readSel() || [selA, selB], a = c[0];
      const atBol = a === 0 || text[a - 1] === "\n";
      const ins = (atBol ? "" : "\n") + "---\n";
      edit(a, a, ins, a + ins.length, "block");
    }

    function numberingAt(pos) {
      const lines = text.split("\n"), k = text.slice(0, lineStart(pos)).split("\n").length - 1;
      const m = (lines[k] || "").match(/^( *)(\d+)(\.\s+)/); if (!m) return null;
      const countOf = ls => { const info = computeListMarkers(ls, hiddenSourceLines(ls))[k]; return info ? info.count : 0; };
      const count = countOf(lines);
      let resumeAs = 0;
      if (count === 1) {
        const sim = lines.slice(); sim[k] = m[1] + "2" + lines[k].slice(m[1].length + m[2].length);
        const c2 = countOf(sim); if (c2 > 1) resumeAs = c2;
      }
      return { count, canRestart: count > 1, canContinue: resumeAs > 1, resumeAs, ls: lineStart(pos), m };
    }
    // "Continue numbering": rewrite a fresh run's leading "1." to the number it would resume at,
    // and keep the items below it consecutive. The inverse of restartOrderedList.
    function continueOrderedList() {
      const c = readSel() || [selA, selB], st = numberingAt(c[0]);
      if (!st || !st.canContinue) return false;
      const { ls, m } = st, ds = ls + m[1].length, de = ds + m[2].length, dig = String(st.resumeAs);
      const shift = p => (p >= de ? p + dig.length - m[2].length : p);
      edit(ds, de, dig, shift(c[0]), "block");
      fixOlFollowers(ls);
      return true;
    }
    function restartOrderedList() {
      const c = readSel() || [selA, selB], lr = curLineRange(c[0]);
      const m = text.slice(lr[0], lr[1]).match(/^( *)(\d+)(\.\s+)(.*)$/);
      if (!m) return false;
      const depth = Math.floor(m[1].length / LIST_INDENT);
      let end = lr[1], count = 1, out = m[1] + "1" + m[3] + m[4];
      const firstLen = out.length;
      while (end < text.length) {
        const ns = end + 1; let ne = text.indexOf("\n", ns); if (ne < 0) ne = text.length;
        const ln = text.slice(ns, ne), mm2 = ln.match(/^( *)([-*+])\s+/), mm3 = ln.match(/^( *)(\d+)(\.\s+)(.*)$/);
        if (isListNeutralLine(ln)) { out += "\n" + ln; end = ne; continue; }          // blank / hidden directive — run stays alive
        if (mm2) {
          const d = Math.floor(mm2[1].length / LIST_INDENT);
          if (d <= depth) break;                                                      // same/shallower bullet — run ends
          out += "\n" + ln; end = ne; continue;                                       // deeper bullet — doesn't touch this depth
        }
        if (mm3) {
          const d = Math.floor(mm3[1].length / LIST_INDENT);
          if (d < depth) break;                                                       // shallower — run ends
          if (d > depth) { out += "\n" + ln; end = ne; continue; }                     // deeper — skip over
          count++; out += "\n" + mm3[1] + count + mm3[3] + mm3[4]; end = ne; continue; // same depth — keep consecutive
        }
        break;                                                                          // plain non-list line — run ends
      }
      edit(lr[0], end, out, lr[0] + firstLen, "block");
      return true;
    }

    let rafPending = false;
    document.addEventListener("selectionchange", () => {
      if (suppress || composing) return;
      const s = document.getSelection();
      if (!s || s.rangeCount === 0 || !surface.contains(s.anchorNode)) return;
      if (rafPending) return; rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        if (selInCell()) {
          lastCellEl = cellOf(s.anchorNode); lastCellRange = s.getRangeAt(0).cloneRange();
          if (cellPend && (!s.isCollapsed || cellPend.at !== caretInCell(lastCellEl))) cellPend = null;   // the caret moved on
          syncMenu(); if (wcCaretRefresh) wcCaretRefresh(); if (barRefresh) barRefresh(); return;
        }   // 1.26.0: the count follows a caret into a table's section
        lastCellEl = null; lastCellRange = null; cellPend = null;
        const cur = readSel(); if (!cur) return;
        if (noteAt && (noteAt.seen !== cur[0] || cur[0] !== cur[1])) noteAt = null;
        // moving the caret off the armed offset (or making a selection) disarms a pending format
        if (pendInline && (pendInline.at !== cur[0] || cur[0] !== cur[1])) pendInline = null;
        // likewise the "1. " auto-format undo (1.23.3): it only applies while the caret stays put
        if (olAuto && (olAuto.at !== cur[0] || cur[0] !== cur[1])) olAuto = null;
        if (chipOffer && (chipOffer.caret !== cur[0] || cur[0] !== cur[1])) dropChipOffer();   // 1.25.0
        selA = cur[0]; selB = cur[1]; applyReveal(); syncMenu(); notifyCaret(); if (wcCaretRefresh) wcCaretRefresh(); if (cmtRefresh) cmtSelRefresh();
      });
    });

    /* ============== smart "@" menu + dates + table grid picker ============== */
    const ICON_CAL = '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/></svg>';
    const ICON_TABLE = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9 9.5V19.5M15 9.5V19.5"/></svg>';
    const ICON_FILE = '<svg viewBox="0 0 24 24"><path d="M13.5 3.5H7A2 2 0 0 0 5 5.5v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z"/><path d="M13.5 3.5V9H19"/></svg>';
    const ICON_SPARK = '<svg viewBox="0 0 24 24"><path d="M12 4.5l1.7 4.3 4.3 1.7-4.3 1.7L12 16.5l-1.7-4.3L6 10.5l4.3-1.7z"/><path d="M18.2 15.8l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/></svg>';
    const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
    const pad2 = n => String(n).padStart(2, "0");
    function todayISO() { const t = new Date(); return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()); }
    function isoOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
    function dateOf(iso) { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(iso || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
    // calendar-day arithmetic in LOCAL time (setDate, never ms math), so a DST night is still one day
    function shiftISO(iso, days) { const d = dateOf(iso) || new Date(); d.setDate(d.getDate() + days); return isoOf(d); }
    function fmtDateLabel(iso) {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(iso); if (!m) return iso;
      return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    }

    const fileCache = new Map();            // query → { items } once resolved
    let fileInflight = null;                // the query whose fetch is outstanding
    function fileBase(t) {
      const seg = String(t == null ? "" : t).split(/[\\/]/).pop() || String(t || "");
      return seg.replace(/\.(md|markdown|mdown|txt)$/i, "") || seg;
    }
    function fileChipLabel(target) {
      const dr = drefOf(target); if (dr) return drefInfo(dr).label;
      if (typeof opts.fileLabel === "function") {
        try { const l = opts.fileLabel(target); if (l) return String(l); } catch (_) {}
      }
      return fileBase(target);
    }
    function openFileTarget(target) {
      const dr = drefOf(target); if (dr) { openDref(dr); return; }
      if (typeof opts.onOpenFile === "function") {
        try { if (opts.onOpenFile(target) !== false) return; } catch (_) {}
      }
      openHref(target);
    }
    /* ----- "@" Headings / Tabs (2026-12-12): file chips that name a part of THIS document
       (drefToken / parseDref, module scope). makeTabs hands the editor its tabs as
       opts.docTabs { list(), active(), text(id), open(id, slug), icon(emoji) }; a lone editor
       offers its own headings and no Tabs group. */
    const DT = opts.docTabs && typeof opts.docTabs.list === "function" ? opts.docTabs : null;
    const ICON_HEAD = '<svg viewBox="0 0 24 24"><path d="M6 4v16M18 4v16M6 12h12"/></svg>';
    const ICON_TABREF = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h7v-5"/></svg>';
    function dtTabs() { try { return (DT && DT.list()) || []; } catch (_) { return []; } }
    function dtActive() { try { return DT ? DT.active() : null; } catch (_) { return null; } }
    function drefOf(target) { return parseDref(target, DT ? dtTabs().map(t => t.id) : null); }
    let headMemoText = null, headMemo = [];
    function liveHeads() { if (headMemoText !== text) { headMemo = headTargets(text); headMemoText = text; } return headMemo; }
    // a tab's headings: the live text for the tab on screen, else what makeTabs knows; null = unknown.
    // Memoised per tab on its text, since every render redraws every chip.
    const otherHeads = new Map();
    function headsOfTab(id) {
      if (!DT || id === dtActive()) return liveHeads();
      let md = null; try { md = DT.text(id); } catch (_) {}
      if (typeof md !== "string") return null;
      const m = otherHeads.get(id); if (m && m.md === md) return m.hs;
      const hs = headTargets(md); otherHeads.set(id, { md, hs }); return hs;
    }
    // → { kind "tab"|"head", label, tip, broken, same (in the tab on screen), emoji }
    function drefInfo(r) {
      const act = dtActive(), tabId = r.tab || act, t = DT ? dtTabs().find(x => x.id === tabId) : null;
      const tabTitle = t ? (t.title || "Untitled") : "", same = !DT || tabId === act;
      const stored = r.label || r.slug.replace(/-/g, " ");
      if (!r.slug) return t ? { kind: "tab", label: tabTitle, tip: same ? "This tab" : "Go to the tab " + tabTitle, broken: false, same, emoji: t.emoji || "" }
                            : { kind: "tab", label: r.label || "Deleted tab", tip: "This tab is no longer in the document", broken: true, same: false };
      if (DT && !t) return { kind: "head", label: stored, tip: "The tab this heading was in is no longer in the document", broken: true, same: false };
      const hs = headsOfTab(tabId), h = hs && hs.find(x => x.slug === r.slug), name = h ? h.title : stored;
      const label = same ? name : tabTitle + " ⋅ " + name;
      if (hs && !h) return { kind: "head", label, tip: "“" + name + "” is no longer a heading in " + (same ? "this " + (DT ? "tab" : "document") : tabTitle) + " (renamed or deleted)", broken: true, same };
      return { kind: "head", label, tip: same ? "Go to this heading" : "Go to this heading in " + tabTitle, broken: false, same };
    }
    // a chip element's face: the tab's icon (or the CSS glyph), then the label; muted when broken
    function paintDref(el, r) {
      const d = drefInfo(r);
      el.classList.add("chip-dref", "chip-dref-" + d.kind); el.classList.toggle("chip-broken", d.broken);
      el.title = d.tip; el.textContent = "";
      let g = null; try { g = d.emoji && DT && DT.icon ? DT.icon(d.emoji) : null; } catch (_) {}
      if (g || d.emoji) { const ic = document.createElement("span"); ic.className = "chip-ico"; if (g) ic.innerHTML = g; else ic.textContent = d.emoji; el.appendChild(ic); el.classList.add("chip-has-ico"); }
      const tx = document.createElement("span"); tx.className = "chip-t"; tx.textContent = d.label; el.appendChild(tx);
    }
    // relabel every drawn reference in place (a tab renamed, re-iconed, added or deleted changes
    // no text, so nothing re-renders on its own). makeTabs calls it after each rail redraw.
    function refreshDrefChips() {
      for (const el of surface.querySelectorAll(".chip-file")) {
        const tgt = el.dataset.target != null ? el.dataset.target : ((/^@\{file:([^{}]+)\}$/.exec(el.dataset.chip || "") || [])[1]);
        const r = tgt != null && drefOf(tgt);
        if (r) { el.className = "chip chip-file"; paintDref(el, r); }
      }
    }
    // portable markdown: a live heading of the tab being exported → "[label](#slug)", the shape the
    // link picker's own heading links export in; another tab, a tab, a broken target → the label
    function drefHeadMd(val) {
      const r = drefOf(val); if (!r || !r.slug) return "";
      const d = drefInfo(r); if (d.broken || !d.same) return "";
      return "[" + d.label.replace(/\[/g, "(").replace(/\]/g, ")") + "](#" + r.slug + ")";
    }
    // a click: never a silent no-op — a target that is gone says so
    function openDref(r) {
      const d = drefInfo(r), act = dtActive(), tabId = r.tab || act;
      if (d.broken) { toast(d.tip); return; }
      if (!r.slug) {
        if (tabId !== act) { try { DT.open(tabId, ""); } catch (_) {} }
        else if (blocks[0] && blocks[0].el) mdeGlideTo(blocks[0].el);   // the shared distance-scaled glide
        return;
      }
      if (!DT || tabId === act) { if (!gotoSlug(r.slug)) toast(d.tip); return; }
      Promise.resolve(DT.open(tabId, r.slug)).then(found => {
        if (found === false && dtActive() === tabId) toast("“" + (r.label || r.slug) + "” is no longer a heading in this tab (renamed or deleted)");
      }, () => {});
    }

    let hostFileRows = [];   // the host's last synchronous fileSearch answer, unranked
    function drefItems(q) {
      const ql = String(q || "").toLowerCase().trim(), act = dtActive(), tabs = dtTabs(), heads = [], out = [];
      const add = (tabId, title, hs, ord) => hs.forEach((h, i) => {
        let rk = drefRank(ql, h.title);
        if (rk < 0 && ql && tabId !== act && drefRank(ql, title) >= 0) rk = 3;
        if (rk >= 0) heads.push({ rk, ord, i, tabId, title, h });
      });
      if (!DT) add("", "", liveHeads(), 0);
      else tabs.forEach((t, k) => {
        let hs = headsOfTab(t.id);
        if (!hs) {
          const pre = (t.title || "Untitled") + " ⋅ ";
          hs = hostFileRows.map(f => ({ f, r: drefOf(f.id) })).filter(x => x.r && x.r.slug && x.r.tab === t.id)
                           .map(x => ({ level: 0, slug: x.r.slug, title: x.f.label.startsWith(pre) ? x.f.label.slice(pre.length) : x.f.label }));
        }
        add(t.id, t.title || "Untitled", hs, t.id === act ? -1 : k);
      });
      heads.sort((a, b) => a.rk - b.rk || a.ord - b.ord || a.i - b.i);
      const tabRows = [];
      for (const x of heads.slice(0, ql ? 8 : 5)) out.push({
        group: "Headings", kind: "dref", lab: x.h.title, tok: drefToken(DT ? x.tabId : "", x.h.slug, x.h.title),
        sub: !DT ? "Heading in this document" : x.tabId === act ? "Heading in this tab" : "Heading in " + x.title,
      });
      if (DT) tabs.map((t, k) => ({ t, k, rk: drefRank(ql, t.title || "Untitled") })).filter(x => x.rk >= 0)
        .sort((a, b) => a.rk - b.rk || a.k - b.k).slice(0, ql ? 6 : 5)
        .forEach(x => tabRows.push({ rk: x.rk, group: "Tabs", kind: "dref", lab: x.t.title || "Untitled", emoji: x.t.emoji || "",
          sub: x.t.id === act ? "This tab" : "Tab in this document", tok: drefToken(x.t.id, "", x.t.title || "Untitled") }));

      const tabsFirst = ql && tabRows.length && (!heads.length || tabRows[0].rk < heads[0].rk);
      tabRows.forEach(r => delete r.rk);
      return tabsFirst ? tabRows.concat(out) : out.concat(tabRows);
    }
    function drefMenuIco(it) {
      if (!it.emoji) return it.group === "Tabs" ? ICON_TABREF : ICON_HEAD;
      let g = null; try { g = DT && DT.icon ? DT.icon(it.emoji) : null; } catch (_) {}
      return g || '<span class="at-emoji">' + esc(it.emoji) + "</span>";
    }
    function normFileRows(rows) {
      const out = [];
      for (const r of (rows || [])) {
        if (!r) continue;
        const id = typeof r === "string" ? r : (r.id != null ? String(r.id) : "");
        if (!id) continue;
        out.push({ id, label: String((typeof r === "string" ? "" : r.label) || fileBase(id)), sub: (typeof r === "string" ? "" : r.sub) || "" });
      }
      return out;
    }
    function fileItems(q) {
      if (typeof opts.fileSearch !== "function" && !Array.isArray(opts.fileSearch)) return [];
      const key = q || "";
      // a static array: the host handed over the whole set once, so rank it here
      if (Array.isArray(opts.fileSearch)) return rankFiles(q, hostFileRows = normFileRows(opts.fileSearch));
      if (fileCache.has(key)) return rankFiles(q, fileCache.get(key));
      if (fileInflight !== key) {
        fileInflight = key;
        let res; try { res = opts.fileSearch(q); } catch (_) { res = null; }

        if (res && typeof res.then !== "function") { fileInflight = null; return rankFiles(q, hostFileRows = normFileRows(res)); }
        Promise.resolve(res).then(rows => {
          fileCache.set(key, normFileRows(rows));
          if (fileCache.size > 40) fileCache.delete(fileCache.keys().next().value);
        }).catch(() => fileCache.set(key, [])).then(() => {
          if (fileInflight === key) fileInflight = null;
          // only redraw if the user is still on this query — a stale answer must not replace
          // the menu under a prefix they have already typed past
          const cur = readSel(); const ctx = cur && cur[0] === cur[1] ? atContext(cur[0]) : null;
          if (ctx && (ctx.query || "") === key) syncMenu();
        });
      }
      return [];
    }
    function rankFiles(q, rows) {
      const ql = (q || "").trim();
      if (!ql) return rows.slice(0, 8);
      const scored = [];
      for (const r of rows) {
        // the name and its folder only — an absolute-path match would make nearly every needle
        // a subsequence of nearly every file, since they all share one long prefix
        const sc = Math.max(fuzzy(ql, r.label), fuzzy(ql, r.sub || "") - 2, fuzzy(ql, fileBase(r.id)) - 1);
        if (sc >= 0) scored.push({ r, sc });
      }
      scored.sort((a, b) => b.sc - a.sc);
      return scored.slice(0, 8).map(x => x.r);
    }
    function personOf(name) { return PEOPLE.find(p => p.name === name) || null; }
    // a person may carry { accent, accentBg, accentBorder }; apply as per-chip CSS vars
    function applyAccent(el, name) {
      const p = personOf(name);
      if (!p || !p.accent) return;
      el.classList.add("chip-accent");
      el.style.setProperty("--mde-chip-accent", p.accent);
      if (p.accentBg) el.style.setProperty("--mde-chip-accent-bg", p.accentBg);
      if (p.accentBorder) el.style.setProperty("--mde-chip-accent-border", p.accentBorder);
    }
    function initials(name) { return name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join("").toUpperCase(); }
    function parseDate(q) {
      const s = (q || "").trim().toLowerCase(); if (!s) return null;
      const now = new Date(), yNow = now.getFullYear();
      const mk = d => iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
      const iso = (y, mo, d) => (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) ? { iso: y + "-" + pad2(mo) + "-" + pad2(d), label: fmtDateLabel(y + "-" + pad2(mo) + "-" + pad2(d)) } : null;
      const mIdx = nm => MONTHS.indexOf(nm.slice(0, 3));
      if (s === "today") return mk(now);
      if (s === "tomorrow") { const d = new Date(now); d.setDate(d.getDate() + 1); return mk(d); }
      if (s === "yesterday") { const d = new Date(now); d.setDate(d.getDate() - 1); return mk(d); }
      let m;
      if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return iso(+m[1], +m[2], +m[3]);
      if ((m = s.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/))) { let y = m[3] ? +m[3] : yNow; if (y < 100) y += 2000; return iso(y, +m[1], +m[2]); }
      if ((m = s.match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/))) { const mi = mIdx(m[1]); if (mi >= 0) return iso(m[3] ? +m[3] : yNow, mi + 1, +m[2]); }
      if ((m = s.match(/^(\d{1,2})\s+([a-z]{3,9})\.?(?:,?\s+(\d{4}))?$/))) { const mi = mIdx(m[2]); if (mi >= 0) return iso(m[3] ? +m[3] : yNow, mi + 1, +m[1]); }
      return null;
    }

    const menu = document.createElement("div"); menu.className = "at-menu"; document.body.appendChild(menu);
    let menuOpen = false, atPos = -1, items = [], msel = 0;

    function buildItems(q) {
      const ql = q.toLowerCase().trim();

      if (ql === "ver") return [{ group: "Version", kind: "ver", lab: "md-editor v" + MDE_VERSION, sub: MDE_LAST_CHANGE }];
      const out = [];
      for (const p of PEOPLE) if (!ql || (p.name + " " + (p.email || "")).toLowerCase().includes(ql))
        out.push({ group: "People", kind: "person", lab: p.name, sub: p.email || "", person: p });

      const pd = parseDate(q);
      const anyDate = !ql || "date".startsWith(ql);
      const rel = [["Today", 0], ["Tomorrow", 1], ["Yesterday", -1]].filter(([w]) => anyDate || w.toLowerCase().startsWith(ql));
      if (anyDate || "calendar".startsWith(ql) || "pick".startsWith(ql))
        out.push({ group: "Date", kind: "datepick", lab: "Date", sub: "Pick from a calendar" });
      const relRows = rel.map(([w, n]) => { const t = shiftISO(todayISO(), n); return { group: "Date", kind: "date", lab: w + " — " + fmtDateLabel(t), sub: "Insert date", iso: t }; });
      if (pd && !relRows.some(r => r.iso === pd.iso)) out.push({ group: "Date", kind: "date", lab: pd.label, sub: "Insert date", iso: pd.iso });
      out.push(...relRows);
      if (!ql || "table".startsWith(ql) || "grid".startsWith(ql)) out.push({ group: "Insert", kind: "table", lab: "Table", sub: "Choose a size" });

      hostFileRows = []; const files = fileItems(q);
      out.push(...drefItems(q));
      for (const f of files) if (!drefOf(f.id)) out.push({ group: "Files", kind: "file", lab: f.label, sub: f.sub || f.id, file: f });
      // host @ commands — deliberately invisible on a bare "@"/1-char query: an entry only
      // surfaces once the query is a ≥2-char prefix of its name (typed-toward discovery)
      if (ql.length >= 2) for (const c of ATCMDS)
        if (c.name.toLowerCase().startsWith(ql)) out.push({ group: c.group || "More", kind: "command", lab: c.label || c.name, sub: c.sub || "", cmd: c });
      return out;
    }
    function renderMenu() {
      if (!items.length) { menu.innerHTML = '<div class="at-empty">No matches — keep typing or press Esc</div>'; return; }
      let html = "", lastG = null;
      items.forEach((it, i) => {
        if (it.group !== lastG) { html += '<div class="at-group">' + it.group + "</div>"; lastG = it.group; }
        const avAccent = it.person && it.person.accent ? ' style="background:' + esc(it.person.accent) + '"' : "";
        const left = it.kind === "person"
          ? '<div class="at-avatar"' + avAccent + ">" + esc(initials(it.person.name)) + "</div>"
          : '<div class="at-ico">' + (it.kind === "date" || it.kind === "datepick" ? ICON_CAL
            : it.kind === "command" ? ((it.cmd && it.cmd.svg) || ICON_SPARK)
            : it.kind === "file" ? ICON_FILE
            : it.kind === "dref" ? drefMenuIco(it)
            : it.kind === "ver" ? ICON_SPARK : ICON_TABLE) + "</div>";
        html += '<div class="at-item' + (i === msel ? " sel" : "") + '" data-i="' + i + '">' + left +
          '<div class="at-tw"><div class="at-lab">' + esc(it.lab) + "</div>" + (it.sub ? '<div class="at-sub">' + esc(it.sub) + "</div>" : "") + "</div></div>";
      });
      menu.innerHTML = html;
      menu.classList.toggle("ver", items.length === 1 && !!items[0] && items[0].kind === "ver");
      menu.querySelectorAll(".at-item").forEach(el => {
        el.addEventListener("mousedown", e => { e.preventDefault(); commit(+el.dataset.i); });
        el.addEventListener("mousemove", () => { msel = +el.dataset.i; highlightMenu(); });
      });
    }
    function highlightMenu(scroll) {
      menu.querySelectorAll(".at-item").forEach(el => el.classList.toggle("sel", +el.dataset.i === msel));
      // the arrow keys can walk past the menu's 332px (the Headings / Tabs rows sit low): keep it in view
      const el = scroll && menu.querySelector(".at-item.sel"); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    }
    function caretRect() {
      const s = document.getSelection(); if (!s || !s.rangeCount) return null;
      const r = s.getRangeAt(0).getClientRects()[0] || s.getRangeAt(0).getBoundingClientRect();
      return (r && (r.width || r.height || r.top)) ? r : surface.getBoundingClientRect();
    }
    function placeNear(el) {
      const r = caretRect(); if (!r) return;
      const w = el.offsetWidth || 300, h = el.offsetHeight || 200;
      let left = r.left, top = r.bottom + 6;
      if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
      if (top + h > window.innerHeight - 12) top = r.top - h - 6;
      el.style.left = Math.max(12, left) + "px"; el.style.top = Math.max(12, top) + "px";
    }
    function atContext(caret) {
      let i = caret; const min = Math.max(0, caret - 30);
      while (i > min) {
        const ch = text[i - 1];
        if (ch === "\n" || ch === "}") return null;       // "}": never read back into a chip's title (1.25.0)
        if (ch === "@") {
          if (text[i] === "{") return null;                 // inside a @{...} chip
          const before = i >= 2 ? text[i - 2] : "";
          if (i - 1 === 0 || /[\s(>\-\[]/.test(before)) return { at: i - 1, query: text.slice(i, caret) };
          return null;
        }
        i--;
      }
      return null;
    }
    // "@" typed inside a table cell: the query lives in the cell's DOM, not the model text, so it is
    // read from the caret's text node. Same boundary rule as atContext (start, space, ( > - [).
    let cellAt = null;
    function cellAtContext() {
      const s = document.getSelection(); if (!s || !s.rangeCount || !s.isCollapsed) return null;
      let node = s.focusNode, off = s.focusOffset; const cell = cellOf(node); if (!cell || readOnly) return null;
      if (node.nodeType !== 3) { const prev = node.childNodes[off - 1]; if (!prev || prev.nodeType !== 3) return null; node = prev; off = prev.nodeValue.length; }
      if (node.parentElement && node.parentElement.closest("[data-chip]")) return null;
      const before = node.nodeValue.slice(0, off), i = before.lastIndexOf("@"); if (i < 0) return null;
      const query = before.slice(i + 1);
      if (query[0] === "{" || query.length > 28 || /\s{2,}/.test(query)) return null;
      if (i > 0 && !/[\s(>\-\[]/.test(before[i - 1])) return null;
      return { cell, node, start: i, end: off, query };
    }
    function syncMenu() {
      if (suppress) return;
      if (gridOpen || dpOpen) return;
      if (selInCell()) {
        const cx = cellAtContext(); cellAt = cx;
        if (!cx) { closeMenu(); return; }
        items = buildItems(cx.query).filter(it => it.kind !== "table");   // no table inside a table
        if (!items.length && /\s/.test(cx.query)) { closeMenu(); return; }
        if (!menuOpen) { menuOpen = true; msel = 0; menu.classList.add("open"); }
        msel = Math.min(msel, Math.max(0, items.length - 1));
        renderMenu(); placeNear(menu); return;
      }
      cellAt = null;
      const cur = readSel();
      if (!cur || cur[0] !== cur[1]) { closeMenu(); return; }
      const ctx = atContext(cur[0]);
      if (!ctx) { closeMenu(); return; }
      const query = ctx.query;
      if (/\n/.test(query) || query.length > 28 || /\s{2,}/.test(query)) { closeMenu(); return; }
      items = buildItems(query);
      if (!items.length && /\s/.test(query)) { closeMenu(); return; }
      atPos = ctx.at;
      if (!menuOpen) { menuOpen = true; msel = 0; menu.classList.add("open"); }
      msel = Math.min(msel, Math.max(0, items.length - 1));
      renderMenu(); placeNear(menu);
    }
    function closeMenu() { if (menuOpen) { menuOpen = false; menu.classList.remove("open"); } }
    function cellChipEl(tok) { const t = document.createElement("template"); const m = /^@\{(person|date|file):([^{}]+)\}$/.exec(tok); t.innerHTML = m ? cellChipHtml(m[1], m[2]) : esc(tok); return t.content.firstChild; }
    // replace [range] inside a cell with a chip, caret after it, then reserialize the table
    function cellPutChip(cell, range, tok) {
      if (!cell.isConnected) return;
      range.deleteContents(); const el = cellChipEl(tok); range.insertNode(el);
      const r = document.createRange(); r.setStartAfter(el); r.collapse(true);
      const s = document.getSelection(); suppress = true; s.removeAllRanges(); s.addRange(r); suppress = false;
      syncTable(cell);
    }
    // the live selection when it is in this cell, else its end
    function cellRange(cell) {
      const s = document.getSelection(); if (s && s.rangeCount && cell.contains(s.anchorNode) && cell.contains(s.focusNode)) return s.getRangeAt(0).cloneRange();
      const r = document.createRange(); r.selectNodeContents(cell); r.collapse(false); return r;
    }
    function commitInCell(it) {
      const cx = cellAtContext(); closeMenu(); if (!cx) return;
      const r = document.createRange(); r.setStart(cx.node, cx.start); r.setEnd(cx.node, cx.end);
      if (it.kind === "person") cellPutChip(cx.cell, r, "@{person:" + it.person.name + "}");
      else if (it.kind === "date") cellPutChip(cx.cell, r, "@{date:" + it.iso + "}");
      else if (it.kind === "file") cellPutChip(cx.cell, r, "@{file:" + it.file.id + "}");
      else if (it.kind === "dref") cellPutChip(cx.cell, r, it.tok);
      else if (it.kind === "datepick") openDatePicker(0, 0, null, null, { cell: cx.cell, range: r });
      else if (it.kind === "command") { r.deleteContents(); syncTable(cx.cell); try { it.cmd.run(); } catch (_) {} }
      else if (it.kind === "ver") { r.deleteContents(); r.insertNode(document.createTextNode("md-editor v" + MDE_VERSION)); syncTable(cx.cell); }
    }
    function commit(i) {
      const it = items[i]; if (!it) return;
      if (cellAt) { commitInCell(it); return; }
      const cur = readSel(); const to = cur ? cur[1] : selA, from = atPos;
      if (it.kind === "person") { const tok = "@{person:" + it.person.name + "}"; closeMenu(); edit(from, to, tok, from + tok.length, "chip"); }
      else if (it.kind === "date") { const tok = "@{date:" + it.iso + "}"; closeMenu(); edit(from, to, tok, from + tok.length, "chip"); }
      else if (it.kind === "file") { const tok = "@{file:" + it.file.id + "}"; closeMenu(); edit(from, to, tok, from + tok.length, "chip"); }
      else if (it.kind === "dref") { const tok = it.tok; closeMenu(); edit(from, to, tok, from + tok.length, "chip"); }
      else if (it.kind === "table") { closeMenu(); openGrid(from, to); }
      // "@date" → the calendar; the typed "@date" stays until a day is chosen (as "@table" does)
      else if (it.kind === "datepick") { closeMenu(); openDatePicker(from, to, null); }
      // host command: consume the typed "@query" through the normal edit() path (undo-safe,
      // autosave sees the removal via onInput), then hand control to the host
      else if (it.kind === "command") { closeMenu(); edit(from, to, "", from, "chip"); try { it.cmd.run(); } catch (_) {} }
      // "@ver" — Enter pastes the full version + latest-change readout into the doc. The modal's
      // .at-sub truncates the change note; pasting gives the untruncated text, via the undo-safe edit() path.
      else if (it.kind === "ver") { const tok = "md-editor v" + MDE_VERSION + " — " + MDE_LAST_CHANGE; closeMenu(); edit(from, to, tok, from + tok.length, "chip"); }
    }

    /* ---- table grid-size picker ---- */
    const gridPop = document.createElement("div"); gridPop.className = "grid-pop"; document.body.appendChild(gridPop);
    let gridOpen = false, gridFrom = 0, gridTo = 0, gR = 1, gC = 1; const GMAX = 8;
    function openGrid(from, to) {
      gridFrom = from; gridTo = to; gR = 1; gC = 1; gridOpen = true;
      gridPop.innerHTML = '<div class="grid-cells"></div><div class="grid-label">1 × 1</div>';
      const cells = gridPop.querySelector(".grid-cells");
      cells.style.gridTemplateColumns = "repeat(" + GMAX + ", 17px)";
      for (let r = 0; r < GMAX; r++) for (let c = 0; c < GMAX; c++) {
        const cell = document.createElement("div"); cell.className = "grid-cell"; cell.dataset.r = r + 1; cell.dataset.c = c + 1;
        cell.addEventListener("mousemove", () => { gR = +cell.dataset.r; gC = +cell.dataset.c; paintGrid(); });
        cell.addEventListener("mousedown", e => { e.preventDefault(); insertTable(gR, gC); });
        cells.appendChild(cell);
      }
      paintGrid(); gridPop.classList.add("open"); placeNear(gridPop);
    }
    function paintGrid() {
      gridPop.querySelectorAll(".grid-cell").forEach(c => c.classList.toggle("on", +c.dataset.r <= gR && +c.dataset.c <= gC));
      gridPop.querySelector(".grid-label").textContent = gR + " × " + gC;
    }
    function closeGrid() { if (gridOpen) { gridOpen = false; gridPop.classList.remove("open"); } }
    function insertTable(rows, cols) {
      closeGrid();
      const emptyRow = "|" + " |".repeat(cols);
      const delim = "|" + " --- |".repeat(cols);
      const lines = [emptyRow, delim];
      for (let i = 1; i < rows; i++) lines.push(emptyRow);
      const tbl = lines.join("\n");
      const nlBefore = gridFrom > 0 && text[gridFrom - 1] !== "\n";
      const nlAfter = gridTo < text.length && text[gridTo] !== "\n";
      const ins = (nlBefore ? "\n" : "") + tbl + (nlAfter ? "\n" : "");
      const ts = gridFrom + (nlBefore ? 1 : 0);
      edit(gridFrom, gridTo, ins, ts, "table");
      const w = surface.querySelector('.mtable-wrap[data-s="' + ts + '"]');
      if (w) focusCell(w.querySelector(".mcell"));
    }

    const dpPop = document.createElement("div"); dpPop.className = "date-pop"; document.body.appendChild(dpPop);
    let dpOpen = false, dpFrom = 0, dpTo = 0, dpSel = "", dpY = 0, dpM = 0, dpAnchor = null, dpCell = null;
    // cellTarget = { cell, range } (a typed "@date" in a cell) or { cell, chip } (re-dating a cell chip)
    function openDatePicker(from, to, iso, anchorEl, cellTarget) {
      dpFrom = from; dpTo = to; dpCell = cellTarget || null; dpSel = (iso && dateOf(iso)) ? iso : todayISO(); dpAnchor = anchorEl || null;
      const d = dateOf(dpSel); dpY = d.getFullYear(); dpM = d.getMonth();
      dpOpen = true; paintDatePicker(); dpPop.classList.add("open");
      if (dpAnchor) placeNearEl(dpPop, dpAnchor); else placeNear(dpPop);
    }
    function placeNearEl(el, anchor) {
      const r = anchor.getBoundingClientRect(), w = el.offsetWidth || 280, h = el.offsetHeight || 320;
      let left = r.left, top = r.bottom + 6;
      if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
      if (top + h > window.innerHeight - 12) top = r.top - h - 6;
      el.style.left = Math.max(12, left) + "px"; el.style.top = Math.max(12, top) + "px";
    }
    function paintDatePicker() {
      const first = new Date(dpY, dpM, 1), start = new Date(dpY, dpM, 1 - first.getDay()), today = todayISO();
      let cells = "";
      for (let i = 0; i < 42; i++) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        const iso = isoOf(d);
        const cls = "dp-day" + (d.getMonth() !== dpM ? " out" : "") + (iso === today ? " today" : "") + (iso === dpSel ? " sel" : "");
        cells += '<button type="button" tabindex="-1" class="' + cls + '" data-iso="' + iso + '" aria-label="' + esc(fmtDateLabel(iso)) + '"' + (iso === dpSel ? ' aria-selected="true"' : "") + ">" + d.getDate() + "</button>";
      }
      const title = first.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      dpPop.innerHTML =
        '<div class="dp-head"><div class="dp-title">' + esc(title) + "</div>" +
        '<button type="button" tabindex="-1" class="dp-nav" data-nav="-1" aria-label="Previous month">‹</button>' +
        '<button type="button" tabindex="-1" class="dp-nav" data-nav="1" aria-label="Next month">›</button></div>' +
        '<div class="dp-grid" role="grid">' + ["S", "M", "T", "W", "T", "F", "S"].map(w => '<div class="dp-wd">' + w + "</div>").join("") + cells + "</div>" +
        '<div class="dp-foot"><button type="button" tabindex="-1" class="dp-today">Today</button></div>';
    }
    // one delegated listener: the grid is repainted wholesale on every move
    dpPop.addEventListener("mousedown", e => {
      e.preventDefault(); e.stopPropagation();
      const nav = e.target.closest(".dp-nav"), day = e.target.closest(".dp-day");
      if (nav) { dpMonth(+nav.dataset.nav); return; }
      if (day) { insertDate(day.dataset.iso); return; }
      if (e.target.closest(".dp-today")) insertDate(todayISO());
    });
    function dpMonth(n) {
      const d = new Date(dpY, dpM + n, 1); dpY = d.getFullYear(); dpM = d.getMonth();
      // keep the highlighted day inside the shown month, clamped (Jan 31 → Feb 28)
      const s = dateOf(dpSel), last = new Date(dpY, dpM + 1, 0).getDate();
      dpSel = isoOf(new Date(dpY, dpM, Math.min(s.getDate(), last)));
      paintDatePicker();
    }
    function dpMove(days) {
      dpSel = shiftISO(dpSel, days); const d = dateOf(dpSel); dpY = d.getFullYear(); dpM = d.getMonth();
      paintDatePicker();
    }
    function closeDatePicker() { if (dpOpen) { dpOpen = false; dpAnchor = null; dpPop.classList.remove("open"); } }
    function insertDate(iso) {
      const c = dpCell; dpCell = null;
      closeDatePicker();
      if (c) {
        let r = c.range;
        if (c.chip) { if (!c.chip.isConnected) return; r = document.createRange(); r.selectNode(c.chip); }
        cellPutChip(c.cell, r, "@{date:" + iso + "}"); return;
      }
      const tok = "@{date:" + iso + "}";
      edit(dpFrom, dpTo, tok, dpFrom + tok.length, "chip");
    }

    // Themes are for the full editor only: a tab shell, or a toolbar. A small editor embedded in some other page
    // stays in that page's colours unless it asks (opts.themes:true); opts.themes:false keeps a full editor with a
    // fixed look to light / dark / auto. Such an editor reports a stored theme as its base mode.
    const themesOn = opts.themes == null ? !!opts.toolbar : !!opts.themes;
    function getTheme() { const id = storedTheme(); return themesOn || !isSkin(id) ? id : themeOf(id)[2]; }
    function themeList() { return themesOn ? THEMES : THEMES.slice(0, 3); }
    function setTheme(name) {
      name = themeOf(name)[0];   // an unknown name is "auto"
      storeTheme(name); paintTheme();
      if (typeof opts.onThemeChange === "function") { try { opts.onThemeChange(name, isDark() ? "dark" : "light"); } catch (_) {} }
    }
    // a person's own pick, from any control here: setTheme alone is a host's call and stays out of their preferences
    function pickTheme(name) { setTheme(name); setUserPrefs({ theme: storedTheme() }); }

    function syncSkin() {
      const root = surface.closest && surface.closest(".mde-tabs") || surface.parentElement; if (root) setSkinAttr(root, themesOn ? pageSkin() : null);
      const id = themesOn && pageSkin(); followReading(id === "redline" || id === "expressive" ? id : null);
    }

    let readStop = null;
    function readingWave(cls, upright, W, H, T) {   // W: one wave's length, H: how far it swings, T: its thickness, all px
      const NS = "http://www.w3.org/2000/svg", el = document.createElementNS(NS, "svg"), mk = (n, c) => { const k = document.createElementNS(NS, n); k.setAttribute("class", c); el.appendChild(k); return k; };
      el.setAttribute("class", "mde-wave " + cls); el.setAttribute("aria-hidden", "true"); el.style.setProperty("--mde-wave-t", T + "px");
      const rest = mk("path", "mde-wave-rest"), done = mk("path", "mde-wave-done"), stop = mk("circle", "mde-wave-stop"), c = H + T / 2 + .5, r = T / 2, pt = (a, b) => upright ? b.toFixed(2) + " " + a.toFixed(2) : a.toFixed(2) + " " + b.toFixed(2);
      let len = -1, full = 0;
      return { el, set(n, at) {   // n: the whole line, at: how much of it is read
        n = Math.round(n); if (n < W) { el.style.display = "none"; return; } el.style.display = "";
        if (n !== len) {
          len = n; el.setAttribute(upright ? "height" : "width", n); el.setAttribute(upright ? "width" : "height", 2 * c);
          let d = "M" + pt(r, c - H), h = W / 2, y = -H; for (let x = r; x < n - r; x += h) { d += "C" + pt(x + h * .3642, c + y) + " " + pt(x + h * .6358, c - y) + " " + pt(x + h, c - y); y = -y; }
          done.setAttribute("d", d); full = done.getTotalLength(); stop.setAttribute(upright ? "cx" : "cy", c); stop.setAttribute(upright ? "cy" : "cx", n - r); stop.setAttribute("r", Math.max(1.2, T * .28));
        }
        const waves = Math.ceil((n - 2 * r) / (W / 2)) * (W / 2), x = Math.max(Math.min(W * 1.5, n / 2), Math.min(n, at)), end = x >= n - T * 1.5;
        done.style.strokeDasharray = ((end ? n - 2 * r : x - r) / waves * full).toFixed(1) + " " + (full + 9).toFixed(0);
        rest.setAttribute("d", end ? "" : "M" + pt(x + T * 1.6, c) + "L" + pt(n - r, c)); stop.style.display = end ? "none" : "";
      } };
    }
    function followReading(kind) {
      if ((kind || null) === (readStop ? readStop.kind : null)) { if (readStop) readStop.kick(); return; }
      if (readStop) { readStop.off(); readStop = null; }
      if (!kind) return;
      const wave = kind === "expressive" ? readingWave("mde-wave-bar", false, 30, 2.4, 5) : null, side = wave ? readingWave("mde-wave-side", true, 17, 1.7, 3) : null;
      let raf = 0;
      const kick = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; place(); }); };
      const place = () => {
        if (!surface.isConnected) return;
        const root = surface.closest(".mde-tabs"), box = root && root.querySelector(".mde-tabrail .mde-tab-outline");
        let sc = surface.parentElement; while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll|overlay/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
        sc = sc && !mdeIsPage(sc) ? sc : document.scrollingElement;
        const page = mdeIsPage(sc), r = page ? { top: 0, bottom: window.innerHeight } : sc.getBoundingClientRect();
        let last = surface.lastElementChild; while (last && last.classList.contains("cmh")) last = last.previousElementSibling;
        if (!last) return;
        const done = sc.scrollTop, left = Math.max(0, last.getBoundingClientRect().bottom - r.bottom), read = done + left > 4 ? done / (done + left) : 0;
        if (barEl && !wave) barEl.style.setProperty("--mde-read", read.toFixed(4));
        if (barEl && wave) {
          if (wave.el.previousElementSibling !== barEl) barEl.after(wave.el);
          const w = barEl.clientWidth - 32; if (!root || barEl.parentElement !== root) wave.el.style.top = barEl.offsetTop + barEl.offsetHeight + "px";
          wave.set(w, read * w);
        }
        if (!box) return;
        const links = [...box.querySelectorAll(".mde-tab-hlink")], i = links.findIndex(x => x.classList.contains("active")), hs = i < 0 ? [] : headings.length === links.length && headings[i].el.isConnected ? headings : collectHeadings();
        if (i < 0 || !hs[i]) { box.style.removeProperty("--mde-read-y"); if (side) side.el.remove(); return; }
        const mid = k => links[k].offsetTop + links[k].offsetHeight / 2, line = r.top + 64, a = hs[i].el.getBoundingClientRect().top;
        let f = 0;
        if (hs[i + 1]) f = (line - a) / Math.max(1, hs[i + 1].el.getBoundingClientRect().top - a);
        else if (done + left > 4) { const from = done + a - line, to = done + left; f = to > from ? (done - from) / (to - from) : 1; }   // the last heading: full when the last line is in view
        f = Math.max(0, Math.min(1, f));
        const y = Math.round(mid(i) + f * ((links[i + 1] ? mid(i + 1) : box.offsetHeight) - mid(i)));
        if (!side) { box.style.setProperty("--mde-read-y", y + "px"); return; }
        if (side.el.parentElement !== box) box.appendChild(side.el);
        side.set(box.clientHeight, y);
      };
      const ro = window.ResizeObserver ? new ResizeObserver(kick) : null; if (ro) ro.observe(surface);
      window.addEventListener("scroll", kick, true); window.addEventListener("resize", kick);
      activeHeadingListeners.push(kick); outlineListeners.push(kick);
      readStop = { kind, kick, off() {
        if (wave) { wave.el.remove(); side.el.remove(); }
        window.removeEventListener("scroll", kick, true); window.removeEventListener("resize", kick); if (ro) ro.disconnect(); if (raf) cancelAnimationFrame(raf);
        for (const l of [activeHeadingListeners, outlineListeners]) { const k = l.indexOf(kick); if (k >= 0) l.splice(k, 1); }
        if (barEl) barEl.style.removeProperty("--mde-read"); const b = surface.closest(".mde-tabs"), o = b && b.querySelector(".mde-tab-outline"); if (o) o.style.removeProperty("--mde-read-y");
      } };
      kick();
    }
    if (themesOn) {
      skinEditors.set(surface, { sync: syncSkin, born: Date.now(), seen: false });
      surface.addEventListener("focus", () => { if (pageSkin() !== (document.documentElement.dataset.mdeTheme || null)) paintTheme(); });   // put back on a page another editor has painted plain
    }
    function prefersDark() { return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); }
    function isDark() { const r = document.documentElement; return r.classList.contains("mde-dark") || (getTheme() === "auto" && !r.classList.contains("mde-light") && prefersDark()); }
    function toggleTheme() { pickTheme(isDark() ? "light" : "dark"); }
    paintTheme(); syncSkin();   // honor a prior choice; "auto" is a no-op

    const pal = document.createElement("div"); pal.className = "mde-cmdpal"; document.body.appendChild(pal);
    let palOpen = false, palItems = [], palSel = 0, palStack = [], palQuery = "", palInput = null, palList = null;
    function loadUsage() { try { return JSON.parse(localStorage.getItem("mde-cmd-usage") || "{}") || {}; } catch (_) { return {}; } }
    let palUsage = loadUsage();
    function bumpUsage(id) { palUsage[id] = (palUsage[id] || 0) + 1; try { localStorage.setItem("mde-cmd-usage", JSON.stringify(palUsage)); } catch (_) {} }

    const PAL_COLORS = [["Red", "#c0392b"], ["Orange", "#b9770e"], ["Green", "#1e7d4f"], ["Teal", "#127d82"], ["Blue", "#1f6feb"], ["Purple", "#7b3fb0"], ["Pink", "#c026a6"], ["Slate", "#4b5563"]];
    const PAL_HILITES = [["Yellow", "#fff3a3"], ["Green", "#cde6c4"], ["Blue", "#cfe4ff"], ["Pink", "#ffd6ec"], ["Orange", "#ffe0bd"]];
    const PAL_FONTS = [["Sans", "sans"], ["Serif", "serif"], ["Mono", "mono"], ["Poppins", "poppins"], ["Georgia", "georgia"], ["Times", "times"], ["Arial", "arial"], ["Courier", "courier"]];
    const PAL_SIZES = [["Small", "0.85"], ["Normal", null], ["Large", "1.3"], ["Huge", "1.7"]];
    const swatch = hex => '<span class="mde-cmd-sw" style="background:' + esc(hlPaint(hex)) + '"></span>';
    const subItem = (id, title, run, ico) => ({ id, title, group: "", run, keywords: "", ico: ico || "" });

    // Resolve the tracked cell into a live table context, or null. isConnected guards the case
    // where the table was deleted after the caret last sat in it.
    function paletteCellCtx() {
      const cell = lastCellEl;
      if (!cell || !cell.isConnected || readOnly) return null;
      const wrap = cell.closest(".mtable-wrap");
      if (!wrap || !wrap.isConnected) return null;
      return { wrap, r: +cell.dataset.r, c: +cell.dataset.c, meta: tableMeta(wrap) };
    }
    function rootCommands() {
      const c = [], add = (id, title, group, run, keywords) => c.push({ id, title, group, run, keywords: keywords || "" });
      add("bold", "Bold", "Format", () => toggleInline("b"), "strong weight");
      add("italic", "Italic", "Format", () => toggleInline("em"), "emphasis oblique");
      add("underline", "Underline", "Format", () => toggleUnderline(), "u line under");
      add("strike", "Strikethrough", "Format", () => toggleInline("del"), "del cross out");
      add("code", "Inline code", "Format", () => toggleInline("code"), "monospace ⌘E");
      add("h1", "Heading 1", "Format", () => setHeading(1), "title ⌘⌥1");
      add("h2", "Heading 2", "Format", () => setHeading(2), "subtitle ⌘⌥2");
      add("h3", "Heading 3", "Format", () => setHeading(3), "⌘⌥3");
      add("h0", "Normal text", "Format", () => setNormalText(), "paragraph body plain not a heading ⌘⌥0");
      add("bullets", "Bullet list", "Format", () => togglePrefix(/^(\s*)[-*+]\s+(?!\s*\[(?: |x|X)\]\s)/, "- "), "unordered ul ⇧⌘8");
      add("numbers", "Numbered list", "Format", () => togglePrefix(/^(\s*)\d+\.\s+/, "1. "), "ordered ol ⇧⌘7");
      add("restartnumbering", "Restart numbering", "Format", () => { if (!restartOrderedList()) toast("Put the cursor on a numbered item to restart its numbering"); }, "ordered ol renumber reset restart start count 1 new list");
      add("continuenumbering", "Continue numbering", "Format", () => { if (!continueOrderedList()) toast("Put the cursor on a numbered item that starts at 1 below another list"); }, "ordered ol renumber resume continue previous count keep going");
      add("task", "Checklist", "Format", () => togglePrefix(/^(\s*)[-*+]\s+\[(?: |x|X)\]\s+/, "- [ ] "), "todo checkbox task list ⇧⌘9");
      add("quote", "Quote", "Format", () => togglePrefix(/^(\s*)>\s?/, "> "), "blockquote");
      add("alignleft", "Align left", "Paragraph", () => setParaFmt({ a: "" }), "alignment flush ragged ⇧⌘L");
      add("aligncenter", "Center", "Paragraph", () => setParaFmt({ a: "c" }), "align alignment centre middle title ⇧⌘E");
      add("alignright", "Align right", "Paragraph", () => setParaFmt({ a: "r" }), "alignment flush right ⇧⌘R");
      add("justify", "Justify", "Paragraph", () => setParaFmt({ a: "j" }), "align alignment justified block both edges ⇧⌘J");
      add("indentfirst", "First-line indent", "Paragraph", () => cmd("indentfirst"), "indentation special first line tab paragraph");
      add("indenthanging", "Hanging indent", "Paragraph", () => cmd("indenthanging"), "indentation special hanging bibliography works cited citation mla apa outdent");
      add("indentnone", "No indent", "Paragraph", () => setParaFmt({ f: 0, h: 0 }), "indentation special none remove flush");
      add("color", "Text color…", "Style", () => pushSub("Text color", PAL_COLORS.map(([n, hex]) => subItem("color-" + n, n, () => applyStyle({ c: hex }), swatch(hex))).concat([subItem("color-none", "Default color", () => applyStyle({ c: null }))]), "c"), "colour foreground");
      add("hilite", "Highlight…", "Style", () => pushSub("Highlight", PAL_HILITES.map(([n, hex]) => subItem("hl-" + n, n, () => applyStyle({ bg: hex }), swatch(hex))).concat([subItem("hl-none", "No highlight", () => applyStyle({ bg: null }))]), "bg"), "background marker");
      // Type a colour name ("blue") and get "Blue text" + "Blue highlight" in one step (1.11.0).
      // qonly: they appear only for a typed query, so the empty palette is not 13 swatches longer.
      PAL_COLORS.forEach(([n, hex]) => c.push({ id: "color-" + n.toLowerCase(), title: n + " text", group: "Style", run: () => applyStyle({ c: hex }), keywords: n.toLowerCase() + " text color colour font", ico: swatch(hex), qonly: true }));
      PAL_HILITES.forEach(([n, hex]) => c.push({ id: "hl-" + n.toLowerCase(), title: n + " highlight", group: "Style", run: () => applyStyle({ bg: hex }), keywords: n.toLowerCase() + " highlight background marker", ico: swatch(hex), qonly: true }));

      add("font", "Font…", "Style", () => pushSub("Font",
        PAL_FONTS.map(([n, key]) => subItem("font-" + key, n, () => applyStyle({ f: key })))
          .concat(installedFams.map(f => subItem("font-i-" + f, f, () => applyStyle({ f: f }))))),
        "typeface family");
      add("size", "Font size…", "Style", () => pushSub("Font size", PAL_SIZES.map(([n, v]) => subItem("size-" + n, n, () => applyStyle({ sz: v })))), "scale bigger smaller");
      add("clearfmt", "Clear formatting", "Style", () => clearFormatting(), "remove reset plain ⌘\\");
      add("unwrap", "Unwrap hard-wrapped paragraphs", "Edit", () => unwrapParagraphs(), "join lines reflow line breaks columns wrapped claude soft wrap");
      add("docstyle", "Document styles…", "Style", () => openDocStyles(), "theme font heading table colors defaults");
      add("appearance", "Appearance…", "View", () => openAppearance(), "theme page background sepia font size margins width line spacing reading books aa preferences");
      if (!readOnly)
        // NOT "Theme…" — the View group already owns that word for the light/dark CHROME
        // switch, which is per-browser and writes nothing into the file. These two would be
        // indistinguishable in a search box that shows only the label.
        add("doctheme", "Document theme…", "Style", () => pushSub("Document theme",
          DOC_THEMES.map(t => subItem("doctheme-" + t.id, t.name + (currentDocTheme() === t.id ? "  ✓" : ""), () => applyDocTheme(t.id), t.spec.pg ? swatch(t.spec.pg) : null))),
          "theme preset palette page background paper code block typography style manuscript night typewriter slate default reset");
      // host-gated, same as the toolbar button — absent entirely when no host supplies onHistory
      if (typeof opts.onHistory === "function")
        add("history", "Version history…", "Document", () => opts.onHistory(), "versions snapshots restore revert earlier previous rollback");

      for (const ref of docRefs()) {
        add("docref-" + ref.key, ref.label, "Document",
          () => {
            let v = ref.value;
            try { if (typeof v === "function") v = v(); } catch (_) { v = null; }
            if (v && typeof v.then === "function") v.then(x => x ? copyToClipboard(x, ref.done) : toast("Nothing to copy")).catch(() => toast("Couldn’t copy"));
            else if (v) copyToClipboard(v, ref.done);
            else toast("Nothing to copy");
          }, ref.keywords);
      }
      // Host rows (1.24.0), asked fresh on every render so a row can follow live state (makeTabs:
      // the active tab's quick icons). A throwing or malformed host row is dropped, never fatal.
      if (typeof opts.paletteCommands === "function") {
        let extra = [];
        try { extra = opts.paletteCommands() || []; } catch (_) { extra = []; }
        for (const x of (Array.isArray(extra) ? extra : [])) {
          if (!x || !x.id || !x.title || typeof x.run !== "function") continue;
          c.push({ id: "host-" + x.id, title: String(x.title), group: x.group || "Document", run: x.run, keywords: x.keywords || "", ico: x.ico || "" });
        }
      }

      add("find", "Find…", "Edit", () => openFind(false), "search find look locate text word match ctrl cmd f");
      if (findCanEdit()) add("findreplace", "Find and replace…", "Edit", () => openFind(true), "search replace substitute swap change rename all text word");
      add("table", "Insert table", "Insert", () => { const s = readSel() || [selA, selB]; openGrid(s[0], s[1]); }, "grid");
      add("image", "Insert image…", "Insert", () => pickImage(), "picture photo figure");
      add("link", "Insert link", "Insert", () => insertLink(), "url hyperlink");

      {
        const lt = linkTokAtCaret();
        if (lt) {
          const c = linkCoords(lt);
          add("openlink", "Open link", "Insert", () => openHref(c.url), "url hyperlink go visit follow browser");
          add("copylink", "Copy link address", "Insert", () => copyToClipboard(c.url, "Address copied"), "url hyperlink clipboard");
          if (!readOnly) {
            add("editlink", "Edit link address…", "Insert", () => { showLinkPop(lt); startLinkEdit(); }, "url hyperlink change replace address");
            add("unlink", "Remove link", "Insert", () => removeLinkAt(lt), "url hyperlink unlink strip delete");
            if (linkChipKind(c.url)) add("tochip", "Convert link to chip", "Insert", () => convertChipsIn(c.s, c.e, true), "chip smart google doc sheet slides drive youtube");
          }
        }
      }
      // 1.25.0: link chips — a bare address at the caret, every one in the selection or document,
      // and a chip at the caret (Rename, back to a link), so none of it is hover- or paste-only
      if (!readOnly) {
        const sl = readSel() || [selA, selB], lo = Math.min(sl[0], sl[1]), hi = Math.max(sl[0], sl[1]);
        if (lo === hi && !linkTokAtCaret()) {
          const bare = chipCandidates(lineStart(lo), lo + 4096).find(x => x.s <= lo && lo <= x.e);
          if (bare) add("barechip", "Convert address to chip", "Insert", () => convertChipsIn(bare.s, bare.e, true), "chip smart url link google doc sheet slides drive youtube");
        }
        const span = lo === hi ? [0, text.length] : [lo, hi];
        if (chipCandidates(span[0], span[1]).length)
          add("chipall", lo === hi ? "Convert Google & YouTube links to chips" : "Convert Google & YouTube links in selection to chips", "Insert", () => convertChipsIn(span[0], span[1]), "chip smart all every url links google docs sheets slides drive youtube");
        const ch = chipAtCaret();
        if (ch) {
          add("chiprename", "Rename chip…", "Insert", () => { showChipPop(ch); startChipRename(ch); }, "chip title label edit");
          add("chiptolink", "Turn chip back into a link", "Insert", () => chipToLink(ch), "chip unchip url hyperlink");
        }
      }
      add("rule", "Horizontal rule", "Insert", () => insertRule(), "divider hr line");
      if (!readOnly) {   // "note" and "question" by their own names; the other kinds when they are typed
        const sl = readSel() || [selA, selB], on = calloutsIn(Math.min(sl[0], sl[1]), Math.max(sl[0], sl[1])).map(x => calloutId(x.call));
        CALLOUT_MENU.forEach((id, i) => c.push({ id: "block-" + id, title: CALLOUTS[id][0] + " block" + (on.length && on.every(x => x === id) ? "  \u2713" : ""), group: "Insert", run: () => setCallout(id),
          keywords: id + " " + CALLOUTS[id][4] + " callout block box admonition card", ico: '<span class="mde-cmd-ico mde-co-dot" data-co="' + id + '">' + calloutIcon(id) + "</span>", qonly: i > 1 }));
      }
      add("zoom", "Zoom…", "View", () => pushSub("Zoom", ZOOM_STEPS.map(z => subItem("zoom-" + Math.round(z * 100), Math.round(z * 100) + "%" + (z === zoom ? "  ✓" : ""), () => setZoom(z)))), "scale magnify view");
      add("theme", "Theme…", "View", () => pushSub("Theme", themeList().map(t => subItem("theme-" + t[0], t[1] + (getTheme() === t[0] ? "  ✓" : ""), () => pickTheme(t[0])))), "light dark system night " + THEME_KEYS);
      themeList().forEach(t => c.push({ id: "theme-" + t[0], title: t[1] + (t[0] === "auto" ? " (theme)" : " theme"), group: "View", run: () => pickTheme(t[0]), keywords: THEME_KEYS, qonly: true }));
      if (!(mdeStillMq && mdeStillMq.matches)) add("motion", getUserPrefs().still ? "Turn on motion" : "Turn off motion (petals, rain, spinning shapes)", "View", () => setUserPrefs({ still: getUserPrefs().still ? null : true }), "animation animated moving still reduce calm dizzy accessibility petals rain spin wiggle");
      if (toolbarEnabled) add("promode", getUserPrefs().pro ? "Turn off pro mode (full toolbar)" : "Pro mode (toolbar without the shortcut buttons)", "View", () => setUserPrefs({ pro: getUserPrefs().pro ? null : true }), "toolbar minimal compact simple hide buttons shortcuts");
      add("date", "Insert today's date", "Insert", () => { const cell = activeCell(); if (cell) { cellPutChip(cell, cellRange(cell), "@{date:" + todayISO() + "}"); return; } const s = readSel() || [selA, selB]; const tok = "@{date:" + todayISO() + "}"; edit(s[0], s[1], tok, s[0] + tok.length, "chip"); }, "today calendar");
      add("datepicker", "Insert date…", "Insert", () => { const cell = activeCell(); if (cell) { openDatePicker(0, 0, null, null, { cell, range: cellRange(cell) }); return; } const s = readSel() || [selA, selB]; openDatePicker(s[0], s[1], null); }, "calendar pick choose tomorrow yesterday");
      add("dark", "Toggle dark mode", "View", () => toggleTheme(), "theme night light");
      add("acceptmd", (acceptMd ? "Show raw markdown marks" : "Hide markdown marks (easter egg)"), "View", () => setAcceptMarkdown(!acceptMd), "markdown asterisk raw syntax accept reveal");
      add("copyplain", "Copy clean text", "Export", () => copyCleanAll(), "plain export paste docs");

      add("copymd", "Copy portable markdown", "Export", () => copyPortableAll(), "markdown commonmark plain portable clipboard obsidian export md");
      add("exportmd", "Export portable markdown (.md)", "Export", () => exportPortableAll(), "markdown commonmark file download save portable obsidian export md");

      if (typeof opts.onExportPdf === "function")
        add("exportpdf", "Export to PDF…", "Export", () => opts.onExportPdf(), "pdf print save download paper share");

      if (!readOnly) {
        add("ruler", (isRulerVisible() ? "Hide ruler" : "Show ruler"), "View", () => setRulerVisible(!isRulerVisible()), "margins ruler triangles indent gutter column drag");
        add("colwidth", "Column width…", "Document", () => pushSub("Column width", [
          subItem("cw-fit", "Fit window" + (String(docSpec.w || "").toLowerCase() === "fit" ? "  ✓" : ""), () => setDocStyle(clampDocBox({ w: "fit" }))),
          ...[680, 760, 860, 960, 1100, 1300].map(px =>
            subItem("cw-" + px, px + " px" + (safeNum(docSpec.w, 320, 2400) === px ? "  ✓" : ""), () => setDocStyle(clampDocBox({ w: px })))),
          subItem("cw-reset", "Reset to this app's default", () => setDocStyle({ w: null, ml: null, mr: null })),
        ]), "column width margins page measure narrow wide responsive fit");
      }
      add("toc", "Table of contents", "View", () => toggleTOC(), "outline headings contents navigate sidebar");
      add("wordcount", "Word count", "View", () => openWordCount(), "words characters length statistics count");
      // Suggested edits (1.16.0) — every action here is also on the toolbar / card / right-click
      if (sugEnabled) {
        const nSug = getSugModel().ids.length, atSug = sugIdAtCaret();
        if (!readOnly) add("suggesting", suggesting ? "Stop suggesting (edit directly)" : "Suggesting mode (edits become suggestions)", "Edit", () => setSuggesting(!suggesting), "suggest suggestions track changes tracked review propose redline mode editing");
        if (!readOnly && atSug) {
          add("sugaccept", "Accept suggestion", "Edit", () => acceptSuggestion(atSug), "suggestion track change approve keep");
          add("sugreject", "Reject suggestion", "Edit", () => rejectSuggestion(atSug), "suggestion track change decline discard undo");
        }
        if (nSug) {
          if (!readOnly) {
            add("sugacceptall", "Accept all suggestions", "Edit", () => acceptAllSuggestions(), "suggestions track changes approve keep every all");
            add("sugrejectall", "Reject all suggestions", "Edit", () => rejectAllSuggestions(), "suggestions track changes decline discard every all");
          }
          add("sugpvaccept", "Preview as if accepted", "View", () => enterSugPreview("accept"), "suggestions preview accept all view clean final");
          add("sugpvreject", "Preview as if rejected", "View", () => enterSugPreview("reject"), "suggestions preview reject all view original before");
          add("wcmode", "Word count counts…", "View", () => pushSub("Word count counts", [["As written", "written"], ["If accepted", "accept"], ["If rejected", "reject"]].map(m =>
            subItem("wcmode-" + m[1], m[0] + (wcMode === m[1] ? "  ✓" : ""), () => setWcMode(m[1])))), "word count suggestions accepted rejected written mode");
        }
      }
      if (!readOnly) add("save", "Save", "Document", () => onSave(), "write disk persist store");
      // Comments anchor to pillSel (set while a selection exists), so only offer this with one.
      if (commentsEnabled && !readOnly && selA !== selB)
        add("comment", "Add comment", "Insert", () => openComposer(), "note annotate remark side margin feedback ⌘⌥M");
      // Table structure — CONTEXTUAL, offered only when the caret was last inside a table, since
      // "Delete row" is meaningless anywhere else. These mirror the right-click menu, which until
      // now was the ONLY way to reach them (i.e. they were unsearchable). The ops take an explicit
      // (wrap, r/c) and refocus the table themselves, so they're safe to run while the palette
      // input holds focus.
      const tc = paletteCellCtx();
      if (tc) {
        const chk = (on) => on ? "  ✓" : "";
        if (tc.r >= 1) add("rowabove", "Insert row above", "Table", () => insertRow(tc.wrap, tc.r, -1), "table add new above");
        add("rowbelow", "Insert row below", "Table", () => insertRow(tc.wrap, tc.r, 1), "table add new below");
        add("colleft", "Insert column left", "Table", () => insertCol(tc.wrap, tc.c, -1), "table add new left");
        add("colright", "Insert column right", "Table", () => insertCol(tc.wrap, tc.c, 1), "table add new right");
        if (tc.r >= 1) add("delrow", "Delete row", "Table", () => deleteRow(tc.wrap, tc.r), "table remove drop");
        add("delcol", "Delete column", "Table", () => deleteCol(tc.wrap, tc.c), "table remove drop");
        add("deltable", "Delete table", "Table", () => deleteTable(tc.wrap), "table remove drop");
        add("tablealign", "Align table…", "Table", () => pushSub("Align table",
          [["Left", "l"], ["Center", "c"], ["Right", "r"]].map(p =>
            subItem("ta-" + p[1], p[0] + chk((tc.meta.align || "l") === p[1]), () => setTableMeta(tc.wrap, { align: p[1] })))),
          "table position left center right justify");
        add("cellvalign", "Cell text position…", "Table", () => pushSub("Cell text",
          [["Top", "t"], ["Middle", "m"], ["Bottom", "b"]].map(p =>
            subItem("va-" + p[1], p[0] + chk((tc.meta.valign || "t") === p[1]), () => setTableMeta(tc.wrap, { valign: p[1] })))),
          "table vertical align top middle bottom cell");
      }
      return c;
    }
    function copyCleanAll() {
      const sel = selA !== selB, r = sel ? expandToMarker(selA, selB) : [0, text.length];
      const md = sel ? text.slice(r[0], r[1]) : text;
      copyToClipboard(rangeToPlain(md, sel ? r[0] : 0), sel ? "Selection copied" : "Document copied");
    }
    function fuzzy(q, s) { return paletteFuzzy(q, s); }
    function currentSource() { return palStack.length ? palStack[palStack.length - 1].items : rootCommands(); }

    const HEX_CMDS = [
      ["bg", "Highlight", "highlight background marker hilite", v => applyStyle({ bg: v })],
      ["c", "Text color", "text color colour font ink foreground", v => applyStyle({ c: v })],
      ["pg", "Page color", "page background paper canvas color colour document", v => setDocStyle({ pg: v })],
      ["dc", "Body text color", "body text document ink color colour default", v => setDocStyle({ c: v })],
      ["h", "Heading color", "headings heading title color colour all", v => setDocStyle({ h1c: v, h2c: v, h3c: v })],
      ["h1", "Heading 1 color", "heading h1 title color colour", v => setDocStyle({ h1c: v })],
      ["h2", "Heading 2 color", "heading h2 color colour", v => setDocStyle({ h2c: v })],
      ["h3", "Heading 3 color", "heading h3 color colour", v => setDocStyle({ h3c: v })],
      ["link", "Link color", "link url color colour", v => setDocStyle({ linkc: v })],
      ["cbg", "Code background", "code background fill block color colour", v => setDocStyle({ cbg: v })],
      ["cc", "Code text color", "code text ink color colour", v => setDocStyle({ cc: v })],
      ["thbg", "Table header fill", "table header row fill background color colour", v => setDocStyle({ thbg: v })],
      ["thc", "Table header text", "table header row text ink color colour", v => setDocStyle({ thc: v })],
      ["tband", "Table banding", "table band banding stripe even rows color colour", v => setDocStyle({ tband: v })],
    ];
    // → { hex, typed, rest } for a whole colour, the same with hex null while one is still being typed, or null
    function hexArg(q) {
      let m = /(^|\s)#([0-9a-f]*)(?=\s|$)/i.exec(q); const sharp = !!m;
      if (!m) m = /(^|\s)(?=[0-9a-f]*\d)([0-9a-f]{6}|[0-9a-f]{8})(?=\s|$)/i.exec(q);
      if (!m) return null;
      const rest = (q.slice(0, m.index) + " " + q.slice(m.index + m[0].length)).trim();
      if (!sharp && !rest && !(palStack.length && palStack[palStack.length - 1].hex)) return null;   // "12345678" alone is a search; "highlight ffcc00" is a color
      return { hex: /^(3|4|6|8)$/.test(String(m[2].length)) ? "#" + m[2].toLowerCase() : null, typed: "#" + m[2].toLowerCase(), rest };
    }
    function hexRow(cmd, hex, typed) {
      if (!hex) return { id: "hex-" + cmd[0], off: true, title: cmd[1] + " " + typed + "…", group: cmd[0] === "bg" || cmd[0] === "c" ? "Style" : "This document", run: () => {}, ico: '<span class="mde-cmd-sw blank"></span>' };   // not a colour yet: shown, but Enter waits
      return { id: "hex-" + cmd[0], title: cmd[1] + " " + hex, group: cmd[0] === "bg" || cmd[0] === "c" ? "Style" : "This document", keywords: cmd[2], run: () => cmd[3](hex),
        ico: '<span class="mde-cmd-sw" style="background:' + esc(hex) + '"></span>' };   // exactly the colour typed, never re-tinted
    }
    function hexItems(a) {
      const top = palStack.length ? palStack[palStack.length - 1].hex : null;   // inside "Highlight…" / "Text color…" the target is already chosen
      const cmds = top ? HEX_CMDS.filter(c => c[0] === top) : HEX_CMDS, q = a.rest.toLowerCase();
      if (top || !q) return cmds.map(c => hexRow(c, a.hex, a.typed));
      const words = q.split(/\s+/);   // every word typed must be one of the row's; the row naming fewest others leads
      return cmds.map((c, i) => ({ c, i, ok: words.every(w => (c[1].toLowerCase() + " " + c[2]).split(" ").some(k => k.startsWith(w))), head: c[1].toLowerCase().startsWith(q) ? 0 : 1 }))
        .filter(x => x.ok).sort((x, y) => x.head - y.head || x.i - y.i).map(x => hexRow(x.c, a.hex, a.typed));
    }
    function rankItems(q) {
      const src = currentSource(), hx = q && !readOnly ? hexArg(q) : null;
      if (hx) { const rows = hexItems(hx); if (rows.length) return rows; }
      if (palStack.length) return src.filter(it => !q || fuzzy(q, it.title) >= 0);   // submenu: plain filter
      const scored = [];
      for (const it of src) {
        if (!q && it.qonly) continue;
        const base = q ? Math.max(fuzzy(q, it.title), fuzzy(q, it.keywords) - 1) : 0;
        if (q && base < 0) continue;
        // a title that begins with what was typed leads, over letters scattered through another ("note" in "NOrmal TExt") and over habit
        const starts = q.length > 2 && it.title.toLowerCase().startsWith(q.toLowerCase()) ? 6 : 0;
        scored.push({ it, score: base + starts + Math.min(palUsage[it.id] || 0, 8) * (q ? 0.5 : 1) });
      }
      scored.sort((a, b) => b.score - a.score || a.it.title.localeCompare(b.it.title));
      return scored.map(x => x.it);
    }
    function buildPaletteDom() {
      pal.innerHTML =
        '<div class="mde-cmd-head"><svg class="mde-cmd-mag" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.2-4.2"/></svg>' +
        '<input class="mde-cmd-input" placeholder="Search actions, or a color: highlight #ffcc00" spellcheck="false">' +
        '<button type="button" class="mde-cmd-close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div><div class="mde-cmd-list"></div>';
      palInput = pal.querySelector(".mde-cmd-input"); palList = pal.querySelector(".mde-cmd-list");
      pal.querySelector(".mde-cmd-close").addEventListener("mousedown", e => { e.preventDefault(); closePalette(); });
      palInput.addEventListener("input", () => { palQuery = palInput.value; palSel = 0; renderPalette(); });
      palInput.addEventListener("keydown", onPaletteKey);
    }
    function renderPalette() {
      palItems = rankItems(palQuery.trim());
      let html = "";
      if (palStack.length) html += '<div class="mde-cmd-crumb">‹ ' + esc(palStack[palStack.length - 1].title) + "</div>";
      if (!palItems.length) html += '<div class="mde-cmd-empty">No actions — press Esc</div>';
      let lastG = null;
      palItems.forEach((it, i) => {
        if (it.group && it.group !== lastG) { html += '<div class="mde-cmd-group">' + esc(it.group) + "</div>"; lastG = it.group; }
        html += '<div class="mde-cmd-item' + (i === palSel ? " sel" : "") + (it.off ? " off" : "") + '" data-i="' + i + '">' +
          (it.ico || "") + '<span class="mde-cmd-t">' + esc(it.title) + "</span></div>";
      });
      palList.innerHTML = html;
      palList.querySelectorAll(".mde-cmd-item").forEach(el => {
        el.addEventListener("mousedown", e => { e.preventDefault(); runPalette(+el.dataset.i); });
        el.addEventListener("mousemove", () => { palSel = +el.dataset.i; highlightPalette(); });
      });
      ensurePalVisible();
    }
    function highlightPalette() { palList.querySelectorAll(".mde-cmd-item").forEach(el => el.classList.toggle("sel", +el.dataset.i === palSel)); }
    function ensurePalVisible() { const el = palList && palList.querySelector(".mde-cmd-item.sel"); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); }
    function pushSub(title, items, hex) { palStack.push({ title, items, hex }); palQuery = ""; if (palInput) palInput.value = ""; palSel = 0; renderPalette(); }
    function onPaletteKey(e) {
      if (e.key === "ArrowDown") { e.preventDefault(); if (palItems.length) { palSel = (palSel + 1) % palItems.length; highlightPalette(); ensurePalVisible(); } }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (palItems.length) { palSel = (palSel - 1 + palItems.length) % palItems.length; highlightPalette(); ensurePalVisible(); } }
      else if (e.key === "Enter") { e.preventDefault(); runPalette(palSel); }
      else if (e.key === "Escape") { e.preventDefault(); if (palStack.length) { palStack.pop(); palQuery = ""; palInput.value = ""; renderPalette(); } else closePalette(); }
      else if (e.key === "Backspace" && !palInput.value && palStack.length) { e.preventDefault(); palStack.pop(); palQuery = ""; renderPalette(); }
    }
    function runPalette(i) {
      const it = palItems[i]; if (!it || it.off) return;
      if (!palStack.length) bumpUsage(it.id);
      const before = palStack.length;
      it.run();
      if (palStack.length <= before) closePalette();   // a leaf action ran (no submenu opened)
    }
    // Touch screens (1.19.0): the palette is a full-width sheet hung from the bottom of the toolbar
    // (or the top of what is visible, when the bar has scrolled away) and sized to the VISUAL
    // viewport, so the keyboard never covers it. Same entries, same search; the sheet only changes
    // where it sits and how big its targets are (md-editor.css).
    const PAL_TOUCH = window.matchMedia ? window.matchMedia("(hover: none) and (pointer: coarse)") : null;
    let palSheet = false, palVvBound = false;
    function placePalSheet() {
      if (!palOpen || !palSheet) return;
      const vv = window.visualViewport, vTop = vv ? vv.offsetTop : 0, vH = vv ? vv.height : window.innerHeight;
      const b = barEl && barEl.isConnected ? barEl.getBoundingClientRect() : null;
      const top = Math.round(Math.max(vTop, b && b.height ? b.bottom : vTop));
      pal.style.left = "0px"; pal.style.top = top + "px";
      pal.style.maxHeight = Math.max(140, Math.round(vTop + vH - top - 8)) + "px";
    }
    function openPalette() {
      if (!palList) buildPaletteDom();
      palStack = []; palQuery = ""; palSel = 0; palOpen = true; palInput.value = "";
      palSheet = !!(PAL_TOUCH && PAL_TOUCH.matches);
      pal.classList.toggle("sheet", palSheet);
      pal.classList.add("open"); renderPalette();
      if (palSheet) {
        placePalSheet();
        if (!palVvBound && window.visualViewport) {
          palVvBound = true;
          window.visualViewport.addEventListener("resize", placePalSheet);
          window.visualViewport.addEventListener("scroll", placePalSheet);
        }
      } else {
        pal.style.maxHeight = "";
        const w = pal.offsetWidth || 440;
        pal.style.left = Math.max(12, (window.innerWidth - w) / 2) + "px";
        pal.style.top = Math.min(140, Math.round(window.innerHeight * 0.16)) + "px";
      }
      palInput.focus({ preventScroll: true });
    }

    function closePalette() {
      if (!palOpen) return; palOpen = false; pal.classList.remove("open"); palStack = [];
      refocus();
    }

    const CTX_IC = {
      rowAbove: '<svg viewBox="0 0 24 24"><rect x="4" y="12" width="16" height="7" rx="1.5"/><path d="M12 3.5v5.5M9.4 6.2h5.2"/></svg>',
      rowBelow: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="7" rx="1.5"/><path d="M12 20.5V15M9.4 17.8h5.2"/></svg>',
      colLeft:  '<svg viewBox="0 0 24 24"><rect x="12" y="4" width="7" height="16" rx="1.5"/><path d="M3.5 12h5.5M6.2 9.4v5.2"/></svg>',
      colRight: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="7" height="16" rx="1.5"/><path d="M20.5 12H15M17.8 9.4v5.2"/></svg>',
      trash:    '<svg viewBox="0 0 24 24"><path d="M4.5 6.5h15M9.5 6.2V5h5v1.2M6.8 6.5l.8 13h8.8l.8-13"/></svg>',
      alignL:   '<svg viewBox="0 0 24 24"><path d="M4 6h10M4 12h16M4 18h10"/></svg>',
      alignC:   '<svg viewBox="0 0 24 24"><path d="M7 6h10M4 12h16M7 18h10"/></svg>',
      alignR:   '<svg viewBox="0 0 24 24"><path d="M10 6h10M4 12h16M10 18h10"/></svg>',
      link:     '<svg viewBox="0 0 24 24"><path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 1 0-5-5l-1 1"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 1 0 5 5l1-1"/></svg>',
      comment:  '<svg viewBox="0 0 24 24"><path d="M20 4H4v13h4v3l4-3h8z"/></svg>',
      mag:      '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.2-4.2"/></svg>',
      check:    '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 6.5"/></svg>',
    };
    const ctxMenu = document.createElement("div"); ctxMenu.className = "mde-ctx"; document.body.appendChild(ctxMenu);
    let ctxOpen = false, ctxRows = [], ctxSel = -1, ctxA = 0, ctxB = 0;
    function closeCtx() { if (!ctxOpen) return; ctxOpen = false; ctxMenu.classList.remove("open"); ctxRows = []; ctxSel = -1; }
    function ctxRestoreSel() { refocus(); setCaret(ctxA, ctxA === ctxB ? null : ctxB); }
    function buildCtx(target) {
      const rows = [];
      const cell = cellOf(target) || (target && target.closest ? target.closest(".mcell") : null);
      const wrap = target && target.closest ? target.closest(".mtable-wrap") : null;
      const inCell = !!(wrap && cell) && !readOnly;
      const hasSel = ctxA !== ctxB;
      // a suggestion under the pointer (or the caret) offers its own accept / reject first
      if (sugEnabled && !readOnly && !inCell) {
        const hit = target && target.closest ? target.closest("[data-sug]") : null;
        let sid = hit ? hit.dataset.sug : null;
        if (!sid) { const sg = getSugModel().segs.find(x => ctxA >= x.oe && ctxA <= x.cs); sid = sg ? sg.id : null; }
        if (sid) {
          rows.push({ group: "Suggestion" });
          rows.push({ label: "Accept suggestion", ico: SUG_ICONS.check, run: () => acceptSuggestion(sid) });
          rows.push({ label: "Reject suggestion", ico: SUG_ICONS.x, run: () => rejectSuggestion(sid) });
          rows.push({ sep: true });
        }
      }
      if (inCell) {
        const r = +cell.dataset.r, c = +cell.dataset.c, meta = tableMeta(wrap);
        rows.push({ group: "Table" });
        if (r >= 1) rows.push({ label: "Insert row above", ico: CTX_IC.rowAbove, run: () => insertRow(wrap, r, -1) });
        rows.push({ label: "Insert row below", ico: CTX_IC.rowBelow, run: () => insertRow(wrap, r, 1) });
        rows.push({ label: "Insert column left", ico: CTX_IC.colLeft, run: () => insertCol(wrap, c, -1) });
        rows.push({ label: "Insert column right", ico: CTX_IC.colRight, run: () => insertCol(wrap, c, 1) });
        rows.push({ sep: true });
        if (r >= 1) rows.push({ label: "Delete row", ico: CTX_IC.trash, danger: true, run: () => deleteRow(wrap, r) });
        rows.push({ label: "Delete column", ico: CTX_IC.trash, danger: true, run: () => deleteCol(wrap, c) });
        rows.push({ label: "Delete table", ico: CTX_IC.trash, danger: true, run: () => deleteTable(wrap) });
        // List toggles were keyboard-only (⌘⇧8, and ⌘⇧7 is new) — surface them, since a marker
        // you can't discover may as well not exist. check: reflects the right-clicked LINE, which
        // is why these read the live selection rather than the cell as a whole.
        rows.push({ group: "Cell list" });
        rows.push({ label: "Bulleted list", ico: TB_ICONS.bullets, check: cellLineIsBullet(cell), run: () => cellToggleList(cell, "ul") });
        rows.push({ label: "Numbered list", ico: TB_ICONS.numbers, check: cellLineIsNumber(cell), run: () => cellToggleList(cell, "ol") });
        rows.push({ group: "Align table" });
        const al = meta.align || "l";
        rows.push({ label: "Left", ico: CTX_IC.alignL, check: al === "l", run: () => setTableMeta(wrap, { align: "l" }) });
        rows.push({ label: "Center", ico: CTX_IC.alignC, check: al === "c", run: () => setTableMeta(wrap, { align: "c" }) });
        rows.push({ label: "Right", ico: CTX_IC.alignR, check: al === "r", run: () => setTableMeta(wrap, { align: "r" }) });
        rows.push({ group: "Cell text" });
        const va = meta.valign || "t";
        rows.push({ label: "Top", check: va === "t", run: () => setTableMeta(wrap, { valign: "t" }) });
        rows.push({ label: "Middle", check: va === "m", run: () => setTableMeta(wrap, { valign: "m" }) });
        rows.push({ label: "Bottom", check: va === "b", run: () => setTableMeta(wrap, { valign: "b" }) });
        rows.push({ sep: true });
      } else if (hasSel && !readOnly) {
        rows.push({ group: "Format" });
        rows.push({ label: "Bold", ico: "<b>B</b>", run: () => { ctxRestoreSel(); toggleInline("b"); } });
        rows.push({ label: "Italic", ico: "<i>I</i>", run: () => { ctxRestoreSel(); toggleInline("em"); } });
        rows.push({ label: "Underline", ico: "<u>U</u>", run: () => { ctxRestoreSel(); toggleUnderline(); } });
        rows.push({ label: "Strikethrough", ico: "<s>S</s>", run: () => { ctxRestoreSel(); toggleInline("del"); } });
        rows.push({ label: "Link…", ico: CTX_IC.link, run: () => { ctxRestoreSel(); insertLink(); } });
        if (commentsEnabled) rows.push({ label: "Add comment", ico: CTX_IC.comment, run: () => { ctxRestoreSel(); openComposer(); } });
        rows.push({ sep: true });
      }

      if (!inCell && !readOnly) {
        const num = numberingAt(ctxA);
        if (num && (num.canRestart || num.canContinue)) {
          rows.push({ group: "Numbered list" });
          if (num.canRestart) rows.push({ label: "Restart numbering at 1", ico: TB_ICONS.numbers, run: () => { ctxRestoreSel(); restartOrderedList(); } });
          if (num.canContinue) rows.push({ label: "Continue numbering (" + num.resumeAs + ")", ico: TB_ICONS.numbers, run: () => { ctxRestoreSel(); continueOrderedList(); } });
          rows.push({ sep: true });
        }
      }
      // Clipboard works on the LIVE DOM selection (kept alive by each item's mousedown preventDefault),
      // so it must NOT restore the doc selection — that would move focus out of a table cell.
      if (!readOnly) rows.push({ label: "Cut", run: () => document.execCommand("cut") });
      rows.push({ label: "Copy", run: () => document.execCommand("copy") });
      if (!readOnly) rows.push({ label: "Paste", run: () => ctxPaste() });
      rows.push({ sep: true });
      rows.push({ label: "More actions…", ico: CTX_IC.mag, run: () => openPalette() });
      return rows;
    }
    function ctxPaste() {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(t => { if (t) document.execCommand("insertText", false, t); }).catch(() => {});
      } else { try { document.execCommand("paste"); } catch (_) {} }
    }
    function renderCtx() {
      let html = ""; ctxRows.forEach((row, i) => {
        if (row.sep) { html += '<div class="mde-ctx-sep"></div>'; return; }
        if (row.group) { html += '<div class="mde-ctx-group">' + esc(row.group) + "</div>"; return; }
        html += '<div class="mde-ctx-item' + (row.danger ? " danger" : "") + (i === ctxSel ? " sel" : "") + '" data-i="' + i + '">' +
          '<span class="mde-ctx-ico">' + (row.ico || "") + '</span><span class="mde-ctx-t">' + esc(row.label) + "</span>" +
          (row.check ? '<span class="mde-ctx-chk">' + CTX_IC.check + "</span>" : "") + "</div>";
      });
      ctxMenu.innerHTML = html;
      ctxMenu.querySelectorAll(".mde-ctx-item").forEach(el => {
        el.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); runCtx(+el.dataset.i); });
        el.addEventListener("mousemove", () => { ctxSel = +el.dataset.i; highlightCtx(); });
      });
    }
    function highlightCtx() { ctxMenu.querySelectorAll(".mde-ctx-item").forEach(el => el.classList.toggle("sel", +el.dataset.i === ctxSel)); }
    function runCtx(i) { const row = ctxRows[i]; if (!row || !row.run) return; closeCtx(); try { row.run(); } catch (_) {} }
    function openCtx(x, y, rows) {
      ctxRows = rows; if (!ctxRows.length) return;
      ctxSel = -1; ctxOpen = true; renderCtx(); ctxMenu.classList.add("open");
      const w = ctxMenu.offsetWidth || 220, h = ctxMenu.offsetHeight || 260;
      let left = x, top = y;
      if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
      if (top + h > window.innerHeight - 8) top = Math.max(8, y - h);
      ctxMenu.style.left = Math.max(8, left) + "px"; ctxMenu.style.top = Math.max(8, top) + "px";
    }
    // a host-built row list at a point (the toolbar's Suggestions menu). Opened on the next tick, so
    // the very mousedown that asked for it does not reach the outside-click closer below.
    function openCtxRows(x, y, rows) {
      if (!rows || !rows.length) return;
      setTimeout(() => {
        const sel = readSel(); ctxA = sel ? sel[0] : selA; ctxB = sel ? sel[1] : selB;
        ctxRows = rows; ctxSel = -1; ctxOpen = true; renderCtx(); ctxMenu.classList.add("open");
        const w = ctxMenu.offsetWidth || 220, h = ctxMenu.offsetHeight || 200;
        let left = x, top = y;
        if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
        if (top + h > window.innerHeight - 8) top = Math.max(8, y - h);
        ctxMenu.style.left = Math.max(8, left) + "px"; ctxMenu.style.top = Math.max(8, top) + "px";
      }, 0);
    }

    surface.addEventListener("contextmenu", e => {
      const sel = readSel(); ctxA = sel ? sel[0] : selA; ctxB = sel ? sel[1] : selA;
      const rows = buildCtx(e.target);
      if (!rows.some(r => r.group)) return;
      e.preventDefault(); openCtx(e.clientX, e.clientY, rows);
    });
    document.addEventListener("mousedown", e => { if (ctxOpen && !ctxMenu.contains(e.target)) closeCtx(); });
    document.addEventListener("keydown", e => {
      if (!ctxOpen) return;
      const idxs = ctxRows.map((r, i) => (r.sep || r.group) ? -1 : i).filter(i => i >= 0);
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCtx(); refocus(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); const p = idxs.indexOf(ctxSel); ctxSel = idxs[(p + 1) % idxs.length]; highlightCtx(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); const p = idxs.indexOf(ctxSel); ctxSel = idxs[(p - 1 + idxs.length) % idxs.length]; highlightCtx(); }
      else if (e.key === "Enter" && ctxSel >= 0) { e.preventDefault(); e.stopPropagation(); runCtx(ctxSel); }
      else if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete") { closeCtx(); }  // any real input dismisses (and proceeds normally)
    }, true);

    document.addEventListener("mousedown", e => {
      if ((menuOpen && !menu.contains(e.target)) || (gridOpen && !gridPop.contains(e.target) && !surface.contains(e.target))) { closeMenu(); closeGrid(); }
      if (dpOpen && !dpPop.contains(e.target)) closeDatePicker();
      if (palOpen && !pal.contains(e.target)) closePalette();
    }, true);
    const stage = scrollParent || surface.closest(".editor-stage") || surface.parentElement;
    if (stage) stage.addEventListener("scroll", () => { closeMenu(); closeGrid(); closeDatePicker(); });
    function dismiss() { closeMenu(); closeGrid(); closeDatePicker(); closePalette(); if (typeof hideSugCard === "function" && sugCardEl) hideSugCard(); }

    const commentsEnabled = !!opts.comments;
    const resolveAvatar = typeof opts.resolveAvatar === "function" ? opts.resolveAvatar : null;
    function normCmtUser(u) {
      u = u || {};
      const id = (u.id != null && String(u.id)) ? String(u.id) : "local";
      const name = (u.name != null && String(u.name)) ? String(u.name) : "Me";
      return { id, name, color: u.color || null };
    }
    let cmtUser = normCmtUser(opts.user);
    const commentListeners = [];
    let cmtModel = null, cmtModelKey = null, cmtSig = "";
    // model is cached on `text` (the change key): recompute only when the source actually changes
    function getCmtModel() { if (cmtModelKey !== text) { cmtModel = scanCmtModel(text); cmtModelKey = text; } return cmtModel; }
    function cmtSignature(m) {
      let s = "";
      for (const c of m.comments) s += c.id + c.state + (m.anchors.has(c.id) ? "1" : "0") + "\x04" + (c.body || "") + "\x01";   // body IS in the sig so an author edit rebuilds the card
      s += "\x02";
      for (const r of m.reactions) s += r.id + "\x03" + r.emoji + "\x03" + r.users.length + "\x01";
      return s;
    }
    // render-tail hook: repaint highlights on the fresh leaves, keep the rail in sync (rebuild on
    // a model change, otherwise just reposition as offsets shift), and fire onCommentsChange.
    function onCmtRender() {
      if (!commentsEnabled && !commentListeners.length) return;
      const sig = cmtSignature(getCmtModel());
      if (commentsEnabled) {
        paintCmtHl();
        if (cmtPending) markCmtPending();   // the render replaced the shaded nodes
        if (sig !== cmtSig) renderCmtRail(); else positionCmtRail();
      }
      if (sig !== cmtSig) { cmtSig = sig; for (let i = 0; i < commentListeners.length; i++) { try { commentListeners[i](); } catch (_) {} } }
    }
    cmtRefresh = onCmtRender;
    // read API — offsets (from/to) are volatile across edits (documented on ed.getComments)
    function apiGetComments() {
      const m = getCmtModel();
      const first = id => { const a = m.anchors.get(id); return (a && a.length) ? a[0] : null; };
      const quote = id => { const r = first(id); return r ? inlineToPlain(text.slice(r.a, r.b)) : ""; };
      return {
        comments: m.comments.map(c => { const r = first(c.id); return { id: c.id, state: c.state, authorId: c.authorId, authorName: c.authorName, ts: c.ts, body: c.body, from: r ? r.a : null, to: r ? r.b : null, quote: quote(c.id) }; }),
        reactions: m.reactions.map(rc => { const r = first(rc.id); return { id: rc.id, emoji: rc.emoji, users: rc.users.map(u => ({ id: u.id, name: u.name, ts: u.ts })), from: r ? r.a : null, to: r ? r.b : null }; }),
      };
    }

    /* ----- mutation ops. Each op is a SINGLE snapshot + text mutation + render (one undo),
       built from splices applied highest-offset-first. Metadata lines are placed ADJACENT to
       the anchor's line so a collab binding's single-range diff stays local (never doc-spanning).
       lastType is reset so a following keystroke never coalesces into the op's undo. A binding
       may register onBeforeDiscreteOp → undoManager.stopCapturing() to keep quick ops separate. */
    const discreteOpListeners = [];
    function fireBeforeDiscreteOp() { for (let i = 0; i < discreteOpListeners.length; i++) { try { discreteOpListeners[i](); } catch (_) {} } }
    let cmtIdSeed = 0;
    function mintId() {
      const B = "0123456789abcdefghijklmnopqrstuvwxyz";
      const rand = () => { let r = ""; for (let i = 0; i < 4; i++) r += B[Math.floor(Math.random() * 36)]; return r; };
      const t = Date.now().toString(36); let id = t + rand();
      const m = getCmtModel();
      const taken = x => m.anchors.has(x) || m.comments.some(c => c.id === x) || m.reactions.some(r => r.id === x);
      while (taken(id)) id = t + ((cmtIdSeed = (cmtIdSeed + 1) & 0xffff).toString(36)) + rand();
      return id;
    }
    function cmtMutate(splices, type, caretFn) {
      fireBeforeDiscreteOp();
      snapshot(type);
      // highest offset first; at an equal offset, a higher `ord` is applied first (ends up further
      // RIGHT) so an appended metadata line always lands OUTSIDE the close marker, never inside it.
      splices.sort((x, y) => y.at - x.at || (y.ord || 0) - (x.ord || 0));
      for (const s of splices) text = text.slice(0, s.at) + (s.ins || "") + text.slice(s.at + (s.del || 0));
      render();
      const car = caretFn ? caretFn() : null;
      if (car != null) setCaret(car[0], car[1] == null ? car[0] : car[1]);
      else setCaret(Math.min(selA, text.length), Math.min(selB, text.length));
      lastType = null;   // a discrete op never coalesces with following typing
      onInput();
    }
    const mdcLine = (id, state, u, ts, body) => "%%mdc:" + escMeta(id) + "|" + state + "|" + escMeta(u.id) + "|" + escMeta(u.name) + "|" + escMeta(ts) + "|" + escMeta(body) + "%%";
    const mdrLine = (id, emoji, users) => "%%mdr:" + escMeta(id) + "|" + escMeta(emoji) + "|" + users.map(u => escMeta(u.id) + "," + escMeta(u.name) + "," + escMeta(u.ts)).join(";") + "%%";
    // a splice removing a whole logical line [off, le] PLUS one adjacent newline — the trailing
    // one normally, but the PRECEDING one for the last line (so an appended metadata line leaves
    // no stray blank line behind).
    function wholeLineDel(off, le) {
      if (le < text.length) return { at: off, del: le + 1 - off };
      if (off > 0) return { at: off - 1, del: le - (off - 1) };
      return { at: off, del: le - off };
    }
    // push splices that remove the whole metadata line(s) matching `pred`
    function metaLineSplices(pred) {
      const out = []; let off = 0;
      for (const ln of text.split("\n")) { const le = off + ln.length; if (pred(ln)) out.push(wholeLineDel(off, le)); off = le + 1; }
      return out;
    }
    // push splices that strip every anchor marker (both of each pair) for `id`
    function anchorSplices(id, m) {
      const out = []; const pairs = (m || getCmtModel()).anchors.get(id) || [];
      const oL = id.length + 5, cL = id.length + 6;   // "@{c:"+id+"}" / "@{/c:"+id+"}"
      for (const p of pairs) { out.push({ at: p.b, del: cL }); out.push({ at: p.a - oL, del: oL }); }
      return out;
    }
    // snap a comment endpoint out of an inline `code` span (the code inner is one literal leaf)
    function snapOutOfCode(a, b) {
      let off = 0;
      for (const ln of text.split("\n")) {
        for (const t of parseInline(ln, off)) if (t.kind === "code") {
          if (a > t.s && a < t.e) a = (a - t.s <= t.e - a) ? t.s : t.e;
          if (b > t.s && b < t.e) b = (b - t.s <= t.e - b) ? t.s : t.e;
        }
        off += ln.length + 1;
      }
      return [a, b];
    }
    // per-line anchor segments of [lo,hi): reuse lineSegments (hidden/meta/hr excluded, block
    // prefix trimmed), then drop any line inside a table run and snap out of emphasis/code.
    function cmtSegments(lo, hi) {
      const base = lineSegments(lo, hi); if (!base.length) return [];
      const lines = text.split("\n"); const { starts, at } = lineTable(lines);
      const inTable = new Array(lines.length).fill(false);
      for (let i = 0; i < lines.length;) { const tr = tableRunEnd(lines, i); if (tr) { for (let k = i; k < tr[1]; k++) inTable[k] = true; i = tr[1]; } else i++; }
      const out = [];
      for (let seg of base) {
        if (inTable[at(seg[0])]) continue;
        let [sa, sb] = snapMarks(seg[0], seg[1]);
        const c = snapOutOfCode(sa, sb); sa = c[0]; sb = c[1];
        if (sa < sb) out.push([sa, sb]);
      }
      return out;
    }
    function anchorInsertSplices(id, segs) {
      const splices = [];
      for (const [sa, sb] of segs) { splices.push({ at: sb, ins: "@{/c:" + id + "}" }); splices.push({ at: sa, ins: "@{c:" + id + "}" }); }
      return splices;
    }
    // where to drop a metadata line: right after the line containing `pos` (adjacency keeps
    // the collab diff local). Returns a splice inserting `line`.
    function metaInsertSplice(pos, line) {
      const nl = text.indexOf("\n", pos);
      // ord:1 → at the doc-end append case (same offset as the close marker) the metadata sorts
      // OUTSIDE the marker, never between the text and its close marker.
      return nl < 0 ? { at: text.length, ins: "\n" + line, ord: 1 } : { at: nl + 1, ins: line + "\n" };
    }
    function addCommentOp(a, b, body) {
      if (readOnly || !commentsEnabled) return null;
      const c = (a == null) ? [selA, selB] : [a, b];
      let lo = Math.min(c[0], c[1]), hi = Math.max(c[0], c[1]);
      if (lo === hi) { const w = wordRangeAt(lo); lo = w[0]; hi = w[1]; }
      const segs = cmtSegments(lo, hi); if (!segs.length) return null;
      const id = mintId(), ts = new Date().toISOString();
      const splices = anchorInsertSplices(id, segs);
      splices.push(metaInsertSplice(segs[segs.length - 1][1], mdcLine(id, "o", cmtUser, ts, body || "")));
      cmtMutate(splices, "cmt", () => { const pr = getCmtModel().anchors.get(id); return pr && pr.length ? [pr[0].a] : null; });
      return id;
    }
    // Reply to a thread (1.12.0). Anyone who can comment can reply, to their own comment or to
    // someone else's. The line lands right after the thread's last line, so a thread stays one
    // contiguous block of metadata.
    function addReplyOp(parentId, body) {
      if (readOnly || !commentsEnabled) return null;
      body = String(body || "").trim(); if (!body) return null;
      const m = getCmtModel(); const par = m.comments.find(x => x.id === parentId && !x.parent); if (!par) return null;
      let off = 0, lastAt = -1;
      for (const ln of text.split("\n")) {
        const mm = MDC_LINE_RE.exec(ln);
        if (mm && (unescMeta(splitMeta(mm[1], "|")[0] || "") === parentId || mdcReplyParent(ln) === parentId)) lastAt = off;
        off += ln.length + 1;
      }
      if (lastAt < 0) return null;
      const id = mintId();
      cmtMutate([metaInsertSplice(lastAt, mdcLine(id, ">" + parentId, cmtUser, new Date().toISOString(), body))], "cmt");
      return id;
    }
    function setCommentState(id, state) {
      if (readOnly || !commentsEnabled) return false;
      const c = getCmtModel().comments.find(x => x.id === id); if (!c || c.parent) return false;   // a thread resolves as a whole
      const splices = []; let off = 0, done = false;
      for (const ln of text.split("\n")) {
        const le = off + ln.length; const mm = MDC_LINE_RE.exec(ln);
        if (mm && unescMeta(splitMeta(mm[1], "|")[0] || "") === id) { splices.push({ at: off, del: le - off, ins: mdcLine(id, state, { id: c.authorId, name: c.authorName }, c.ts, c.body) }); done = true; break; }
        off = le + 1;
      }
      if (!done) return false;
      cmtMutate(splices, "cmt"); return true;
    }
    // edit a comment's body in place (author-only) — rewrites its %%mdc%% line, keeping state/author/ts.
    function setCommentBody(id, body) {
      if (readOnly || !commentsEnabled) return false;
      const c = getCmtModel().comments.find(x => x.id === id); if (!c) return false;
      if (c.authorId !== cmtUser.id) return false;   // only the comment's author may edit it
      const splices = []; let off = 0, done = false;
      for (const ln of text.split("\n")) {
        const le = off + ln.length; const mm = MDC_LINE_RE.exec(ln);
        if (mm && unescMeta(splitMeta(mm[1], "|")[0] || "") === id) { splices.push({ at: off, del: le - off, ins: mdcLine(id, c.parent ? ">" + c.parent : c.state, { id: c.authorId, name: c.authorName }, c.ts, body) }); done = true; break; }
        off = le + 1;
      }
      if (!done) return false;
      cmtMutate(splices, "cmt"); return true;
    }
    function deleteCommentOp(id) {
      if (readOnly || !commentsEnabled) return false;
      const m = getCmtModel(); const c = m.comments.find(x => x.id === id); if (!c) return false;
      if (c.parent) {   // a reply: only its author removes it, and only its own line goes
        if (c.authorId !== cmtUser.id) return false;
        cmtMutate(metaLineSplices(ln => { const mm = MDC_LINE_RE.exec(ln); return !!(mm && unescMeta(splitMeta(mm[1], "|")[0] || "") === id); }), "cmt"); return true;
      }
      // a thread: the comment and every reply to it
      const splices = metaLineSplices(ln => { const mm = MDC_LINE_RE.exec(ln); return !!(mm && (unescMeta(splitMeta(mm[1], "|")[0] || "") === id || mdcReplyParent(ln) === id)); });
      // keep the anchors only if a reaction still references this id; else strip them
      if (!m.reactions.some(r => r.id === id && r.users.length)) for (const s of anchorSplices(id, m)) splices.push(s);
      cmtMutate(splices, "cmt"); return true;
    }
    function replaceOrRemoveMdrLine(splices, id, emoji, users) {
      let off = 0;
      for (const ln of text.split("\n")) {
        const le = off + ln.length; const mm = MDR_LINE_RE.exec(ln);
        if (mm) { const p = splitMeta(mm[1], "|"); if (unescMeta(p[0] || "") === id && unescMeta(p[1] || "") === emoji) {
          if (users.length) splices.push({ at: off, del: le - off, ins: mdrLine(id, emoji, users) });
          else splices.push(wholeLineDel(off, le));
          return;
        } }
        off = le + 1;
      }
    }
    function toggleReactionOnId(id, emoji, m) {
      const ts = new Date().toISOString(); const splices = [];
      const react = m.reactions.find(r => r.id === id && r.emoji === emoji);
      if (react) {
        const has = react.users.some(u => u.id === cmtUser.id);
        const users = has ? react.users.filter(u => u.id !== cmtUser.id) : react.users.concat([{ id: cmtUser.id, name: cmtUser.name, ts }]);
        replaceOrRemoveMdrLine(splices, id, emoji, users);
        if (!users.length && !m.comments.some(c => c.id === id) && !m.reactions.some(r => r.id === id && r.emoji !== emoji && r.users.length)) for (const s of anchorSplices(id, m)) splices.push(s);
      } else {
        const pairs = m.anchors.get(id) || []; if (!pairs.length) return null;
        splices.push(metaInsertSplice(pairs[pairs.length - 1].b, mdrLine(id, emoji, [{ id: cmtUser.id, name: cmtUser.name, ts }])));
      }
      cmtMutate(splices, "cmt"); return id;
    }
    function toggleReactionOp(a, b, emoji) {
      if (readOnly || !commentsEnabled || !emoji) return null;
      const m = getCmtModel();
      if (typeof a === "string") { return m.anchors.has(a) ? toggleReactionOnId(a, emoji, m) : null; }
      let lo = Math.min(a, b), hi = Math.max(a, b);
      if (lo === hi) { const w = wordRangeAt(lo); lo = w[0]; hi = w[1]; }
      const segs = cmtSegments(lo, hi); if (!segs.length) return null;
      const id = mintId(), ts = new Date().toISOString();
      const splices = anchorInsertSplices(id, segs);
      splices.push(metaInsertSplice(segs[segs.length - 1][1], mdrLine(id, emoji, [{ id: cmtUser.id, name: cmtUser.name, ts }])));
      cmtMutate(splices, "cmt", () => { const pr = getCmtModel().anchors.get(id); return pr && pr.length ? [pr[0].a] : null; });
      return id;
    }

    /* ----- comments UI: highlight paint + selection pill + composer + the right rail ----- */
    const CMT_ICON_COMMENT = '<svg viewBox="0 0 24 24"><path d="M20 15.5a2 2 0 0 1-2 2H8l-4 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M9 9.5h7M9 12.5h4"/></svg>';
    const CMT_ICON_SMILE   = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.7 14.3a4 4 0 0 0 6.6 0M9 9.8h.01M15 9.8h.01"/></svg>';
    const CMT_ICON_CHECK   = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const CMT_ICON_TRASH   = '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M6.6 7l.8 12.4a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.4 7"/></svg>';
    const CMT_ICON_CHEVRON = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
    const CMT_ICON_PENCIL  = '<svg viewBox="0 0 24 24"><path d="M4 20h4L18.5 9.5a2 2 0 0 0-2.8-2.8L5 17v3z"/><path d="M14 8l2.8 2.8"/></svg>';
    const reactionPicker = commentsEnabled ? makeEmojiPicker(REACT_EMOJIS) : null;
    let cmtRoot = null, cmtRailEl = null, cmtStripEl = null, cmtPill = null, cmtComposer = null;
    let cmtPending = null;   // [a, b] of the passage under an open composer (1.20.1)
    let cmtFocusId = null, cmtRaf = 0, cmtNarrow = false, pillSel = [0, 0], cmtStageBasePadR = null;
    let cmtCollapsed = (function () { try { return localStorage.getItem("mde-cmt-collapsed") === "1"; } catch (_) { return false; } })();

    function iconBtn(svg, title, onClick) {
      const b = document.createElement("button"); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.innerHTML = svg;
      b.addEventListener("mousedown", e => e.preventDefault());
      b.addEventListener("click", onClick);
      return b;
    }
    function avatarColor(key) { let h = 0; const s = String(key || ""); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return "hsl(" + (h % 360) + " 48% 52%)"; }
    function buildAvatar(name, id) {
      const av = document.createElement("span"); av.className = "mde-cmt-avatar";
      const url = resolveAvatar ? resolveAvatar({ id: id, name: name }) : null;
      if (url) { const img = document.createElement("img"); img.src = url; img.alt = ""; av.appendChild(img); }
      else { av.textContent = initials(name || "?") || "?"; av.style.background = avatarColor(id || name); }
      return av;
    }

    function commentInlineHtml(content) {
      let out = "";
      for (const t of parseInline(content, 0)) {
        if (t.kind === "text") out += esc(t.text);
        else if (t.kind === "chip") { const h = t.ctype === "link" ? safeHref(parseLinkChip(t.cval).url) : null; out += h ? '<a href="' + esc(h) + '" target="_blank" rel="noopener noreferrer">' + esc(chipPlain(t)) + "</a>" : esc(chipPlain(t)); }
        else if (t.kind === "comment" || t.kind === "cmark" || t.kind === "img") { /* drop */ }
        else if (t.kind === "code") out += "<code>" + esc(t.inner) + "</code>";
        else if (t.kind === "link") {
          const href = safeHref(t.url), label = esc(t.ltext || t.url);
          out += href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : label;
        }
        else if (t.kind === "style") out += commentInlineHtml(t.inner);
        else if (t.kind === "strong") out += "<strong>" + commentInlineHtml(t.inner) + "</strong>";
        else if (t.kind === "del") out += "<del>" + commentInlineHtml(t.inner) + "</del>";
        else out += "<em>" + commentInlineHtml(t.inner) + "</em>";
      }
      return out;
    }
    function commentBodyHtml(body) {
      return String(body || "").split("\n").map(commentInlineHtml).join("<br>");
    }

    // paint the Docs-yellow highlight on every leaf inside a LIVE anchor (open comment or a
    // reaction with ≥1 user). Runs each render on the fresh leaves; the focused id reads deeper.
    function paintCmtHl() {
      const m = getCmtModel();
      const live = new Set();
      for (const c of m.comments) if (c.state === "o") live.add(c.id);
      for (const r of m.reactions) if (r.users.length) live.add(r.id);
      for (const [id, pairs] of m.anchors) {
        if (!live.has(id)) continue;
        const focus = id === cmtFocusId;
        for (const p of pairs) for (const lf of leaves) {
          if (lf.atomic || lf.len === 0) continue;
          if (lf.s >= p.a && lf.s + lf.len <= p.b) {
            lf.el.classList.add("mde-cmt-hl");
            if (focus) lf.el.classList.add("mde-cmt-hl-focus");
            const cur = lf.el.dataset.cmt ? lf.el.dataset.cmt.split(" ") : [];
            if (cur.indexOf(id) < 0) { cur.push(id); lf.el.dataset.cmt = cur.join(" "); }
          }
        }
      }
    }

    function ensureCmtRoot() {
      if (cmtRoot || !commentsEnabled) return cmtRoot;
      cmtRoot = document.createElement("div"); cmtRoot.className = "mde-cmt-root"; cmtRoot.setAttribute("contenteditable", "false"); cmtRoot.setAttribute("aria-hidden", "false");
      // the collapse/expand chevron is a DIRECT child of the (fixed) root so its right-anchored
      // position resolves against the whole rail, not a left-anchored wrapper.
      const collapse = iconBtn(CMT_ICON_CHEVRON, "Toggle comments", e => { e.preventDefault(); e.stopPropagation(); setCommentsCollapsed(!cmtCollapsed); });
      collapse.className = "mde-cmt-collapse";
      cmtRailEl = document.createElement("div"); cmtRailEl.className = "mde-cmt-rail";
      cmtStripEl = document.createElement("div"); cmtStripEl.className = "mde-cmt-strip";
      cmtRoot.appendChild(collapse); cmtRoot.appendChild(cmtRailEl); cmtRoot.appendChild(cmtStripEl);
      document.body.appendChild(cmtRoot);
      window.addEventListener("scroll", onCmtReflow, true);
      window.addEventListener("resize", onCmtReflow);

      cmtRoot.addEventListener("wheel", e => {
        if (!stage || e.ctrlKey || !e.deltaY) return;
        for (let n = e.target; n && n !== cmtRoot; n = n.parentElement) {
          if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) {
            if (e.deltaY < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1) return;
          }
        }
        if (stage.scrollHeight <= stage.clientHeight) return;
        const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
        e.preventDefault();
        stage.scrollTop += e.deltaY * k;
      }, { passive: false });
      // A card changes height with no doc change and no scroll: hover reveals the empty reaction
      // row, the reply box opens and grows, an edit box opens, a font or avatar loads. 1.23.1 only
      // re-stacked on scroll, resize and doc changes, so a hovered card drew over the next card's
      // header. Re-stack whenever any card (or the text) changes size.
      if (typeof ResizeObserver === "function") cmtRO = new ResizeObserver(onCmtReflow);
      placeCmtRoot();
      return cmtRoot;
    }
    let cmtRO = null;
    function observeCmtCards() {
      if (!cmtRO) return;
      cmtRO.disconnect();
      cmtRO.observe(surface);
      for (const el of cmtRailEl.children) cmtRO.observe(el);
    }
    function onCmtReflow() { if (cmtRaf) return; cmtRaf = requestAnimationFrame(() => { cmtRaf = 0; positionCmtRail(); }); }

    function updateCmtReserve() {
      if (!stage || !commentsEnabled) return;
      if (cmtStageBasePadR == null) cmtStageBasePadR = parseFloat(getComputedStyle(stage).paddingRight) || 0;
      const active = cmtRoot && !cmtCollapsed && !cmtNarrow && cmtRailEl && cmtRailEl.children.length > 0;
      const railW = active ? (cmtRailEl.getBoundingClientRect().width || 0) : 0;
      const want = (cmtStageBasePadR + railW) + "px";
      if (stage.style.paddingRight !== want) stage.style.paddingRight = want;
      // Mark the element that carries the INLINE reservation so the print stylesheet can undo it.
      // The stage is whatever the host gave us (scrollParent || .editor-stage || parentElement),
      // so a class-name-based print rule would miss hosts that use none of those — and the rail
      // is display:none in print, leaving a dead band the rail's width down every page.
      stage.classList.add("mde-cmt-reserved");
    }
    function placeCmtRoot() {
      if (!cmtRoot || !stage) return;
      const r = stage.getBoundingClientRect();
      const top = Math.max(0, r.top), bottom = Math.min(window.innerHeight, r.bottom);
      cmtRoot.style.left = r.left + "px"; cmtRoot.style.width = r.width + "px";
      cmtRoot.style.top = top + "px"; cmtRoot.style.height = Math.max(0, bottom - top) + "px";
      // "narrow" (phone-width stage) only restyles the expanded rail as a sheet — it does NOT force
      // collapse. The user's toggle is the SOLE collapse driver, so the rail is always expandable
      // (it overlays the right margin) and can stay open alongside the left tab rail.
      cmtNarrow = r.width <= 600;
      cmtRoot.classList.toggle("narrow", cmtNarrow);
      cmtRoot.classList.toggle("collapsed", cmtCollapsed);
      updateCmtReserve();
    }
    function buildChipRow(id) {
      const m = getCmtModel();
      const rs = m.reactions.filter(r => r.id === id && r.users.length);
      const row = document.createElement("div"); row.className = "mde-cmt-chiprow" + (rs.length ? "" : " empty");
      for (const r of rs) {
        const chip = document.createElement("button"); chip.type = "button"; chip.className = "mde-cmt-chip" + (r.users.some(u => u.id === cmtUser.id) ? " mine" : "");
        chip.innerHTML = "<span class='mde-cmt-chip-e'>" + esc(r.emoji) + "</span><span class='mde-cmt-chip-n'>" + r.users.length + "</span>";
        chip.title = r.users.map(u => u.name).join(", ");
        if (!readOnly) { chip.addEventListener("mousedown", e => e.preventDefault()); chip.addEventListener("click", e => { e.stopPropagation(); toggleReactionOp(id, null, r.emoji); }); }
        row.appendChild(chip);
      }
      if (!readOnly) { const add = iconBtn(CMT_ICON_SMILE, "Add reaction", e => { e.stopPropagation(); reactionPicker.open(add, emoji => { if (emoji) toggleReactionOp(id, null, emoji); }); }); add.className = "mde-cmt-chip-add"; row.appendChild(add); }
      return row;
    }
    // inline author edit: swap the card body for an editable box + Save/Cancel. Save rewrites the
    // %%mdc%% line (which re-renders the rail); Cancel restores the body without a mutation.
    function startCardEdit(card, c) {
      const body = card.querySelector(".mde-cmt-body"); if (!body || card.querySelector(".mde-cmt-editwrap")) return;
      const wrap = document.createElement("div"); wrap.className = "mde-cmt-editwrap";
      const box = document.createElement("div"); box.className = "mde-cmt-editbox"; box.contentEditable = "true"; box.textContent = c.body || "";
      const bar = document.createElement("div"); bar.className = "mde-cmt-editbar";
      const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "mde-cmt-editcancel"; cancel.textContent = "Cancel";
      const save = document.createElement("button"); save.type = "button"; save.className = "mde-cmt-editsave"; save.textContent = "Save";
      bar.appendChild(cancel); bar.appendChild(save);
      wrap.appendChild(box); wrap.appendChild(bar);
      body.style.display = "none"; body.after(wrap);
      const finish = (doSave) => {
        if (doSave) { const nb = (box.innerText != null ? box.innerText : (box.textContent || "")).replace(/ /g, " ").trim();
          if (nb && nb !== c.body) { wrap.remove(); body.style.display = ""; setCommentBody(c.id, nb); return; } }   // close the editor FIRST, then persist → re-renders with the new body
        wrap.remove(); body.style.display = "";                              // cancel / no change → restore the body
      };
      box.addEventListener("click", e => e.stopPropagation());
      box.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); finish(false); }
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(true); }
      });
      cancel.addEventListener("mousedown", e => e.preventDefault());
      cancel.addEventListener("click", e => { e.stopPropagation(); finish(false); });
      save.addEventListener("mousedown", e => e.preventDefault());
      save.addEventListener("click", e => { e.stopPropagation(); finish(true); });
      box.focus();
      const r = document.createRange(); r.selectNodeContents(box); r.collapse(false);
      const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    function buildCard(c) {
      const card = document.createElement("div"); card.className = "mde-cmt-card"; card.dataset.cid = c.id;
      card.addEventListener("click", () => focusComment(c.id));
      const head = document.createElement("div"); head.className = "mde-cmt-head";
      head.appendChild(buildAvatar(c.authorName, c.authorId));
      const meta = document.createElement("div"); meta.className = "mde-cmt-meta";
      const nm = document.createElement("div"); nm.className = "mde-cmt-author"; nm.textContent = c.authorName || "Someone";
      const tm = document.createElement("div"); tm.className = "mde-cmt-time"; tm.textContent = fmtCmtTime(c.ts);
      meta.appendChild(nm); meta.appendChild(tm); head.appendChild(meta);
      if (!readOnly) {
        const actions = document.createElement("div"); actions.className = "mde-cmt-actions";
        if (c.authorId === cmtUser.id) {   // only the author may edit their own comment
          const edit = iconBtn(CMT_ICON_PENCIL, "Edit", e => { e.stopPropagation(); startCardEdit(card, c); }); edit.className = "mde-cmt-act";
          actions.appendChild(edit);
        }
        const resolve = iconBtn(CMT_ICON_CHECK, "Resolve", e => { e.stopPropagation(); setCommentState(c.id, "r"); }); resolve.className = "mde-cmt-act";
        const del = iconBtn(CMT_ICON_TRASH, "Delete", e => { e.stopPropagation(); deleteCommentOp(c.id); }); del.className = "mde-cmt-act danger";
        actions.appendChild(resolve); actions.appendChild(del); head.appendChild(actions);
      }
      card.appendChild(head);
      const body = document.createElement("div"); body.className = "mde-cmt-body"; body.innerHTML = commentBodyHtml(c.body);
      card.appendChild(body);
      const rs = getCmtModel().reactions.filter(r => r.id === c.id && r.users.length);
      if (rs.length || !readOnly) card.appendChild(buildChipRow(c.id));
      // replies (1.12.0), oldest first, then the reply box (shown on the focused card only)
      for (const r of getCmtModel().comments.filter(x => x.parent === c.id)) card.appendChild(buildReply(r));
      if (!readOnly) card.appendChild(buildReplyBox(c.id));
      return card;
    }
    function buildReply(r) {
      const el = document.createElement("div"); el.className = "mde-cmt-reply"; el.dataset.rid = r.id;
      const head = document.createElement("div"); head.className = "mde-cmt-head";
      head.appendChild(buildAvatar(r.authorName, r.authorId));
      const meta = document.createElement("div"); meta.className = "mde-cmt-meta";
      const nm = document.createElement("div"); nm.className = "mde-cmt-author"; nm.textContent = r.authorName || "Someone";
      const tm = document.createElement("div"); tm.className = "mde-cmt-time"; tm.textContent = fmtCmtTime(r.ts);
      meta.appendChild(nm); meta.appendChild(tm); head.appendChild(meta);
      if (!readOnly && r.authorId === cmtUser.id) {   // a reply is its author's to edit or delete
        const actions = document.createElement("div"); actions.className = "mde-cmt-actions";
        const edit = iconBtn(CMT_ICON_PENCIL, "Edit", e => { e.stopPropagation(); startCardEdit(el, r); }); edit.className = "mde-cmt-act";
        const del = iconBtn(CMT_ICON_TRASH, "Delete reply", e => { e.stopPropagation(); deleteCommentOp(r.id); }); del.className = "mde-cmt-act danger";
        actions.appendChild(edit); actions.appendChild(del); head.appendChild(actions);
      }
      el.appendChild(head);
      const body = document.createElement("div"); body.className = "mde-cmt-body"; body.innerHTML = commentBodyHtml(r.body);
      el.appendChild(body);
      return el;
    }
    // The draft in a reply box survives a rail rebuild (any doc change, a collaborator's edit),
    // keyed by thread id; a box that had focus gets it back with its caret where it was.
    const replyDrafts = new Map();
    let replyFocus = null;   // { id, a, b } while a reply box has focus
    function buildReplyBox(id) {
      const wrap = document.createElement("div"); wrap.className = "mde-cmt-replybox";
      const ta = document.createElement("textarea"); ta.className = "mde-cmt-input mde-cmt-replyinput"; ta.rows = 1; ta.placeholder = "Reply…"; ta.spellcheck = true;
      ta.dataset.cid = id; ta.value = replyDrafts.get(id) || "";
      const acts = document.createElement("div"); acts.className = "mde-cmt-composer-acts";
      const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "mde-cmt-btn-ghost"; cancel.textContent = "Cancel";
      const send = document.createElement("button"); send.type = "button"; send.className = "mde-cmt-btn"; send.textContent = "Reply";
      acts.appendChild(cancel); acts.appendChild(send);
      const sync = () => {
        wrap.classList.toggle("has-text", !!ta.value.trim());
        // 1.23.1: a box in a card that is not focused is display:none, so scrollHeight reads 0
        // there. Leave the height to the CSS (one line) until the box can be measured; focus re-syncs.
        ta.style.height = "auto";
        if (!ta.scrollHeight) { ta.style.height = ""; return; }
        const max = window.innerHeight * 0.4, want = ta.scrollHeight + 2;
        ta.style.height = Math.min(want, max) + "px"; ta.style.overflowY = want > max ? "auto" : "hidden";
      };
      const commit = () => {
        const body = ta.value.trim(); if (!body) return;
        replyDrafts.delete(id); replyFocus = null; ta.value = ""; sync();
        addReplyOp(id, body); cmtFocusId = id;
      };
      ta.addEventListener("input", () => { if (ta.value) replyDrafts.set(id, ta.value); else replyDrafts.delete(id); sync(); positionCmtRail(); });
      ta.addEventListener("focus", () => { replyFocus = { id, a: ta.selectionStart, b: ta.selectionEnd }; sync(); });
      ta.addEventListener("blur", () => { if (replyFocus && replyFocus.id === id) replyFocus = null; });
      ta.addEventListener("select", () => { if (replyFocus) { replyFocus.a = ta.selectionStart; replyFocus.b = ta.selectionEnd; } });
      ta.addEventListener("keyup", () => { if (replyFocus) { replyFocus.a = ta.selectionStart; replyFocus.b = ta.selectionEnd; } });
      ta.addEventListener("click", e => { e.stopPropagation(); if (cmtFocusId !== id) { cmtFocusId = id; for (const el of cmtRailEl.children) el.classList.toggle("focused", el.dataset.cid === id); repaintFocus(); } });
      ta.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
        else if (e.key === "Escape") { e.preventDefault(); replyDrafts.delete(id); ta.value = ""; sync(); ta.blur(); positionCmtRail(); }
      });
      cancel.addEventListener("mousedown", e => e.preventDefault());
      cancel.addEventListener("click", e => { e.stopPropagation(); replyDrafts.delete(id); ta.value = ""; sync(); ta.blur(); positionCmtRail(); });
      send.addEventListener("mousedown", e => e.preventDefault());
      send.addEventListener("click", e => { e.stopPropagation(); commit(); });
      wrap.appendChild(ta); wrap.appendChild(acts);
      requestAnimationFrame(sync);
      return wrap;
    }
    function buildChipCard(id) {
      const card = document.createElement("div"); card.className = "mde-cmt-card mde-cmt-card-react"; card.dataset.cid = id;
      card.addEventListener("click", () => focusComment(id));
      card.appendChild(buildChipRow(id));
      return card;
    }
    function buildBubble(id, kind, data) {
      const b = document.createElement("button"); b.type = "button"; b.className = "mde-cmt-bubble"; b.dataset.cid = id;
      if (kind === "comment") b.appendChild(buildAvatar(data.authorName, data.authorId));
      else { const e = document.createElement("span"); e.className = "mde-cmt-bubble-e"; e.textContent = data; b.appendChild(e); }
      b.addEventListener("click", () => { setCommentsCollapsed(false); focusComment(id); });
      return b;
    }
    function renderCmtRail() {
      ensureCmtRoot(); if (!cmtRoot) return;
      const m = getCmtModel();
      const hadFocus = replyFocus && document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("mde-cmt-replyinput") ? replyFocus : null;
      cmtRailEl.innerHTML = ""; cmtStripEl.innerHTML = "";
      const openComments = m.comments.filter(c => c.state === "o" && !c.parent && m.anchors.has(c.id));
      const commentIds = new Set(openComments.map(c => c.id));
      for (const c of openComments) { cmtRailEl.appendChild(buildCard(c)); cmtStripEl.appendChild(buildBubble(c.id, "comment", c)); }
      const seen = new Set();
      for (const r of m.reactions) {
        if (!r.users.length || !m.anchors.has(r.id) || commentIds.has(r.id) || seen.has(r.id)) continue;
        seen.add(r.id);
        cmtRailEl.appendChild(buildChipCard(r.id));
        cmtStripEl.appendChild(buildBubble(r.id, "react", r.emoji));
      }
      cmtRoot.classList.toggle("empty", !cmtRailEl.children.length);
      if (cmtFocusId) for (const el of cmtRailEl.children) el.classList.toggle("focused", el.dataset.cid === cmtFocusId);
      if (hadFocus) {
        const ta = cmtRailEl.querySelector('.mde-cmt-replyinput[data-cid="' + hadFocus.id + '"]');
        if (ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(hadFocus.a, hadFocus.b); } catch (_) {} replyFocus = hadFocus; }
      }
      observeCmtCards();
      positionCmtRail();
    }
    function positionCmtRail() {
      if (!cmtRoot) return;
      placeCmtRoot();
      const m = getCmtModel();
      const rootTop = cmtRoot.getBoundingClientRect().top;
      // anchor = the comment's EARLIEST pair (a multi-pair comment's first close is not always its
      // first open); y is root-relative and may be negative (anchor scrolled off the top)
      const stack = (container, gap, minH) => {
        const items = [];
        Array.prototype.forEach.call(container.children, (el, seq) => {
          const pairs = m.anchors.get(el.dataset.cid); if (!pairs || !pairs.length) return;
          let pos = pairs[0].a; for (const p of pairs) if (p.a < pos) pos = p.a;
          const r = rectForOffset(pos); if (!r) return;
          items.push({ el, y: r.top - rootTop, h: el.offsetHeight || minH, pos, seq });
        });
        const tops = layoutCmtCards(items, gap, items.findIndex(it => it.el.dataset.cid === cmtFocusId));
        let low = -Infinity;
        items.forEach((it, i) => { it.el.style.top = tops[i] + "px"; low = Math.max(low, tops[i] + it.h); });
        return low;
      };
      const railLow = stack(cmtRailEl, 10, 44), stripLow = stack(cmtStripEl, 6, 28);
      updateCmtSpacer(cmtRoot.classList.contains("empty") ? -Infinity : cmtCollapsed ? stripLow : railLow, rootTop);
    }

    let cmtSpacer = null;
    function updateCmtSpacer(low, rootTop) {
      if (!stage) return;
      const cur = cmtSpacer && cmtSpacer.parentNode ? cmtSpacer.offsetHeight : 0;
      let want = 0;
      if (low > -Infinity) {
        const sr = stage.getBoundingClientRect();
        const lowInContent = low + rootTop - (sr.top + stage.clientTop) + stage.scrollTop;
        want = Math.max(0, Math.ceil(lowInContent + 24 - (stage.scrollHeight - cur)));
      }
      if (Math.abs(want - cur) <= 1) return;
      if (!want) { if (cmtSpacer) cmtSpacer.remove(); return; }
      if (!cmtSpacer) { cmtSpacer = document.createElement("div"); cmtSpacer.className = "mde-cmt-spacer"; cmtSpacer.setAttribute("aria-hidden", "true"); cmtSpacer.setAttribute("contenteditable", "false"); }
      if (cmtSpacer.parentNode !== stage || stage.lastChild !== cmtSpacer) stage.appendChild(cmtSpacer);
      cmtSpacer.style.height = want + "px";
    }
    function repaintFocus() {
      for (const lf of leaves) if (lf.el.classList && lf.el.classList.contains("mde-cmt-hl")) {
        const ids = (lf.el.dataset.cmt || "").split(" ");
        lf.el.classList.toggle("mde-cmt-hl-focus", cmtFocusId != null && ids.indexOf(cmtFocusId) >= 0);
      }
    }
    function focusComment(id, fromText) {
      cmtFocusId = id;
      if (cmtCollapsed) setCommentsCollapsed(false);
      const m = getCmtModel(); const a = m.anchors.get(id);
      // 1.23.2: the card now sits AT its anchor once focused (layoutCmtCards), so bringing the
      // anchor on screen brings the card with it. A click on the highlight itself (fromText) never
      // scrolls the text: the anchor is already under the pointer. Otherwise scroll only when the
      // anchor is off screen, and centre the ANCHOR, not its whole block (a long paragraph's
      // centre can be a screen away from the commented words).
      if (!fromText && a && a.length && stage) {
        const r = rectForOffset(a[0].a), sr = stage.getBoundingClientRect();
        const vTop = Math.max(sr.top, 0), vBot = Math.min(sr.bottom, window.innerHeight);
        if (r && (r.top < vTop + 8 || r.bottom > vBot - 8) && stage.scrollBy) stage.scrollBy({ top: r.top - (vTop + vBot) / 2, behavior: mdeStill() ? "auto" : "smooth" });
        else if (!r) { const blk = blocks.find(b => a[0].a >= b.s && a[0].a <= b.e); if (blk && blk.el.scrollIntoView) blk.el.scrollIntoView({ behavior: mdeStill() ? "auto" : "smooth", block: "center" }); }
      }
      if (cmtRailEl) for (const el of cmtRailEl.children) el.classList.toggle("focused", el.dataset.cid === id);
      repaintFocus(); positionCmtRail();
      // and the rail itself: if the card still is not fully on screen (taller than the room below
      // its anchor), nudge the TEXT so the card's top shows; the rail has no scroll of its own
      if (fromText && cmtRailEl && stage && stage.scrollBy) {
        const card = Array.prototype.find.call(cmtRailEl.children, el => el.dataset.cid === id);
        if (card) {
          const cr = card.getBoundingClientRect(), rr = cmtRoot.getBoundingClientRect();
          if (cr.top < rr.top) stage.scrollBy({ top: cr.top - rr.top - 12, behavior: mdeStill() ? "auto" : "smooth" });
          else if (cr.bottom > rr.bottom && cr.height < rr.height) stage.scrollBy({ top: Math.min(cr.bottom - rr.bottom + 12, cr.top - rr.top - 12), behavior: mdeStill() ? "auto" : "smooth" });
        }
      }
      return true;
    }
    function setCommentsCollapsed(v) {
      cmtCollapsed = !!v;
      try { localStorage.setItem("mde-cmt-collapsed", cmtCollapsed ? "1" : "0"); } catch (_) {}
      if (cmtRoot) { cmtRoot.classList.toggle("collapsed", cmtCollapsed); positionCmtRail(); }
    }
    // the root is pointer-events:none (so clicks pass through the gutter), which means CSS :hover
    // never fires on it — track the cursor and light up the divider + chevron whenever it's right
    // of the rail's inner edge (in the rail's vertical band).
    let cmtHoverRaf = 0;
    function cmtHoverAt(x, y) {
      if (!cmtRoot || cmtRoot.classList.contains("empty")) return;
      const rr = cmtRoot.getBoundingClientRect();
      const active = cmtRoot.classList.contains("collapsed") ? cmtStripEl : cmtRailEl;
      if (!active) return;
      const ar = active.getBoundingClientRect();
      const on = y >= rr.top && y <= rr.bottom && x >= ar.left - 6 && x <= rr.right + 8;
      cmtRoot.classList.toggle("hovering", on);
    }

    // ---- selection pill (add comment / add reaction) ----
    function ensurePill() {
      if (cmtPill) return cmtPill;
      cmtPill = document.createElement("div"); cmtPill.className = "mde-cmt-pill"; cmtPill.setAttribute("contenteditable", "false");
      const cb = iconBtn(CMT_ICON_COMMENT, "Add comment", e => { e.preventDefault(); e.stopPropagation(); openComposer(); });
      const rb = iconBtn(CMT_ICON_SMILE, "Add reaction", e => { e.preventDefault(); e.stopPropagation(); const sel = pillSel.slice(); hidePill(); reactionPicker.open(rb, emoji => { if (emoji) { const id = toggleReactionOp(sel[0], sel[1], emoji); if (id) cmtFocusId = id; } }); });
      cmtPill.appendChild(cb); cmtPill.appendChild(rb);
      cmtPill.addEventListener("mousedown", e => e.preventDefault());
      document.body.appendChild(cmtPill);
      return cmtPill;
    }
    function hidePill() { if (cmtPill) cmtPill.classList.remove("open"); }
    function cmtSelRefresh() {
      if (!commentsEnabled || readOnly) { hidePill(); return; }
      if (selB <= selA || selInCell()) { hidePill(); return; }
      // 1.25.0: record the selection BEFORE looking for somewhere to draw the pill, so ⌘⌥M and the
      // palette's "Add comment" (which read pillSel) never act on a stale, earlier selection.
      pillSel = [selA, selB];
      // A selection that ends on a blank line (a drag past a paragraph's end, Shift+Down, a
      // triple-click) has no caret box at selB, which hid the pill for nearly every
      // multi-paragraph selection. Measure at the last character before the trailing newlines.
      let rEnd = selB; while (rEnd > selA && text.charCodeAt(rEnd - 1) === 10) rEnd--;
      const rect = rectForOffset(rEnd) || rectForOffset(selB) || rectForOffset(selA); if (!rect) { hidePill(); return; }
      const p = ensurePill(); p.classList.add("open");
      const pr = p.getBoundingClientRect(), M = 6;
      // Google-Docs style: dock in the right margin, vertically centered on the selection —
      // out of the reading column, where the comment will land. Fall back beside the selection
      // if there's no room (a narrow host).
      const sr = stage ? stage.getBoundingClientRect() : { right: window.innerWidth };
      const surfR = surface.getBoundingClientRect();

      let dockRight = 14;
      if (cmtRoot && !cmtCollapsed && cmtRailEl && cmtRailEl.children.length > 0) {
        const railW = cmtRailEl.getBoundingClientRect().width || 0;
        if (railW > 0) dockRight = railW - pr.width / 2;
      }
      let left = sr.right - pr.width - dockRight;
      if (left < surfR.right + 6) {
        // No right margin (a narrow host, e.g. a half-screen window): dock in the LEFT margin beside
        // the text column instead. The old fallback ("just past the selection's end") lands ON the
        // text whenever the selection ends at a line start — i.e. every whole-line selection.
        const cs = getComputedStyle(surface);
        const textL = surfR.left + (parseFloat(cs.paddingLeft) || 0);
        const minL = Math.max(M, stage ? stage.getBoundingClientRect().left + M : M);
        const gutterL = textL - pr.width - 8;
        left = gutterL >= minL ? gutterL : Math.min(rect.right + 8, window.innerWidth - pr.width - M);
      }
      left = Math.max(M, left);
      let top = Math.max(M, Math.min((rect.top + rect.bottom) / 2 - pr.height / 2, window.innerHeight - pr.height - M));
      p.style.left = left + "px"; p.style.top = top + "px";
    }
    function positionFloating(el, rect) {
      if (!rect) { el.style.left = "50%"; el.style.top = "20%"; return; }
      const pr = el.getBoundingClientRect(), M = 8;
      let left = rect.right + 10; if (left + pr.width > window.innerWidth - M) left = Math.max(M, rect.left - pr.width - 10);
      let top = Math.max(M, Math.min(rect.top - 4, window.innerHeight - pr.height - M));
      el.style.left = left + "px"; el.style.top = top + "px";
    }

    function dockComposer(el, rect) {
      el.classList.remove("docked"); el.style.width = "";
      const sr = stage && stage.getBoundingClientRect();
      if (!rect || !sr || sr.width <= 600) return positionFloating(el, rect);
      const railW = (cmtRailEl && cmtRailEl.getBoundingClientRect().width) || 290, w = Math.max(220, railW - 38);
      const left = sr.right - 14 - w;
      if (left < rect.right + 12) return positionFloating(el, rect);
      el.classList.add("docked"); el.style.width = w + "px";
      const M = 8, h = el.getBoundingClientRect().height;
      el.style.left = left + "px"; el.style.top = Math.max(M, Math.min(rect.top - 4, window.innerHeight - h - M)) + "px";
    }
    // the passage being commented on stays shaded while focus sits in the composer (the
    // selection's own paint leaves with the focus), the link picker's mde-link-pending done for
    // comments (1.20.1). Painted by CSS Custom Highlight, so nothing enters the text or the DOM;
    // without the API the composer still works, just unshaded. onCmtRender re-marks it, a remote
    // edit rebases it (and so the anchor the composer posts), and setText closes the composer.
    function markCmtPending() {
      try {
        if (!cmtPending || !(window.CSS && CSS.highlights && window.Highlight)) return;
        const r = domRange(cmtPending[0], cmtPending[1]);
        if (r) CSS.highlights.set("mde-cmt-pending", new Highlight(r)); else CSS.highlights.delete("mde-cmt-pending");
      } catch (_) {}
    }
    function clearCmtPending() { cmtPending = null; try { if (window.CSS && CSS.highlights) CSS.highlights.delete("mde-cmt-pending"); } catch (_) {} }
    function closeComposer() { if (cmtComposer) cmtComposer.classList.remove("open"); clearCmtPending(); }
    function openComposer() {
      hidePill(); const sel = pillSel.slice();
      if (!cmtComposer) { cmtComposer = document.createElement("div"); cmtComposer.className = "mde-cmt-composer"; cmtComposer.setAttribute("contenteditable", "false"); cmtComposer.addEventListener("mousedown", e => e.stopPropagation()); document.body.appendChild(cmtComposer); }
      cmtComposer.innerHTML = "";
      const head = document.createElement("div"); head.className = "mde-cmt-head";
      head.appendChild(buildAvatar(cmtUser.name, cmtUser.id));
      const nm = document.createElement("div"); nm.className = "mde-cmt-author"; nm.textContent = cmtUser.name; head.appendChild(nm);
      cmtComposer.appendChild(head);
      const ta = document.createElement("textarea"); ta.className = "mde-cmt-input"; ta.rows = 2; ta.placeholder = "Add a comment…"; ta.spellcheck = true;
      cmtComposer.appendChild(ta);
      // Grow with the text, Google-Docs style (1.11.0): the box stretches to fit up to its CSS
      // max-height (45vh), then scrolls; the card slides up if it would run off the screen.
      const autoGrow = () => {
        ta.style.height = "auto";
        const max = window.innerHeight * 0.45, want = ta.scrollHeight + 2;
        ta.style.height = Math.min(want, max) + "px"; ta.style.overflowY = want > max ? "auto" : "hidden";
        const r = cmtComposer.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 12) cmtComposer.style.top = Math.max(12, window.innerHeight - 12 - r.height) + "px";
      };
      ta.addEventListener("input", autoGrow);
      const acts = document.createElement("div"); acts.className = "mde-cmt-composer-acts";
      const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "mde-cmt-btn-ghost"; cancel.textContent = "Cancel"; cancel.addEventListener("click", closeComposer);
      const submit = document.createElement("button"); submit.type = "button"; submit.className = "mde-cmt-btn"; submit.textContent = "Comment";
      const commit = () => { const body = ta.value.trim(); closeComposer(); if (!body) return; const id = addCommentOp(sel[0], sel[1], body); if (id) cmtFocusId = id; };
      submit.addEventListener("click", commit);
      ta.addEventListener("keydown", e => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") { e.preventDefault(); closeComposer(); } });
      acts.appendChild(cancel); acts.appendChild(submit); cmtComposer.appendChild(acts);
      cmtComposer.classList.add("open");
      cmtPending = sel; markCmtPending();
      dockComposer(cmtComposer, rectForOffset(sel[0]) || rectForOffset(sel[1]));
      ta.focus();
    }
    if (commentsEnabled) {
      surface.addEventListener("click", e => {
        const hl = e.target && e.target.closest && e.target.closest("[data-cmt]");
        if (hl) { const id = (hl.dataset.cmt || "").split(" ")[0]; if (id) focusComment(id, true); }
      });
      document.addEventListener("mousedown", e => {
        if (cmtPill && cmtPill.classList.contains("open") && !cmtPill.contains(e.target) && !surface.contains(e.target)) hidePill();
        if (cmtComposer && cmtComposer.classList.contains("open") && !cmtComposer.contains(e.target) && !surface.contains(e.target)) closeComposer();
        if (reactionPicker && reactionPicker.isOpen() && !reactionPicker.el.contains(e.target)) reactionPicker.close();
      }, true);
      document.addEventListener("keydown", e => { if (e.key === "Escape") { hidePill(); closeComposer(); if (reactionPicker) reactionPicker.close(); } });
      if (stage) stage.addEventListener("scroll", hidePill);
      document.addEventListener("mousemove", e => { if (!cmtRoot || cmtHoverRaf) return; const x = e.clientX, y = e.clientY; cmtHoverRaf = requestAnimationFrame(() => { cmtHoverRaf = 0; cmtHoverAt(x, y); }); }, { passive: true });
    }

    const tocEnabled = opts.toc !== false;
    // false => panel+API only, host drives it. The floating button shows in BOTH toolbar and
    // non-toolbar modes: with the built-in toolbar on, it docks top-RIGHT just below the bar.
    const tocButtonEnabled = opts.tocButton !== false;
    // toolbar:true → the headings button docks below the full-width toolbar bar, same
    // height as the tab-reveal handle on the left (see .mde-toc-btn-below in md-editor.css).
    const tocWithToolbar = !!opts.toolbar;
    const TOC_ICON  = '<svg viewBox="0 0 24 24"><circle cx="5" cy="7" r="1.35"/><circle cx="5" cy="12" r="1.35"/><circle cx="5" cy="17" r="1.35"/><path d="M9.5 7h9.5M9.5 12h9.5M9.5 17h9.5"/></svg>';
    const TOC_CLOSE = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    const TOC_TWIST = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
    const TOC_FIND  = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.8 4.8"/></svg>';
    let tocRoot = null, tocBtn = null, tocPanel = null, tocList = null, tocSearch = null;
    let tocOpen = false, headings = [], tocActive = -1, tocRaf = 0, tocLock = 0;
    const tocCollapsed = new Set();   // keyed by H1 title — survives re-renders
    // Outline listeners power the merged Tabs+Headings rail (makeTabs): they let a host render the
    // active tab's outline + scroll-spy WITHOUT the right-docked TOC panel. The scroll/resize spy is
    // wired independently of buildTocDom (which only runs when the panel is on), so forwarding
    // toc:false never leaves the spy dead or gotoHeading indexing a stale list.
    let outlineHash = "", headingReflowWired = false, hlRaf = 0;
    function setActiveHeading(idx) {
      if (idx === tocActive) return;
      tocActive = idx; markTocActive(idx);
      for (let i = 0; i < activeHeadingListeners.length; i++) { try { activeHeadingListeners[i](idx); } catch (_) {} }
    }
    function wireHeadingReflow() {
      if (headingReflowWired) return; headingReflowWired = true;
      const h = () => { if (hlRaf) return; hlRaf = requestAnimationFrame(() => { hlRaf = 0; updateTocActive(); }); };
      window.addEventListener("scroll", h, true);
      window.addEventListener("resize", h);
    }
    // render-tail hook: recompute headings, notify outline listeners on a structural change, refresh
    // the active heading. Inert (early return) until an outline/active-heading listener registers.
    function notifyOutline() {
      if (!outlineListeners.length && !activeHeadingListeners.length) return;
      headings = collectHeadings();
      const h = headings.map(x => x.level + ":" + x.title).join("\n");
      if (h !== outlineHash) { outlineHash = h; for (let i = 0; i < outlineListeners.length; i++) { try { outlineListeners[i](); } catch (_) {} } }
      updateTocActive();
    }
    outlineRefresh = notifyOutline;

    // Pull H1/H2 headings (in document order) straight from the rendered blocks;
    // each carries its live block element as the scroll target + clean title text.
    function collectHeadings() {
      const out = [];
      for (const b of blocks) {
        if (!b.el || !b.el.classList || !b.el.classList.contains("h")) continue;
        const lvl = b.el.classList.contains("h1") ? 1 : b.el.classList.contains("h2") ? 2 : 0;
        if (!lvl) continue;
        const raw = text.slice(b.s, b.e), m = raw.match(/^\s*#{1,6}\s+([\s\S]*)$/);
        const title = inlineToPlain(m ? m[1] : raw).trim() || "Untitled";
        out.push({ level: lvl, title, el: b.el });
      }
      return out;
    }

    function buildTocDom() {
      tocRoot = document.createElement("div"); tocRoot.className = "mde-toc-root";
      if (tocButtonEnabled) {
        tocBtn = document.createElement("button");
        tocBtn.type = "button";
        tocBtn.className = "mde-toc-btn" + (tocWithToolbar ? " mde-toc-btn-below" : "");
        tocBtn.title = "Contents";
        tocBtn.setAttribute("aria-label", "Table of contents"); tocBtn.innerHTML = TOC_ICON;
        tocBtn.addEventListener("click", e => { e.preventDefault(); toggleTOC(); });
      }

      tocPanel = document.createElement("aside"); tocPanel.className = "mde-toc-panel";
      const head = document.createElement("div"); head.className = "mde-toc-head";
      const ttl = document.createElement("span"); ttl.className = "mde-toc-title"; ttl.textContent = "Contents";
      const x = document.createElement("button");
      x.type = "button"; x.className = "mde-toc-x"; x.setAttribute("aria-label", "Close"); x.innerHTML = TOC_CLOSE;
      x.addEventListener("click", e => { e.preventDefault(); closeTOC(); });
      head.appendChild(ttl); head.appendChild(x);

      const sw = document.createElement("div"); sw.className = "mde-toc-searchwrap"; sw.innerHTML = TOC_FIND;
      tocSearch = document.createElement("input");
      tocSearch.type = "text"; tocSearch.className = "mde-toc-search"; tocSearch.placeholder = "Search…";
      tocSearch.setAttribute("spellcheck", "false");
      tocSearch.addEventListener("input", renderTocList);
      tocSearch.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); if (tocSearch.value) { tocSearch.value = ""; renderTocList(); } else closeTOC(); } });
      sw.appendChild(tocSearch);

      tocList = document.createElement("div"); tocList.className = "mde-toc-list";
      tocPanel.appendChild(head); tocPanel.appendChild(sw); tocPanel.appendChild(tocList);
      if (tocBtn) tocRoot.appendChild(tocBtn);
      tocRoot.appendChild(tocPanel);
      document.body.appendChild(tocRoot);

      window.addEventListener("scroll", onTocReflow, true);
      window.addEventListener("resize", onTocReflow);
      placeTOC();
    }

    function onTocReflow() {
      if (tocRaf) return;
      tocRaf = requestAnimationFrame(() => { tocRaf = 0; placeTOC(); updateTocActive(); });
    }

    function placeTOC() {
      if (!tocRoot || !stage) return;
      const r = stage.getBoundingClientRect();
      const top = Math.max(0, r.top), bottom = Math.min(window.innerHeight, r.bottom);
      tocRoot.style.left = r.left + "px"; tocRoot.style.width = r.width + "px";
      tocRoot.style.top = top + "px"; tocRoot.style.height = Math.max(0, bottom - top) + "px";
    }

    function renderTocList() {
      if (!tocList) return;
      const q = (tocSearch.value || "").trim().toLowerCase();
      const hit = h => !q || h.title.toLowerCase().indexOf(q) >= 0;
      tocList.innerHTML = "";
      if (!headings.length) { tocList.appendChild(emptyToc(q ? "No matches" : "No headings yet")); return; }
      // group H2s under the preceding H1
      const tree = []; let cur = null;
      headings.forEach((h, i) => {
        if (h.level === 1) { cur = { h, idx: i, kids: [] }; tree.push(cur); }
        else if (cur) cur.kids.push({ h, idx: i });
        else tree.push({ h, idx: i, kids: null });   // orphan H2 (no H1 above it)
      });
      let shown = 0;
      for (const node of tree) {
        if (!node.kids) { if (hit(node.h)) { tocList.appendChild(tocRow(node, 2, false)); shown++; } continue; }
        const kids = q ? node.kids.filter(k => hit(k.h)) : node.kids;
        if (q && !hit(node.h) && !kids.length) continue;
        const collapsed = !q && tocCollapsed.has(node.h.title);
        tocList.appendChild(tocRow(node, 1, node.kids.length > 0, collapsed));
        shown++;
        if (!collapsed && kids.length) {
          const wrap = document.createElement("div"); wrap.className = "mde-toc-children";
          kids.forEach(k => { wrap.appendChild(tocRow(k, 2, false)); shown++; });
          tocList.appendChild(wrap);
        }
      }
      if (!shown) tocList.appendChild(emptyToc("No matches"));
      markTocActive(tocActive);
    }
    function emptyToc(msg) { const d = document.createElement("div"); d.className = "mde-toc-empty"; d.textContent = msg; return d; }
    function tocRow(node, level, hasKids, collapsed) {
      const row = document.createElement("div"); row.className = "mde-toc-row lvl" + level;
      if (level === 1) {
        const tw = document.createElement("button");
        tw.type = "button"; tw.className = "mde-toc-twist" + (hasKids ? "" : " ghost") + (collapsed ? " collapsed" : "");
        tw.innerHTML = TOC_TWIST; tw.tabIndex = -1;
        if (hasKids) tw.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); if (tocCollapsed.has(node.h.title)) tocCollapsed.delete(node.h.title); else tocCollapsed.add(node.h.title); renderTocList(); });
        row.appendChild(tw);
      }
      const link = document.createElement("button");
      link.type = "button"; link.className = "mde-toc-link"; link.dataset.idx = node.idx;
      link.textContent = node.h.title;
      link.addEventListener("click", e => { e.preventDefault(); gotoHeading(node.idx); });
      row.appendChild(link);
      return row;
    }
    function gotoHeading(idx) {
      const h = headings[idx]; if (!h || !h.el) return;
      mdeGlideTo(h.el);   // 1.27.0: distance-scaled, not the native smooth scroll (see mdeGlideTo)
      // a click wins over scroll-spy until the smooth scroll settles (a heading
      // near the doc end can't reach the top, so the fold would mis-highlight it)
      tocLock = performance.now() + 700; tocActive = -1; setActiveHeading(idx);
    }
    function markTocActive(idx) {
      if (!tocList) return;
      tocList.querySelectorAll(".mde-toc-link").forEach(el => el.classList.toggle("active", +el.dataset.idx === idx));
    }
    // is the active scroller (window or the internal stage) at its bottom?
    function tocAtBottom() {
      const d = document.documentElement;
      // only "at bottom" if the surface is ACTUALLY scrollable and scrolled to the end — a short
      // doc that fits without scrolling is at the TOP, not the bottom (else the outline would
      // spuriously mark the LAST heading active on load; the stage branch already guards this way).
      if (d.scrollHeight - window.innerHeight > 4 && window.innerHeight + window.scrollY >= d.scrollHeight - 4) return true;
      if (stage && stage.scrollHeight - stage.clientHeight > 4 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4) return true;
      return false;
    }
    // scroll-spy: the active heading is the last one at/above the stage top — but
    // at the very bottom the last heading wins (it may never reach the top), and a
    // recent click holds its target.
    function updateTocActive() {
      if ((!tocOpen && !activeHeadingListeners.length) || !headings.length || !stage || performance.now() < tocLock) return;
      const top = stage.getBoundingClientRect().top + 64;
      let act = 0;
      for (let i = 0; i < headings.length; i++) {
        if (headings[i].el.getBoundingClientRect().top <= top) act = i; else break;
      }
      if (tocAtBottom()) act = headings.length - 1;
      setActiveHeading(act);
    }
    function refreshTOC() { headings = collectHeadings(); renderTocList(); updateTocActive(); }

    function openTOC() {
      if (!tocEnabled) return;
      if (!tocRoot) buildTocDom();
      tocOpen = true; tocRoot.classList.add("open");
      if (tocBtn) tocBtn.classList.add("on");
      placeTOC(); refreshTOC();
      if (barRefresh) barRefresh();
    }
    function closeTOC() { if (!tocOpen) return; tocOpen = false; if (tocRoot) tocRoot.classList.remove("open"); if (tocBtn) tocBtn.classList.remove("on"); refocus(); if (barRefresh) barRefresh(); }
    function toggleTOC() { tocOpen ? closeTOC() : openTOC(); }
    function isTOCOpen() { return tocOpen; }
    if (tocEnabled) { buildTocDom(); tocRefresh = function () { if (tocOpen) refreshTOC(); }; }

    /* ======================================================================
       SUGGESTED EDITS (1.16.0). Suggesting mode, the paint pass, accept / reject (one and all),
       preview, and the card. The model and resolution are the pure module-scope helpers
       (scanSugModel / sugPlan / sugApply); everything here maps them onto the live editor.
       Gate: opts.suggestions (default: wherever comments are on). opts.suggesting is the host's
       default for the MODE; a person's own flip is kept per browser and wins after that.
       ====================================================================== */
    const sugEnabled = opts.suggestions == null ? commentsEnabled : !!opts.suggestions;
    const SUG_MODE_KEY = "mde-suggesting";
    function loadSuggesting() {
      try { const v = localStorage.getItem(SUG_MODE_KEY); if (v === "1") return true; if (v === "0") return false; } catch (_) {}
      return !!opts.suggesting;
    }
    let suggesting = sugEnabled && !readOnly && loadSuggesting();
    let sugPreview = null;          // "accept" | "reject" while previewing, else null
    let sugFocusId = null;          // the suggestion the card is showing (caret or pointer)
    let sugModel = null, sugModelKey = null;
    function getSugModel() { if (sugModelKey !== text) { sugModel = scanSugModel(text); sugModelKey = text; } return sugModel; }
    function suggestingOn() { return suggesting && sugEnabled && !readOnly && !sugPreview; }
    const SUG_ICONS = {
      // bespoke on the Lucide grid (24, 2px, round): the comment bubble with a pen inside it — "an
      // edit offered for discussion", Docs' own ideograph for Suggesting
      mode: '<svg viewBox="0 0 24 24"><path d="M20 15.5a2 2 0 0 1-2 2H8l-4 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M8.5 14l.6-2.4 5.2-5.2a1.3 1.3 0 0 1 1.8 1.8l-5.2 5.2z"/></svg>',
      check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
      x: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    };
    // ids share mintId's shape and its comment-collision check, plus the suggestions' own ids
    function sugNewId(t) { const M = scanSugModel(t); let id; do { id = mintId(); } while (M.ids.includes(id) || M.meta.has(id)); return id; }
    function sugMineIn(M, id) { const md = M.meta.get(id); return !!md && md.authorId === cmtUser.id; }
    function sugPure(M, id) { return !M.segs.some(s => s.id === id && s.kind === "ins"); }

    /* ---- editing while suggesting: every op works on a draft {t, car} and commits once ---- */
    function stSplice(st, at, del, ins, after, mk) {
      if (!del && !ins) return;
      if (st.log) st.log.push({ at, del, ins: ins || "", mk: !!mk });
      st.t = st.t.slice(0, at) + (ins || "") + st.t.slice(at + del);
      const n = (ins || "").length;
      if (!del && n && st.car === at) { if (after) st.car += n; }
      else st.car = rebasePos(st.car, at, del, n);
    }
    // apply splices against ONE text version, highest offset first (an equal offset: higher ord first)
    function stApply(st, sps, after) {
      sps.sort((x, y) => y.at - x.at || (y.ord || 0) - (x.ord || 0));
      for (const sp of sps) stSplice(st, sp.at, sp.del || 0, sp.ins || "", sp.after != null ? sp.after : after);
    }
    function stMetaSplice(st, pos, line) {
      const nl = st.t.indexOf("\n", pos);
      return nl < 0 ? { at: st.t.length, del: 0, ins: "\n" + line, ord: -1, after: false } : { at: nl + 1, del: 0, ins: line + "\n", ord: -1, after: false };
    }
    // which lines a suggestion may never touch: hidden directives, fenced code, table runs
    function stLineInfo(t) {
      const lines = t.split("\n"), hidden = hiddenSourceLines(lines), fences = fenceLines(lines, hidden);
      const kind = lines.map((_, k) => hidden[k] ? "hidden" : fences[k] ? "fence" : null);
      for (let i = 0; i < lines.length;) { const tr = tableRunEnd(lines, i); if (tr) { for (let k = i; k < tr[1]; k++) kind[k] = kind[k] || "table"; i = tr[1]; } else i++; }
      const blocked = kind.map(x => !!x);
      const starts = []; { let o = 0; for (const ln of lines) { starts.push(o); o += ln.length + 1; } }
      const at = pos => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= pos) lo = m; else hi = m - 1; } return lo; };
      return { lines, starts, blocked, kind, at };
    }
    // inline tokens a marker may never split (their insides render as one literal run)
    function stAtoms(t, ls, le, mlen) {
      const out = [];
      (function walk(content, base) {
        for (const tk of parseInline(content, base)) {
          if (tk.kind === "code" || tk.kind === "link" || tk.kind === "img" || tk.kind === "chip") out.push([tk.s, tk.e]);
          else if (tk.kind === "style") walk(tk.inner, tk.openEnd);
          else if (tk.kind === "strong" || tk.kind === "em" || tk.kind === "del") walk(tk.inner, tk.s + tk.mark.length);
        }
      })(t.slice(ls + mlen, le), ls + mlen);
      return out;
    }
    // emphasis / style runs on a line, with their marks: a deletion either takes a run whole or
    // leaves both of its marks alone (a half-taken pair would leave `**` husks on accept)
    function stRuns(t, ls, le, mlen) {
      const out = [];
      (function walk(content, base) {
        for (const tk of parseInline(content, base)) {
          if (tk.kind === "style") { out.push({ s: tk.s, is: tk.openEnd, ie: tk.closeStart, e: tk.e }); walk(tk.inner, tk.openEnd); }
          else if (tk.kind === "strong" || tk.kind === "em" || tk.kind === "del") { const m = tk.mark.length; out.push({ s: tk.s, is: tk.s + m, ie: tk.e - m, e: tk.e }); walk(tk.inner, tk.s + m); }
        }
      })(t.slice(ls + mlen, le), ls + mlen);
      return out;
    }
    // whole-line cuts for the lines starting at `lineStarts` (non-overlapping, one newline per run)
    function stLineCuts(t, lineStarts) {
      if (!lineStarts.length) return [];
      const lines = t.split("\n"), starts = []; { let o = 0; for (const ln of lines) { starts.push(o); o += ln.length + 1; } }
      const want = new Set(lineStarts), remove = starts.map(o => want.has(o));
      return sugLineCuts(t, lines, starts, remove, null);
    }
    function stPrefixLen(line) { const b = classify(line, 0, line.length); return b.mlen || 0; }

    // Insert `str` at p as a suggestion. Inside an insertion: just type. At the edge of MY insertion:
    // extend it. Right after MY pure deletion: become its replacement (same id). Inside a code span
    // or a link (whose insides render literally) or on a blocked line: a plain, untracked edit.
    function sugInsertCore(st, p, str) {
      if (!str) return;
      let info = stLineInfo(st.t), L = info.at(p);
      if (info.kind[L] === "hidden") {   // never type INTO a directive line: stand at the end of the visible line above
        let k = L; while (k > 0 && info.kind[k] === "hidden") k--;
        p = info.kind[k] === "hidden" ? 0 : info.starts[k] + info.lines[k].length; L = k;
      }
      if (info.blocked[L]) { stSplice(st, p, 0, str, true); return; }
      const ls = info.starts[L], le = ls + info.lines[L].length, M = scanSugModel(st.t);
      const struck = a => M.segs.find(sg => sg.kind === "del" && sg.oe <= a[0] && a[1] <= sg.cs);
      for (const a of stAtoms(st.t, ls, le, stPrefixLen(info.lines[L]))) if (p > a[0] && p < a[1]) {
        const sg = struck(a); if (sg) { p = sg.ce; break; }   // 2.0.0: a struck link or code is replaced after it, never typed into
        stSplice(st, p, 0, str, true); return;
      }
      for (const sg of M.segs) {
        if (sg.kind === "ins" && p >= sg.oe && p <= sg.cs) {
          if ((p > sg.oe && p < sg.cs) || sugMineIn(M, sg.id)) { stSplice(st, p, 0, str, true); return; }
          p = p === sg.oe ? sg.os : sg.ce; break;   // the edge of someone else's insertion: stand outside it
        }
        if (sg.kind === "del" && p >= sg.oe && p <= sg.cs) { p = (p === sg.oe && sg.cs > sg.oe) ? sg.os : sg.ce; break; }
      }
      // the run of markers the caret stands in
      let Lp = p, Rp = p;
      for (let moved = true; moved;) { moved = false; for (const mk of M.markers) { if (mk.e === Lp) { Lp = mk.s; moved = true; } if (mk.s === Rp) { Rp = mk.e; moved = true; } } }
      const near = M.markers.filter(mk => mk.s >= Lp && mk.e <= Rp);
      let mk = near.find(m => m.kind === "ins" && m.close && sugMineIn(M, m.id));
      if (mk) { st.car = mk.s; stSplice(st, mk.s, 0, str, true); return; }
      mk = near.find(m => m.kind === "ins" && !m.close && sugMineIn(M, m.id));
      if (mk) { st.car = mk.e; stSplice(st, mk.e, 0, str, true); return; }
      mk = near.find(m => m.kind === "del" && m.close && m.paired && sugMineIn(M, m.id) && sugPure(M, m.id));
      if (mk) {
        const o = sugMarker("ins", mk.id), c = sugMarker("ins", mk.id, true);
        stSplice(st, mk.e, 0, o + str + c, false); st.car = mk.e + o.length + str.length; return;
      }
      const id = sugNewId(st.t), o = sugMarker("ins", id), c = sugMarker("ins", id, true);
      stSplice(st, p, 0, o + str + c, false);
      st.car = p + o.length + str.length;
      const ms = stMetaSplice(st, p + o.length + str.length + c.length, mdsLine(id, cmtUser, new Date().toISOString(), ""));
      stSplice(st, ms.at, 0, ms.ins, false);
    }
    // Mark [lo,hi) deleted. MY pending insertion inside the range really goes; text already marked
    // deleted, someone else's insertion and blocked lines are left as they are; plain text is
    // wrapped, one pair per line, never splitting a code span, link, image or chip. dir: -1 the
    // caret ends before the range, +1 / 0 after it.
    function sugDeleteCore(st, lo, hi, dir) {
      if (hi <= lo) return null;
      const M = scanSugModel(st.t), info = stLineInfo(st.t);
      const sps = [], blocked = [];
      // comment anchors are never swallowed: a deletion splits around them, and a real removal skips them
      const anchors = []; { const re = /@\{\/?c:[a-z0-9]{4,}\}/g; let m; while ((m = re.exec(st.t))) anchors.push([m.index, m.index + m[0].length]); }
      const minus = (a, b, holes) => { const out = []; let cur = a; for (const h of holes) { if (h[1] <= cur) continue; if (h[0] >= b) break; if (h[0] > cur) out.push([cur, h[0]]); cur = Math.max(cur, h[1]); } if (cur < b) out.push([cur, b]); return out; };
      for (const sg of M.segs) {
        blocked.push([sg.oe, sg.cs]);
        if (sg.kind === "ins" && sugMineIn(M, sg.id)) {
          const a = Math.max(lo, sg.oe), b = Math.min(hi, sg.cs);
          if (b > a) {
            // 2.0.0: a bold or coloured run only partly taken keeps both its marks (one left alone is raw text);
            // a run emptied this way is swept in sugCommit
            const holes = anchors.slice();
            for (let k = info.at(a); k < info.lines.length && info.starts[k] < b; k++) if (!info.blocked[k]) { const ls = info.starts[k];
              const runs = stRuns(st.t, ls, ls + info.lines[k].length, stPrefixLen(info.lines[k])), marks = sugMerge(runs.flatMap(r => [[r.s, r.is], [r.ie, r.e]]).concat([[a, b]]));
              for (const r of runs) {
                if (a <= r.s && b >= r.e) continue;
                // emptied by this delete, and all mine: its marks go too ("_x_" less its x is "__")
                if (r.s >= sg.oe && r.e <= sg.cs && !minus(r.is, r.ie, marks).length) { for (const m of [[r.s, r.is], [r.ie, r.e]]) for (const q of minus(m[0], m[1], [[a, b]])) sps.push({ at: q[0], del: q[1] - q[0] }); continue; }
                holes.push([r.s, r.is]); holes.push([r.ie, r.e]);
              } }
            for (const r of minus(a, b, sugMerge(holes))) sps.push({ at: r[0], del: r[1] - r[0] });
          }
        }
      }
      for (const mk of M.markers) blocked.push([mk.s, mk.e]);
      for (const an of anchors) blocked.push(an);
      const base = sugMerge(blocked);
      // plain regions of [lo,hi), per visible line, snapped out over atomic tokens and whole runs
      const regions = [];
      for (let k = info.at(lo); k < info.lines.length && info.starts[k] < hi; k++) {
        const ls = info.starts[k], le = ls + info.lines[k].length;
        if (info.kind[k] === "fence") {   // code is code: a deletion there applies directly, as typing does
          const a = Math.max(lo, ls), b = Math.min(hi, le);
          if (b > a) sps.push({ at: a, del: b - a });
          continue;
        }
        if (info.blocked[k]) continue;
        const mlen = stPrefixLen(info.lines[k]);
        let a = Math.max(lo, ls + mlen), b = Math.min(hi, le);
        if (b <= a) continue;
        for (const at of stAtoms(st.t, ls, le, mlen)) { if (a > at[0] && a < at[1]) a = at[0]; if (b > at[0] && b < at[1]) b = at[1]; }
        const runs = stRuns(st.t, ls, le, mlen);
        for (let moved = true, g = 0; moved && g < 20; g++) {
          moved = false;
          for (const r of runs) if (r.ie > r.is && a <= r.is && b >= r.ie && (a > r.s || b < r.e)) { a = Math.min(a, r.s); b = Math.max(b, r.e); moved = true; }
        }
        const lineBl = base.slice();
        for (const r of runs) if (!(a <= r.s && b >= r.e)) { lineBl.push([r.s, r.is]); lineBl.push([r.ie, r.e]); }
        for (const x of minus(a, b, sugMerge(lineBl))) regions.push(x);
      }
      let id = null;
      if (regions.length) {
        id = sugNewId(st.t);
        const o = sugMarker("del", id), c = sugMarker("del", id, true);
        for (const r of regions) { sps.push({ at: r[1], del: 0, ins: c, ord: 1 }); sps.push({ at: r[0], del: 0, ins: o, ord: 0 }); }
      }
      // the caret: before the range for Backspace; after it otherwise, but never past the end of the
      // last line the range touched (a selection to the next line's start would park it on the sidecar)
      let car = dir < 0 ? lo : hi;
      if (dir >= 0) { while (car > lo && st.t[car - 1] === "\n") car--; if (regions.length) car = Math.max(car, regions[regions.length - 1][1]); }
      st.car = car;
      stApply(st, sps, dir >= 0);
      if (id) {
        const M2 = scanSugModel(st.t), last = M2.segs.filter(s => s.id === id).pop();
        if (last) { const ms = stMetaSplice(st, last.ce, mdsLine(id, cmtUser, new Date().toISOString(), "")); stSplice(st, ms.at, 0, ms.ins, false); }   // (true at the document's end: the caret went past the new sidecar, onto a hidden line)
      }
      return id;
    }
    // Merge MY adjacent pure deletions (a run of backspaces is one suggestion), then sweep: unpaired
    // markers, emptied pairs, sidecars with nothing left to describe.
    function sugTidy(st) {
      for (let guard = 0; guard < 50; guard++) {
        const M = scanSugModel(st.t);
        let pair = null;
        for (const x of M.segs) {
          if (x.kind !== "del" || !sugMineIn(M, x.id) || !sugPure(M, x.id)) continue;
          const y = M.segs.find(s => s.kind === "del" && s.os === x.ce && sugMineIn(M, s.id) && sugPure(M, s.id));
          if (y) { pair = [x, y]; break; }
        }
        if (!pair) break;
        const [x, y] = pair, sps = [{ at: x.cs, del: y.oe - x.cs }];   // "@{/del:X}@{del:Y}" → nothing
        if (y.id !== x.id) {
          for (const s of M.segs) if (s.id === y.id && s !== y) { sps.push({ at: s.cs, del: s.ce - s.cs, ins: sugMarker("del", x.id, true) }); sps.push({ at: s.os, del: s.oe - s.os, ins: sugMarker("del", x.id) }); }
          sps.push({ at: y.cs, del: y.ce - y.cs, ins: sugMarker("del", x.id, true) });
          for (const c of stLineCuts(st.t, M.metaLines.filter(ml => ml.id === y.id).map(ml => ml.ls))) sps.push({ at: c[0], del: c[1] - c[0] });
        }
        stApply(st, sps, false);
      }
      const M = scanSugModel(st.t), live = new Set(), sps = [];
      for (const sg of M.segs) if (sg.cs > sg.oe) live.add(sg.id);
      for (const mk of M.markers) if (!mk.paired) sps.push({ at: mk.s, del: mk.e - mk.s });
      for (const sg of M.segs) if (sg.cs === sg.oe) { sps.push({ at: sg.cs, del: sg.ce - sg.cs }); sps.push({ at: sg.os, del: sg.oe - sg.os }); }
      const seenMeta = new Set(), dropLines = [];
      for (const ml of M.metaLines) {
        if (live.has(ml.id) && !seenMeta.has(ml.id)) { seenMeta.add(ml.id); continue; }
        dropLines.push(ml.ls);
      }
      for (const c of stLineCuts(st.t, dropLines)) sps.push({ at: c[0], del: c[1] - c[0] });
      if (sps.length) stApply(st, sps, false);
    }
    // st.log holds every splice in the order applied, each valid against the text before it: the
    // collab binding writes exactly those (one transaction), never a line-wide diff around a sidecar.
    function sugCommit(st, type) {
      sugTidy(st);
      if (st.t === text) { setCaret(Math.max(0, Math.min(st.car, text.length))); return; }
      const before = st.base;
      if (st.log && before != null && acceptMd) { const h = healSplices(before, st.log, st.t, st.car); if (h) { st.t = h.text; st.car = h.car; st.log = null; } }
      pendInline = null;
      snapshot(type);
      if (findOpenState) findAnchor = Math.min(findAnchor, st.t.length);
      text = st.t;
      if (commentsEnabled) { const c0 = text; st.car = sweepOrphanCmt(st.car); if (text !== c0) st.log = null; }
      if (type === "del" && acceptMd) {   // the marks (or colour span) of my own insertion, emptied by this delete
        const c0 = text;
        const r = styleSweep(text, st.car, st.car, -1); if (r.text !== text) { text = r.text; st.car = r.car; render(); }
        st.car = sweepOrphanSug(sweepEmptyEmph(dropEmptySpanAt(st.car))); if (text !== c0) st.log = null;
      }
      render();
      setCaret(Math.max(0, Math.min(st.car, text.length)));
      if (st.log && before != null) { fireChangeListeners({ splices: st.log, before }); _hostOnInput(); } else onInput();
      syncMenu();
    }
    function stNew(car) { return { t: text, car, base: text, log: [] }; }
    function sugInsertText(a, b, str, type) {
      if (a === b && acceptMd) a = b = afterMarker(a);   // never in front of a hidden "- " / "# " (a paste there showed the marker)
      if (a === b) str = padBlank(a, str) + str;
      const st = stNew(a);
      if (b > a) sugDeleteCore(st, a, b, 0);
      sugInsertCore(st, st.car, str);
      sugCommit(st, type || "type");
    }
    // the visible line above/below, skipping hidden directive lines (a caret move, never an edit)
    function sugHopLine(p, dir) {
      const info = stLineInfo(text), lines = info.lines, hidden = hiddenSourceLines(lines);
      let k = info.at(p) + dir;
      while (k >= 0 && k < lines.length && hidden[k]) k += dir;
      if (k < 0 || k >= lines.length) return p;
      return dir < 0 ? info.starts[k] + lines[k].length : afterMarker(info.starts[k]);
    }
    function sugDelete(a, b, mode, dir) {
      if (a !== b) { const st = stNew(a); sugDeleteCore(st, a, b, 0); sugCommit(st, "del"); return; }
      const M = getSugModel();
      const inDel = q => M.segs.find(s => s.kind === "del" && (dir < 0 ? (q > s.oe && q <= s.cs) : (q >= s.oe && q < s.cs)));
      let q = a;
      for (let g = 0; g < 200; g++) {
        q = dir < 0 ? hopHiddenLeft(q) : hopHiddenRight(q);
        const s = inDel(q); if (!s) break;
        q = dir < 0 ? s.os : s.ce;   // text already marked deleted: step over it
      }
      if (dir < 0 ? q <= 0 : q >= text.length) { setCaret(q); return; }
      if (mode === "line" || mode === "para") {   // 2.0.0: the line as drawn, both directions (lineDelRange)
        const r = lineDelRange(a, mode, dir);
        if (r) { const st = stNew(q); sugDeleteCore(st, r[0], r[1], dir); sugCommit(st, "del"); return; }
      }
      const ch = dir < 0 ? text[q - 1] : text[q];
      if (ch === "\n") { setCaret(sugHopLine(q, dir)); return; }   // a line join is never a suggestion
      let lo, hi;
      if (dir < 0) {
        hi = q;
        if (mode === "word") { lo = safeWordLeft(q); if (lo >= q) lo = prevG(q); }
        else { const at = atomicBefore(q); lo = at && !isCmk(at) ? at.s : prevG(q); }
      } else {
        lo = q;
        if (mode === "word") { hi = safeWordRight(q); if (hi <= q) hi = nextG(q); }
        else { const at = atomicAfter(q); hi = at && !isCmk(at) ? at.s + at.len : nextG(q); }
      }
      const st = stNew(q);
      sugDeleteCore(st, lo, hi, dir);
      sugCommit(st, "del");
    }
    // Enter over a selection: its text is marked deleted, then the break is suggested after it, in one undo step
    function sugEnterOver(a, b) {
      const depth = undo.length;
      sugDelete(a, b, "char", 0);
      let p = selA; for (let g = 0; g < 50; g++) { const d = getSugModel().segs.find(x => x.kind === "del" && x.cs > x.oe && p >= x.os && p < x.ce); if (!d) break; p = d.ce; }   // after the struck text, not at its line's start
      const L = inlineLine(p);
      if (!lineModel(text.slice(L.ls + L.mlen, L.le), L.ls + L.mlen).some(it => !it.zero && it.s < p)) {   // the selection ran on to a line's start: break where its text ended
        const ends = getSugModel().segs.filter(x => x.kind === "del" && x.ce <= p && x.ce > a).map(x => x.ce); if (!ends.length) { setCaret(p); return; }
        p = Math.max(...ends);
      }
      enterCarry(p, sugEnter);
      if (!extUndo && undo.length > depth + 1) undo.length = depth + 1;
    }
    function sugEnter(p) {
      // from inside text already marked deleted, the break goes after it (where typing goes too)
      for (let g = 0; g < 50; g++) { const d = getSugModel().segs.find(x => x.kind === "del" && p >= x.oe && p <= x.cs && x.cs > x.oe); if (!d) break; p = p === d.oe ? d.os : d.ce; if (p === d.os) break; }
      const ls = lineStart(p); let le = text.indexOf("\n", p); if (le < 0) le = text.length;
      const info = stLineInfo(text);
      const seg = getSugModel().segs.find(s => s.kind === "ins" && p >= s.oe && p <= s.cs);
      const spec = listEnterSpec(ls, le);
      if (info.blocked[info.at(p)] || seg || p === ls || p === ls + stPrefixLen(text.slice(ls, le)) && !spec || (spec && spec.empty)) { enterCollapsed(p); return; }
      const b = classify(text.slice(ls, le), ls, le);
      const runs = inlineRuns(ls, le, b.mlen || 0), q = enterSplitPos(p, runs), cut = runs.filter(t => t.is < q && q < t.ie).sort((x, y) => x.s - y.s || y.e - x.e);
      const co = calloutAt(p); if (quoteItemEnds(inlineLine(p)) || co && calloutEnter(p, co)) return;
      const nl = "\n" + (spec ? spec.prefix : b.type === "bq" ? quoteMark(b, co) : "");
      if (!cut.length) { sugInsertText(q, q, nl, "nl"); return; }
      if (cut.some(t => text[t.s] === "`" || text[t.s] === "[")) { enterCollapsed(p); return; }   // code and links are never tracked inside
      // 2.0.0: the bold or colour the caret is in closes before the suggested break and opens again after it,
      // both outside the suggestion (a raw break left "**" on both lines). Rejecting joins them back (sugHeal).
      const st = stNew(q), close = cut.slice().reverse().map(t => text.slice(t.ie, t.e)).join(""), open = cut.map(t => text.slice(t.s, t.is)).join("");
      stSplice(st, q, 0, close, true, true); sugInsertCore(st, st.car, nl);
      const mk = /^@\{\/ins:[a-z0-9]+\}/.exec(st.t.slice(st.car)); stSplice(st, st.car + (mk ? mk[0].length : 0), 0, open, false, true);
      sugCommit(st, "nl");
    }

    /* 2.0.0 — a suggestion edit moves markers and text by splices, and a splice can leave two runs touching
       ("*thre*" + "*e*" is "*thre**e*") or a run with nothing in it ("****"): raw asterisks either way. Each
       character's formats are carried through the same splices, so every resulting line is known exactly; a
       line that does not read back as that is written from the flat model, and every other line stays as the
       splices made it. log: [{ at, del, ins, mk? }] in the order applied (mk: `ins` is marks, not text).
       → { text, car } or null when no line needed it. Used by accept / reject and by sugCommit. */
    // Two runs of one format that a cut left touching are one run again: rejecting an Enter inside a bold run gives
    // "**bold it**__em__" back as "**bold item**". p: the cut, in `src`. → { body, at } or null
    function rejoinRuns(src, p) {
      let s = src, q = p, hit = true;
      while (hit) {
        hit = false;
        (function walk(str, base) {
          const ts = parseInline(str, base);
          for (let i = 0; i < ts.length && !hit; i++) {
            const t = ts[i], u = ts[i + 1]; if (!/^(strong|em|del|style)$/.test(t.kind)) continue;
            const is = t.kind === "style" ? t.openEnd : t.s + t.mark.length, ie = is + t.inner.length;
            if (t.e === q && u && u.s === q && u.kind === t.kind && (t.kind !== "style" || canonSpec(parseStyleSpec(t.spec)) === canonSpec(parseStyleSpec(u.spec)))) {
              s = s.slice(0, ie) + u.inner + s.slice(ie, t.e) + s.slice(u.e); q = ie; hit = true;
            } else if (t.s < q && t.e > q) walk(t.inner, is);
          }
        })(s, 0);
      }
      return s !== src && modelKey(lineModel(s, 0)) === modelKey(lineModel(src, 0)) ? { body: s, at: q } : null;
    }
    // a pair of marks around nothing ("~~~~"): invisible, but typing beside it would wake it
    function emptyRun(src) { return parseInline(src, 0).some(t => /^(strong|em|del|code)$/.test(t.kind) && (t.inner === "" || t.kind !== "code" && emptyRun(t.inner))); }
    // cuts: where an accept or reject took something out, as offsets in `after`
    function healSplices(before, log, after, car, cuts) {
      const NEW = 1, PRE = 2, own = new Array(before.length).fill(null), ZERO_RE = /@\{(\/?)(ins|del|c):[a-z0-9]{4,}\}/y;
      const eachLine = (src, fn) => { const lines = src.split("\n"), hid = hiddenSourceLines(lines), fen = fenceLines(lines, hid); let off = 0; lines.forEach((ln, k) => { fn(ln, off, hid[k] || fen[k] || isRow(ln), k, hid[k] || isRow(ln)); off += ln.length + 1; }); return lines; };
      // only the lines that differ are read (a keystroke in a long document changes one or two)
      let p0 = 0; const mx = Math.min(before.length, after.length); while (p0 < mx && before.charCodeAt(p0) === after.charCodeAt(p0)) p0++;
      let q0 = 0; while (q0 < mx - p0 && before.charCodeAt(before.length - 1 - q0) === after.charCodeAt(after.length - 1 - q0)) q0++;
      const near = (src, off, len) => off <= src.length - q0 && off + len >= p0;
      eachLine(before, (ln, off, plain) => { if (plain || !near(before, off, ln.length)) return; const m = classify(ln, 0, ln.length).mlen || 0; own.fill(PRE, off, off + m); for (const it of lineModel(ln.slice(m), off + m)) if (!it.zero) own[it.s] = it; });
      for (const sp of log) own.splice(sp.at, sp.del || 0, ...new Array((sp.ins || "").length).fill(sp.mk ? null : NEW));
      if (own.length !== after.length) return null;
      let out = [], shift = 0, car2 = car, changed = false;
      let o0 = 0, noFence = false; for (const ln of after.split("\n")) { if (/^\s*(~~~|```)/.test(ln) && own[o0 + ln.search(/\S/)] === null) noFence = true; o0 += ln.length + 1; }   // "~~~~" left by two struck runs is not a code fence
      eachLine(after, (ln, off, plain, k, hid) => {
        plain = (noFence ? hid : plain) || !near(after, off, ln.length);
        let m = plain ? 0 : classify(ln, 0, ln.length).mlen || 0;
        const misread = m > 0 && [...ln.slice(0, m)].some((ch, k) => own[off + k] === null || typeof own[off + k] === "object");   // "* words*": an italic run, not a bullet
        if (misread) m = 0;
        const body = ln.slice(m), now = plain ? null : lineModel(body, off + m);
        let line = ln;
        if (now) {
          const at = new Map(); for (const it of now) if (!it.zero) at.set(it.s, it);
          const items = []; let torn = false;
          for (let i = off + m; i < off + ln.length;) {
            ZERO_RE.lastIndex = i; const z = typeof own[i] === "object" && own[i] ? null : ZERO_RE.exec(after);
            if (z) { items.push({ zero: true, sug: z[2] !== "c", close: z[1] === "/", text: z[0], s: i }); i += z[0].length; continue; }
            const o = own[i];
            if (o === NEW || o === PRE) { const cp = String.fromCodePoint(after.codePointAt(i)), p = at.get(i); items.push({ ch: true, text: cp, s: i, fm: Object.assign({}, p && p.fm), st: Object.assign({}, p && p.st) }); i += cp.length; continue; }
            if (o && o.atom && !after.startsWith(o.text, i)) {   // edited inside (a link's words): it is what the new line reads there
              const p = at.get(i); if (!p || !p.atom) { torn = true; break; }
              items.push(p); i += p.text.length; continue;
            }
            if (o) { items.push(Object.assign({}, o, { s: i, fm: Object.assign({}, o.fm), st: Object.assign({}, o.st) })); i += o.text.length; continue; }
            i++;   // a mark: written again below if it is still needed
          }
          const seen = items.some(it => !it.zero);
          if (torn) {} else if (seen ? misread || modelKey(now) !== modelKey(items) || emptyRun(body) : body !== items.map(it => it.text).join("")) {
            const txt = its => its.filter(it => !it.zero).map(it => it.text).join(""), ser = serializeModel(items);
            if (txt(lineModel(ser.text, 0)) === txt(items)) {
              line = ln.slice(0, m) + ser.text; changed = true;
              if (car >= off && car <= off + ln.length) { let q = -1; items.forEach((it, k) => { if (it.s < car) q = k; }); car2 = off + shift + m + (q >= 0 ? ser.pos[q] + items[q].text.length : 0); }
            }
          }
        }
        if (now && line === ln && cuts) {
          let src = ln.slice(m), k = car >= off && car <= off + ln.length ? car - off - m : null; const s0 = src;
          for (let x = cuts.length - 1; x >= 0; x--) {   // right to left: a cut further left has not moved
            const c = cuts[x] - off - m; if (c <= 0 || c >= ln.length - m) continue;
            const r = rejoinRuns(src, c); if (!r) continue;
            if (k !== null) k = k > c ? Math.max(r.at, k - (src.length - r.body.length)) : Math.min(k, r.at);
            src = r.body;
          }
          if (src !== s0) { line = ln.slice(0, m) + src; changed = true; if (k !== null) car2 = off + shift + m + k; }
        }
        if (car > off + ln.length) car2 += line.length - ln.length;
        shift += line.length - ln.length; out.push(line);
      });
      return changed ? { text: out.join("\n"), car: Math.max(0, car2) } : null;
    }
    /* ---- accept / reject: one undo step, one collab transaction (the splice-list contract) ---- */
    function sugResolveOp(mode, ids) {
      if (readOnly || !sugEnabled) return 0;
      const M = getSugModel();
      const n = ids ? M.ids.filter(id => ids.has(id)).length : M.ids.length;
      const cuts = sugPlan(text, mode, ids);
      if (!cuts.length) return 0;
      const before = text, splices = cuts.slice().reverse().map(c => ({ at: c[0], del: c[1] - c[0], ins: "" }));
      let a = selA, b = selB;
      for (const sp of splices) { a = rebasePos(a, sp.at, sp.del, 0); b = rebasePos(b, sp.at, sp.del, 0); }
      fireBeforeDiscreteOp();
      snapshot("sug"); lastType = null; pendInline = null;
      text = sugApply(text, cuts);
      let gone = 0; const at = cuts.slice().sort((x, y) => x[0] - y[0]).map(c => { const q = c[0] - gone; gone += c[1] - c[0]; return q; });
      const applied = text, healed = healSplices(before, splices, applied, a, at);
      if (findOpenState) findAnchor = Math.min(findAnchor, text.length);
      sugFocusId = null; hideSugCard();
      if (commentsEnabled) a = b = sweepOrphanCmt(a);   // a comment whose text went with the suggestion
      render();
      if (document.activeElement === surface) setCaret(a, b); else { selA = a; selB = b; applyReveal(); notifyCaret(); }
      fireChangeListeners({ splices, before });
      if (healed) { text = healed.text; a = b = healed.car; render(); if (document.activeElement === surface) setCaret(a, b); else { selA = a; selB = b; applyReveal(); notifyCaret(); } for (const f of changeListeners) { try { f(); } catch (_) {} } }
      _hostOnInput();
      fireBeforeDiscreteOp();
      return n;
    }
    function sugIdAtCaret() {
      const M = getSugModel(), p = selA;
      const hit = M.segs.find(s => p >= s.oe && p <= s.cs) || M.segs.find(s => p >= s.os && p <= s.ce);
      return hit ? hit.id : null;
    }
    function acceptSuggestion(id) { id = id || sugIdAtCaret(); return id ? sugResolveOp("accept", new Set([id])) > 0 : false; }
    function rejectSuggestion(id) { id = id || sugIdAtCaret(); return id ? sugResolveOp("reject", new Set([id])) > 0 : false; }
    function acceptAllSuggestions() { const n = sugResolveOp("accept", null); if (n) toast(n === 1 ? "Accepted 1 suggestion" : "Accepted " + n + " suggestions"); return n; }
    function rejectAllSuggestions() { const n = sugResolveOp("reject", null); if (n) toast(n === 1 ? "Rejected 1 suggestion" : "Rejected " + n + " suggestions"); return n; }

    /* ---- the mode toggle ---- */
    function setSuggesting(v, persist) {
      if (!sugEnabled || readOnly) return false;
      suggesting = !!v;
      if (persist !== false) { try { localStorage.setItem(SUG_MODE_KEY, suggesting ? "1" : "0"); } catch (_) {} }
      surface.classList.toggle("mde-suggesting", suggesting);
      updateSugUi();
      return suggesting;
    }

    /* ---- paint: every leaf inside a pair gets the kind's class; a line that is wholly one kind is
       marked too, so a preview can drop it ---- */
    function paintSug() {
      const M = getSugModel();
      const any = M.segs.length > 0;
      surface.classList.toggle("mde-has-sug", any);
      if (any) {
        const segs = M.segs;   // sorted by os; leaves are in source order
        let si = 0;
        for (const lf of leaves) {
          if (!lf.len || isCmk(lf)) continue;
          while (si < segs.length && segs[si].cs <= lf.s) si++;
          for (let k = si; k < segs.length && segs[k].oe <= lf.s; k++) {
            const sg = segs[k];
            if (lf.s >= sg.oe && lf.s + lf.len <= sg.cs) {
              lf.el.classList.add(sg.kind === "ins" ? "mde-sug-ins" : "mde-sug-del");
              lf.el.dataset.sug = sg.id;
              if (sg.id === sugFocusId) lf.el.classList.add("mde-sug-focus");
              break;
            }
          }
        }
        // whole lines: every visible content leaf of the block carries the same kind
        let li = 0;
        for (const bk of blocks) {
          let kind = null, mixed = false, seen = false;
          while (li < leaves.length && leaves[li].s < bk.s) li++;
          for (let j = li; j < leaves.length && leaves[j].s <= bk.e; j++) {
            const lf = leaves[j];
            if (!lf.len || lf.atomic && !(lf.el.classList && lf.el.classList.contains("chip")) || !bk.el.contains(lf.el)) continue;
            const cls = lf.el.classList;
            if (cls.contains("mk") || cls.contains("lmk") || cls.contains("stymk")) continue;
            if (!/\S/.test(lf.el.textContent || "")) continue;
            seen = true;
            const k = cls.contains("mde-sug-ins") ? "ins" : cls.contains("mde-sug-del") ? "del" : "none";
            if (kind == null) kind = k; else if (kind !== k) { mixed = true; break; }
          }
          if (seen && !mixed && kind !== "none") bk.el.classList.add(kind === "ins" ? "mde-sug-lins" : "mde-sug-ldel");
        }
      }
      updateSugUi();
      if (sugCardEl && sugCardEl.classList.contains("open")) placeSugCard();
    }

    /* ---- the card: author, time, the note, ✓ / ✕ — for the caret's suggestion, or the pointer's ---- */
    let sugCardEl = null, sugCardHideT = 0, sugCardBy = null;
    function ensureSugCard() {
      if (sugCardEl) return sugCardEl;
      sugCardEl = document.createElement("div");
      sugCardEl.className = "mde-sug-card"; sugCardEl.setAttribute("contenteditable", "false"); sugCardEl.setAttribute("role", "group");
      sugCardEl.addEventListener("mouseenter", () => { clearTimeout(sugCardHideT); });
      sugCardEl.addEventListener("mouseleave", () => { if (sugCardBy === "hover") scheduleSugCardHide(); });
      document.body.appendChild(sugCardEl);
      return sugCardEl;
    }
    function sugLeavesOf(id) { return leaves.filter(lf => lf.el && lf.el.dataset && lf.el.dataset.sug === id && isVisible(lf.el)); }
    function placeSugCard() {
      if (!sugCardEl || !sugFocusId) return;
      const ls = sugLeavesOf(sugFocusId);
      if (!ls.length) { hideSugCard(); return; }
      const rects = []; for (const lf of ls) for (const r of lf.el.getClientRects()) rects.push(r);
      if (!rects.length) { hideSugCard(); return; }
      const last = rects[rects.length - 1], first = rects[0], M = 8;
      const w = sugCardEl.offsetWidth || 240, h = sugCardEl.offsetHeight || 60;
      let left = Math.min(Math.max(M, first.left), window.innerWidth - w - M);
      let top = last.bottom + 6;
      if (top + h > window.innerHeight - M) top = Math.max(M, first.top - h - 6);
      sugCardEl.style.left = left + "px"; sugCardEl.style.top = top + "px";
    }
    function showSugCard(id, by) {
      if (sugPreview || !sugEnabled) return;
      const M = getSugModel();
      if (!M.ids.includes(id)) { hideSugCard(); return; }
      clearTimeout(sugCardHideT);
      const el = ensureSugCard(), md = M.meta.get(id) || {};
      const changed = sugFocusId !== id;
      sugFocusId = id; sugCardBy = by;
      if (changed || !el.classList.contains("open")) {
        el.innerHTML = "";
        const head = document.createElement("div"); head.className = "mde-sug-card-h";
        const who = document.createElement("span"); who.className = "mde-sug-who"; who.textContent = md.authorName || "Unknown";
        const when = document.createElement("span"); when.className = "mde-sug-when"; when.textContent = md.ts ? fmtCmtTime(md.ts) : "";
        head.appendChild(who); head.appendChild(when);
        if (!readOnly) {
          const acts = document.createElement("span"); acts.className = "mde-sug-acts";
          const ok = iconBtn(SUG_ICONS.check, "Accept suggestion (⌘⌥Enter)", e => { e.preventDefault(); e.stopPropagation(); acceptSuggestion(id); });
          ok.className = "mde-sug-ok";
          const no = iconBtn(SUG_ICONS.x, "Reject suggestion (⌘⌥⌫)", e => { e.preventDefault(); e.stopPropagation(); rejectSuggestion(id); });
          no.className = "mde-sug-no";
          acts.appendChild(ok); acts.appendChild(no); head.appendChild(acts);
        }
        el.appendChild(head);
        if (md.note) { const n = document.createElement("div"); n.className = "mde-sug-note"; n.textContent = md.note; el.appendChild(n); }
        el.classList.add("open");
        repaintSugFocus();
      }
      placeSugCard();
    }
    function repaintSugFocus() {
      for (const lf of leaves) if (lf.el && lf.el.classList) lf.el.classList.toggle("mde-sug-focus", !!sugFocusId && lf.el.dataset && lf.el.dataset.sug === sugFocusId);
    }
    function hideSugCard() {
      clearTimeout(sugCardHideT);
      if (sugCardEl) sugCardEl.classList.remove("open");
      if (sugFocusId) { sugFocusId = null; repaintSugFocus(); }
      sugCardBy = null;
    }
    function scheduleSugCardHide() { clearTimeout(sugCardHideT); sugCardHideT = setTimeout(() => { if (sugCardBy === "hover") { const c = sugIdAtCaret(); if (c && selA === selB && document.activeElement === surface) showSugCard(c, "caret"); else hideSugCard(); } }, 280); }
    function sugOnCaret() {
      if (!sugEnabled || sugPreview) return;
      if (sugCardBy === "hover") return;
      const id = sugIdAtCaret();
      if (id) showSugCard(id, "caret"); else if (sugCardBy === "caret") hideSugCard();
    }
    if (sugEnabled) {
      surface.addEventListener("mouseover", e => {
        if (sugPreview) return;
        const el = e.target && e.target.closest ? e.target.closest("[data-sug]") : null;
        if (el && surface.contains(el)) showSugCard(el.dataset.sug, "hover");
        else if (sugCardBy === "hover") scheduleSugCardHide();
      });
      surface.addEventListener("mouseleave", () => { if (sugCardBy === "hover") scheduleSugCardHide(); });
      window.addEventListener("scroll", () => { if (sugCardEl && sugCardEl.classList.contains("open")) placeSugCard(); }, true);
      window.addEventListener("resize", () => { if (sugCardEl && sugCardEl.classList.contains("open")) placeSugCard(); });
    }

    /* ---- preview: paint only. The surface stops being editable, the toolbar goes inert, a thin bar
       says what you are looking at, and Exit (or Esc) puts everything back exactly. Writes nothing. ---- */
    let sugBarEl = null, sugPvSaved = null;
    function enterSugPreview(mode) {
      if (mode !== "accept" && mode !== "reject") return;
      if (sugPreview === mode) return;
      if (!sugPreview) sugPvSaved = { a: selA, b: selB, ce: surface.getAttribute("contenteditable"), focused: document.activeElement === surface };
      sugPreview = mode;
      hideSugCard();
      surface.classList.remove("mde-sug-pv-accept", "mde-sug-pv-reject");
      surface.classList.add("mde-sug-pv-" + mode);
      surface.setAttribute("contenteditable", "false");
      if (barEl) barEl.setAttribute("inert", "");
      if (!sugBarEl) {
        sugBarEl = document.createElement("div"); sugBarEl.className = "mde-sug-pvbar"; sugBarEl.setAttribute("contenteditable", "false"); sugBarEl.setAttribute("role", "status");
        const t = document.createElement("span"); t.className = "mde-sug-pvbar-t"; sugBarEl.appendChild(t);
        const x = document.createElement("button"); x.type = "button"; x.className = "mde-sug-pvbar-x"; x.textContent = "Exit";
        x.addEventListener("click", e => { e.preventDefault(); exitSugPreview(); });
        sugBarEl.appendChild(x);
      }
      sugBarEl.querySelector(".mde-sug-pvbar-t").textContent = "Previewing: as if " + (mode === "accept" ? "accepted" : "rejected");
      if (surface.parentNode && sugBarEl.parentNode !== surface.parentNode) surface.parentNode.insertBefore(sugBarEl, surface);
      const xb = sugBarEl.querySelector(".mde-sug-pvbar-x"); if (xb && xb.focus) xb.focus({ preventScroll: true });
      if (wcRefresh) wcRefresh();
      updateSugUi();
    }
    function exitSugPreview(silent) {
      if (!sugPreview) return;
      sugPreview = null;
      surface.classList.remove("mde-sug-pv-accept", "mde-sug-pv-reject");
      const sv = sugPvSaved || {}; sugPvSaved = null;
      if (sv.ce == null) surface.removeAttribute("contenteditable"); else surface.setAttribute("contenteditable", sv.ce);
      if (barEl) barEl.removeAttribute("inert");
      if (sugBarEl && sugBarEl.parentNode) sugBarEl.parentNode.removeChild(sugBarEl);
      if (wcRefresh) wcRefresh();
      updateSugUi();
      if (!silent) {
        surface.focus({ preventScroll: true });
        setCaret(Math.min(selA, text.length), selB !== selA ? Math.min(selB, text.length) : null);   // live: a remote edit may have rebased it
      }
    }
    document.addEventListener("keydown", e => { if (sugPreview && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); exitSugPreview(); } }, true);

    /* ---- the review menu (the engine's own context menu, opened at the toolbar button) ---- */
    function sugMenuRows() {
      const rows = [], n = getSugModel().ids.length;
      if (sugEnabled && !readOnly) rows.push({ label: "Suggesting (edits become suggestions)", ico: SUG_ICONS.mode, check: suggesting, run: () => { setSuggesting(!suggesting); refocus(); } });
      if (n) {
        rows.push({ group: n === 1 ? "1 suggestion" : n + " suggestions" });
        if (!readOnly) {
          rows.push({ label: "Accept all", ico: SUG_ICONS.check, run: () => { acceptAllSuggestions(); refocus(); } });
          rows.push({ label: "Reject all", ico: SUG_ICONS.x, run: () => { rejectAllSuggestions(); refocus(); } });
        }
        rows.push({ label: "Preview as if accepted", check: sugPreview === "accept", run: () => enterSugPreview("accept") });
        rows.push({ label: "Preview as if rejected", check: sugPreview === "reject", run: () => enterSugPreview("reject") });
      }
      return rows;
    }
    let sugBtns = null;   // { btn, count } once the toolbar has it
    function updateSugUi() {
      if (!sugBtns) return;
      const n = getSugModel().ids.length;
      sugBtns.btn.classList.toggle("on", suggesting);
      sugBtns.count.textContent = n ? String(n) : "";
      const t = (suggesting ? "Suggesting: your edits are suggestions" : "Editing: your edits change the text") +
        (n ? " · " + (n === 1 ? "1 suggestion" : n + " suggestions") : "") + " (⌘⌥⇧X)";
      sugBtns.btn.title = t; sugBtns.btn.setAttribute("aria-label", t);
    }
    surface.classList.toggle("mde-suggesting", suggesting);
    sugRefresh = paintSug;
    sugCaretRefresh = sugOnCaret;
    // after a plain delete / cut / paste-over: the same sweep, part of the caller's undo step
    function sweepOrphanSug(car) {
      if (!/@\{\/?(?:ins|del):|%%mds:/.test(text)) return car;
      const M0 = getSugModel(); if (!M0.markers.length && !M0.metaLines.length) return car;
      const st = { t: text, car, log: [] }; sugTidy(st);
      if (st.t !== text) { const h = acceptMd ? healSplices(text, st.log, st.t, st.car) : null; if (h) { st.t = h.text; st.car = h.car; } text = st.t; render(); }
      return st.car;
    }

    const wcEnabled = opts.wordCount !== false;
    let wcTb = null;   // 1.19.0: the toolbar's copy of the count (touch screens; see buildToolbar)
    let wcRoot = null, wcPill = null, wcModal = null, wcScrim = null, wcCheck = null;
    let wcPlaceRaf = 0, wcCountRaf = 0;
    const wcPillHint = "Word count (" + (typeof navigator !== "undefined" && navigator.platform && /Mac/.test(navigator.platform) ? "⇧⌘C" : "Ctrl+Shift+C") + ")";
    function wcLoadVisible() { try { const v = localStorage.getItem("mde-wc-pill"); return v === null ? true : v === "1"; } catch (_) { return true; } }
    let wcVisible = wcLoadVisible();
    function wcSaveVisible(v) { try { localStorage.setItem("mde-wc-pill", v ? "1" : "0"); } catch (_) {} }

    let wcUnit = (function () { try { return localStorage.getItem("mde-wc-unit") === "chars" ? "chars" : "words"; } catch (_) { return "words"; } })();
    function wcSaveUnit(u) { wcUnit = u === "chars" ? "chars" : "words"; try { localStorage.setItem("mde-wc-unit", wcUnit); } catch (_) {} }
    function wcNoun(n) { return wcUnit === "chars" ? (n === 1 ? " character" : " characters") : (n === 1 ? " word" : " words"); }

    const WC_MODES = { written: "", accept: "if accepted", reject: "if rejected" };
    let wcMode = (function () { try { const v = localStorage.getItem("mde-wc-mode"); return v && WC_MODES[v] != null ? v : "written"; } catch (_) { return "written"; } })();
    function setWcMode(m) {
      if (WC_MODES[m] == null) return;
      wcMode = m; try { localStorage.setItem("mde-wc-mode", m); } catch (_) {}
      updateWordCount();
    }
    function wcHasSug() { return getSugModel().segs.length > 0; }

    // Clean text for counting. Mirrors rangeToPlain but ALSO drops list bullets/
    // numbers and structural lines (rules, blanks) — Google Docs excludes those
    // from its counts too. Reuses the same renderer primitives, so chips, styles,
    // and comments are handled identically to the clean copy-out path.
    function wcPlain(src, noStrike) {
      const lines = (src == null ? text : src).split("\n"), out = []; let i = 0;
      const plain = c => inlineToPlain(c, noStrike === true);
      const hidden = commentLines(lines);
      while (i < lines.length) {
        if (hidden[i]) { i++; continue; }                    // <!--…--> comment block — never counted
        const tr = tableRunEnd(lines, i);
        if (tr) {
          const [hdr, j] = tr;
          out.push(splitCells(lines[hdr]).map(plain).join(" "));
          for (let k = hdr + 2; k < j; k++) out.push(splitCells(lines[k]).map(plain).join(" "));
          i = j; continue;
        }
        const ln = lines[i], b = classify(ln, 0, ln.length);
        if (b.type === "meta" || b.type === "hr" || b.type === "blank") { i++; continue; }   // %%…%% / --- / empty
        // headings/quotes/bullets/numbers/checklists: keep the CONTENT, drop the marker prefix
        out.push(plain((b.type === "h" || b.type === "bq" || b.type === "li" || b.type === "ol" || b.type === "task") ? (b.type === "h" || b.type === "bq" ? unescOl(ln.slice(b.mlen)) : ln.slice(b.mlen)) : unescOl(ln)));
        i++;
      }
      return out.join("\n");
    }
    // No args → whole doc. With a non-empty [from,to) source range → count only that
    // slice (the highlighted-portion count). Same cleaning either way, so a selection's
    // markdown marks / chips / comments / style spans never inflate the number.
    function wcCounts(from, to, mode) {
      const ranged = from != null && to != null && from !== to;
      mode = mode || sugPreview || wcMode;
      const resolve = mode !== "written" && WC_MODES[mode] != null && wcHasSug();
      const lo = Math.min(from, to), hi = Math.max(from, to);
      const src = ranged ? (resolve ? sugResolveRange(text, mode, lo, hi) : text.slice(lo, hi))
                         : (resolve ? sugResolve(text, mode) : text);
      return wcTally(wcPlain(src));
    }
    function wcTally(p) {
      const words = (p.match(/\S+/g) || []).length;        // runs of non-whitespace
      const chars = p.replace(/\n/g, "").length;           // chars incl. spaces; newlines (paragraph breaks) not counted
      const charsNoSpaces = p.replace(/\s/g, "").length;   // strip every whitespace
      return { words: words, chars: chars, charsNoSpaces: charsNoSpaces };
    }
    // SMART WORD COUNT (1.26.0): the section a COLLAPSED caret is in (wcSectionAt, module scope,
    // has the rules: the H1 section, or since 1.27.3 the nearest enclosing ## option that opens
    // with its own `>` prompt), or null: a selection, a caret above the first H1, a doc with no H1.
    // The heading index is rebuilt only when the text changes; a caret move reuses it.
    let wcSecKey = null, wcSecIx = null;
    function wcSection() {
      if (selA !== selB) return null;
      // a caret in a table cell leaves selA/selB where they were; the table's own source start
      // (.mtable-wrap[data-s]) says which section it is in
      const tw = lastCellEl && lastCellEl.isConnected && lastCellEl.closest ? lastCellEl.closest(".mtable-wrap") : null;
      const at = tw && isFinite(+tw.dataset.s) ? +tw.dataset.s : selB;
      if (wcSecKey !== text) {
        const lines = text.split("\n"), hidden = hiddenSourceLines(lines), fence = fenceLines(lines, hidden);
        wcSecIx = wcH1Index(text, lines.map((_, k) => hidden[k] ? 1 : fence[k] ? 2 : 0));
        wcSecKey = text;
      }
      return wcSectionAt(wcSecIx, at);
    }
    // The section's counts: its body, resolved for the count mode like a selection, with heading
    // and `>` lines removed and struck text dropped.
    function wcSectionCounts(sec, mode) {
      mode = mode || sugPreview || wcMode;
      const resolve = mode !== "written" && WC_MODES[mode] != null && wcHasSug();
      const src = resolve ? sugResolveRange(text, mode, sec.from, sec.to) : text.slice(sec.from, sec.to);
      const lines = src.split("\n"), hidden = hiddenSourceLines(lines), fence = fenceLines(lines, hidden);
      return wcTally(wcPlain(wcSectionSource(src, lines.map((_, k) => hidden[k] ? 1 : fence[k] ? 2 : 0)), true));
    }
    function wcFmt(n) { try { return n.toLocaleString(); } catch (_) { return String(n); } }

    function buildWcDom() {
      wcRoot = document.createElement("div"); wcRoot.className = "mde-wc-root";
      wcPill = document.createElement("button");
      wcPill.type = "button"; wcPill.className = "mde-wc-pill";
      wcPill.title = wcPillHint;
      wcPill.setAttribute("aria-label", "Word count");
      wcPill.addEventListener("click", function (e) { e.preventDefault(); openWordCount(); });
      wcRoot.appendChild(wcPill);
      document.body.appendChild(wcRoot);
      window.addEventListener("scroll", onWcReflow, true);
      window.addEventListener("resize", onWcReflow);
      placeWc(); updateWordCount();
    }
    function onWcReflow() { if (wcPlaceRaf) return; wcPlaceRaf = requestAnimationFrame(function () { wcPlaceRaf = 0; placeWc(); }); }
    // Overlay the stage's VISIBLE band (same approach as the TOC root) so the pill
    // pins to the bottom-left of the editing area whether the stage scrolls
    // internally or the whole window scrolls.
    function placeWc() {
      if (!wcRoot || !stage) return;
      const r = stage.getBoundingClientRect();
      const top = Math.max(0, r.top), bottom = Math.min(window.innerHeight, r.bottom);
      wcRoot.style.left = r.left + "px"; wcRoot.style.width = r.width + "px";
      wcRoot.style.top = top + "px"; wcRoot.style.height = Math.max(0, bottom - top) + "px";
    }
    function updateWordCount() {
      if (!wcPill && !wcTb) return;
      // Per-user, local selection: when this user has a highlight, the pill shows the
      // word count of the highlighted portion only; with no highlight it shows the full
      // doc. (Each collaborator reads their OWN selection, so the pill is inherently per-user.)
      // SMART WORD COUNT (1.26.0): with a collapsed caret inside a section (wcSection), both copies count
      // that section's body, as "212 / 250" when its prompt states a limit (words only: in
      // Characters mode the limit, which is in words, is not shown). Over the limit, the number
      // takes the warning colour; nothing else changes.
      const sel = selA !== selB, sec = sel ? null : wcSection();
      const cnt = sel ? wcCounts(selA, selB) : sec ? wcSectionCounts(sec) : wcCounts();
      const n = wcUnit === "chars" ? cnt.chars : cnt.words;
      const lim = sec && wcUnit === "words" ? sec.limit : null, over = lim != null && n > lim;
      const mode = sugPreview || wcMode, tag = wcHasSug() && WC_MODES[mode] ? " " + WC_MODES[mode] : "";
      const full = !sec ? wcFmt(n) + wcNoun(n) + (sel ? " selected" : "") + tag
        : (sec.title || "This section") + " · " + (lim != null ? wcFmt(n) + " of " + wcFmt(lim) + " words" + (over ? " (" + wcFmt(n - lim) + " over)" : "") : wcFmt(n) + wcNoun(n)) + tag;
      if (wcPill) {
        wcPill.textContent = lim != null ? wcFmt(n) + " / " + wcFmt(lim) + " words" + tag : wcFmt(n) + wcNoun(n) + (sel ? " selected" : "") + tag;
        wcPill.title = sec ? full : wcPillHint;
        wcPill.classList.toggle("sel", sel);
        wcPill.classList.toggle("sec", !!sec);
        wcPill.classList.toggle("over", over);
        wcPill.classList.toggle("hidden", !wcVisible);
      }
      // The bar's copy says the same thing in the box it has: "942 words", or "12 selected" while
      // text is highlighted. The full line (with any "if accepted" tag) is its tooltip.
      if (wcTb) {
        // "chars", not "characters": the bar's box is sized for "99,999 selected" and must not grow.
        // "9,999 / 9,999" (13 characters) is narrower than "99,999 selected", so the box never grows.
        wcTb.textContent = sel ? wcFmt(n) + " selected" : lim != null ? wcFmt(n) + " / " + wcFmt(lim) : wcFmt(n) + (wcUnit === "chars" ? (n === 1 ? " char" : " chars") : wcNoun(n));
        wcTb.title = full;
        wcTb.classList.toggle("sel", sel);
        wcTb.classList.toggle("sec", !!sec);
        wcTb.classList.toggle("over", over);
        wcTb.classList.toggle("off", !wcVisible);   // 1.23.1: only off touch (md-editor.css)
      }
    }
    // Coalesce per-keystroke renders into one recompute per frame.
    function scheduleWcCount() { if (wcCountRaf) return; wcCountRaf = requestAnimationFrame(function () { wcCountRaf = 0; updateWordCount(); }); }

    function buildWcModal() {
      wcScrim = document.createElement("div"); wcScrim.className = "mde-wcmodal-scrim";
      wcModal = document.createElement("div"); wcModal.className = "mde-wcmodal";
      wcModal.setAttribute("role", "dialog"); wcModal.setAttribute("aria-modal", "true"); wcModal.setAttribute("aria-label", "Word count");
      wcModal.innerHTML =
        '<div class="mde-wc-h">Word Count<span class="mde-wc-sub" data-wc-sub></span></div>' +
        '<div class="mde-wc-rows">' +
          '<div class="mde-wc-row"><span class="mde-wc-k">Words</span><span class="mde-wc-v" data-wc="words">0</span></div>' +
          '<div class="mde-wc-row"><span class="mde-wc-k">Characters</span><span class="mde-wc-v" data-wc="chars">0</span></div>' +
          '<div class="mde-wc-row"><span class="mde-wc-k">Characters excluding spaces</span><span class="mde-wc-v" data-wc="charsNoSpaces">0</span></div>' +
          '<div class="mde-wc-row mde-wc-secrow"><span class="mde-wc-k">This section<span class="mde-wc-sect" data-wc-sect></span></span><span class="mde-wc-v" data-wc="section">0</span></div>' +
        '</div>' +
        '<div class="mde-wc-modes" role="radiogroup" aria-label="Count">' +
          '<button type="button" role="radio" data-wcm="written">As written</button>' +
          '<button type="button" role="radio" data-wcm="accept">If accepted</button>' +
          '<button type="button" role="radio" data-wcm="reject">If rejected</button>' +
        '</div>' +
        '<label class="mde-wc-toggle"><input type="checkbox" class="mde-wc-cb"><span>Display word count while typing</span></label>' +
        '<div class="mde-wc-unit" role="radiogroup" aria-label="Count shown while typing">' +
          '<span class="mde-wc-unit-k">Show</span>' +
          '<button type="button" role="radio" data-wcu="words">Words</button>' +
          '<button type="button" role="radio" data-wcu="chars">Characters</button>' +
        '</div>' +
        '<div class="mde-wc-actions"><button type="button" class="mde-wc-cancel">Cancel</button><button type="button" class="mde-wc-ok">OK</button></div>';
      wcCheck = wcModal.querySelector(".mde-wc-cb");
      wcModal.querySelectorAll("[data-wcm]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); wcPendMode = b.dataset.wcm; fillWcModal(); }));
      wcModal.querySelectorAll("[data-wcu]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); wcPendUnit = b.dataset.wcu; fillWcModal(); }));
      wcCheck.addEventListener("change", () => fillWcModal());   // the unit choice dims while the pill is off
      wcModal.querySelector(".mde-wc-cancel").addEventListener("click", function (e) { e.preventDefault(); closeWordCount(false); });
      wcModal.querySelector(".mde-wc-ok").addEventListener("click", function (e) { e.preventDefault(); closeWordCount(true); });
      wcScrim.addEventListener("mousedown", function (e) { if (e.target === wcScrim) { e.preventDefault(); closeWordCount(false); } });
      wcScrim.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); closeWordCount(false); }
        else if (e.key === "Enter") { e.preventDefault(); closeWordCount(true); }
      });
      wcScrim.appendChild(wcModal);
      document.body.appendChild(wcScrim);
    }
    let wcPendMode = null;   // the modal's pick, committed on OK (Cancel leaves the count as it was)
    let wcPendUnit = null;   // likewise for the pill's unit
    function fillWcModal() {
      // Mirror the pill: with a highlight, the modal reports the selection's counts.
      const sel = selA !== selB, mode = sugPreview || wcPendMode || wcMode;
      const c = sel ? wcCounts(selA, selB, mode) : wcCounts(null, null, mode);
      wcModal.querySelector('[data-wc="words"]').textContent = wcFmt(c.words);
      wcModal.querySelector('[data-wc="chars"]').textContent = wcFmt(c.chars);
      wcModal.querySelector('[data-wc="charsNoSpaces"]').textContent = wcFmt(c.charsNoSpaces);
      const sub = wcModal.querySelector('[data-wc-sub]'); if (sub) sub.textContent = sel ? "Selection" : "";
      // 1.26.0: the rows above stay whole-document; "This section" is the caret's section (wcSection: its H1, or a prompted ## option, 1.27.3) (words,
      // with its limit), shown only when the caret is in one and nothing is highlighted.
      const sec = sel ? null : wcSection(), srow = wcModal.querySelector(".mde-wc-secrow");
      srow.classList.toggle("on", !!sec);
      if (sec) {
        const sw = wcSectionCounts(sec, mode).words, sv = srow.querySelector('[data-wc="section"]');
        sv.textContent = wcFmt(sw) + (sec.limit != null ? " / " + wcFmt(sec.limit) : "");
        sv.classList.toggle("over", sec.limit != null && sw > sec.limit);
        srow.querySelector("[data-wc-sect]").textContent = sec.title;
      }
      const modes = wcModal.querySelector(".mde-wc-modes");
      modes.hidden = !wcHasSug() || !!sugPreview;
      modes.querySelectorAll("[data-wcm]").forEach(b => { const on = b.dataset.wcm === mode; b.classList.toggle("on", on); b.setAttribute("aria-checked", on ? "true" : "false"); });
      const unit = wcPendUnit || wcUnit, ug = wcModal.querySelector(".mde-wc-unit"), pillOn = !!wcCheck.checked;
      ug.classList.toggle("off", !pillOn);
      ug.querySelectorAll("[data-wcu]").forEach(b => { const on = b.dataset.wcu === unit; b.classList.toggle("on", on); b.setAttribute("aria-checked", on ? "true" : "false"); b.disabled = !pillOn; });
    }
    function openWordCount() {
      if (!wcEnabled) return;
      if (!wcModal) buildWcModal();
      wcPendMode = null; wcPendUnit = null;
      wcCheck.checked = wcVisible;   // before the fill: the unit group reads it
      fillWcModal();
      wcScrim.classList.add("open");
      const ok = wcModal.querySelector(".mde-wc-ok"); if (ok && ok.focus) ok.focus({ preventScroll: true });
    }
    function closeWordCount(commit) {
      if (!wcScrim) return;
      if (commit) { wcVisible = !!wcCheck.checked; wcSaveVisible(wcVisible); if (wcPendMode) setWcMode(wcPendMode); if (wcPendUnit) wcSaveUnit(wcPendUnit); updateWordCount(); }
      wcPendMode = null; wcPendUnit = null;
      wcScrim.classList.remove("open");
      refocus();
    }
    if (wcEnabled) { buildWcDom(); wcRefresh = scheduleWcCount; wcCaretRefresh = scheduleWcCount; }

    const ZOOM_STEPS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
    function loadZoom() { try { const v = parseFloat(localStorage.getItem("mde-zoom")); return (v >= 0.5 && v <= 2) ? v : 1; } catch (_) { return 1; } }
    let zoom = loadZoom();
    function setZoom(z) {
      z = Math.max(0.5, Math.min(2, parseFloat(z) || 1));
      zoom = z;
      try { localStorage.setItem("mde-zoom", String(z)); } catch (_) {}
      surface.style.setProperty("--mde-zoom", z);
      // the page box follows the type; the overlays that are only re-pinned on render/scroll
      // (ruler, table breakout, remote carets) are re-pinned here, since a zoom renders nothing
      applyDocBox(true);
      if (rulerOn) syncRuler();
      applyTableBleed();
      if (remoteCarets.length) positionRemoteCarets();
      if (barRefresh) barRefresh();
    }
    function getZoom() { return zoom; }
    surface.style.setProperty("--mde-zoom", zoom);

    /* ======================================================================
       DOCUMENT STYLES — a %%doc:key=val;…%% meta line (hidden, round-trips in
       the file, so a doc keeps its look wherever it's opened). Every value is
       whitelisted before it reaches the DOM. Keys:
         font/sz/c        body font (FONT_STACKS key) / base size px / text color
         hfont            heading font
         h1c..h3c         heading colors      h1sz..h3sz  heading sizes (px)
         thbg/thc         table header fill / header text color
         tband            table banding color ("none" turns banding off)
         linkc            link color
         lh               line spacing (unitless multiplier, 1.0–3.0; default 1.7)
         ind              paragraph first-line indent (em, 0–6; default 0 = none)
       ====================================================================== */
    // DOC_LINE_RE / IND_LINE_RE moved up next to hiddenSourceLines() (2026-07-16) so
    // construction-time code can never hit their const TDZ; the %%ind:N%% semantics comment
    // lives there too. indLevelOf stays here with the doc-styles machinery that uses it.
    function indLevelOf(ln) { return paraFmtOf(ln).f; }
    const DOC_VARS = ["--mde-doc-font", "--mde-doc-size", "--mde-doc-ink", "--mde-doc-hfont",
      "--mde-doc-h1c", "--mde-doc-h2c", "--mde-doc-h3c", "--mde-doc-h1sz", "--mde-doc-h2sz", "--mde-doc-h3sz",
      "--mde-doc-thbg", "--mde-doc-thc", "--mde-doc-tband", "--mde-doc-linkc", "--mde-doc-lh", "--mde-doc-indent",
      "--mde-doc-pg", "--mde-doc-cbg", "--mde-doc-cc", "--mde-doc-cfont", "--mde-doc-cborder",
      // heading hooks written INLINE by the reader's Appearance (and a doc's hfont), cleared each
      // pass like the rest. Hosts set these on an ancestor, never inline on the surface, so
      // removing the inline copy only ever hands control back to the host skin.
      "--mde-hfont", "--mde-h-weight", "--mde-h-color"];
    let docSpec = {};
    function applyDocVars(lines) {
      let raw = null;
      for (let k = 0; k < lines.length; k++) { const m = DOC_LINE_RE.exec(lines[k]); if (m) { raw = m[1]; break; } }
      docSpec = parseStyleSpec(raw || "");
      for (const v of DOC_VARS) surface.style.removeProperty(v);
      const set = (v, val) => surface.style.setProperty(v, val);
      let c;
      if (docSpec.font && (c = safeFamily(docSpec.font))) set("--mde-doc-font", c);
      const bpx = safeNum(docSpec.sz, 10, 32);
      if (bpx != null) set("--mde-doc-size", bpx + "px");
      if (docSpec.c && (c = safeColor(docSpec.c))) set("--mde-doc-ink", c);
      // a document that brings its own ink decides for itself whether it is a light page or a dark one (highlights, 2.0.3)
      const dink = rgbaOf(docSpec.c && safeColor(docSpec.c)), dpg = rgbaOf(docSpec.pg && safeColor(docSpec.pg)); if (dink) surface.dataset.mdeDocink = lumOf(dink) > (dpg ? lumOf(dpg) : .3) ? "light" : "dark"; else delete surface.dataset.mdeDocink;
      if (dink && dpg) surface.dataset.mdeDocpage = "1"; else delete surface.dataset.mdeDocpage;   // …and with its own page too, everything on it is the document's
      // serif fallback: .ln.h resolves var(--mde-doc-hfont, var(--mde-serif)), so an uninstalled
      // heading family must degrade to serif, not to safeFamily's sans default.
      if (docSpec.hfont && (c = safeFamily(docSpec.hfont, FAMILY_FB_SERIF))) set("--mde-doc-hfont", c);
      for (let l = 1; l <= 3; l++) {
        if (docSpec["h" + l + "c"] && (c = safeColor(docSpec["h" + l + "c"]))) set("--mde-doc-h" + l + "c", c);
        const px = safeNum(docSpec["h" + l + "sz"], 10, 72);
        if (px != null) set("--mde-doc-h" + l + "sz", (Math.round(px / (bpx || 16.5) * 1000) / 1000) + "em");
      }
      let thbgSet = false, thcSet = false;
      if (docSpec.thbg && (c = safeColor(docSpec.thbg))) { set("--mde-doc-thbg", c); thbgSet = true; }
      if (docSpec.thc && (c = safeColor(docSpec.thc))) { set("--mde-doc-thc", c); thcSet = true; }
      // 1.23.3: a doc that styled only one half of the header pair was styled against the engine's
      // own other half (green fill / paper text). Pin that half, so a host's --mde-tbl-head-* look
      // (light gray, dark text) never meets it: white text on a light gray header, dark text on blue.
      if (thbgSet && !thcSet) set("--mde-doc-thc", "var(--mde-paper)");
      if (thcSet && !thbgSet) set("--mde-doc-thbg", "var(--mde-green)");
      if (docSpec.tband === "none") set("--mde-doc-tband", "transparent");
      else if (docSpec.tband && (c = safeColor(docSpec.tband))) set("--mde-doc-tband", c);
      if (docSpec.linkc && (c = safeColor(docSpec.linkc))) set("--mde-doc-linkc", c);
      const lh = safeNum(docSpec.lh, 1, 3);
      if (lh != null) set("--mde-doc-lh", lh);
      const ind = safeNum(docSpec.ind, 0, 6);
      if (ind != null) set("--mde-doc-indent", ind + "em");
      // page + code surfaces (themes). Both default to "absent" so an untouched document keeps
      // exactly the host's look — the same property that made the box keys safe to ship.
      if (docSpec.pg && (c = safeColor(docSpec.pg))) set("--mde-doc-pg", c);
      if (docSpec.cbg && (c = safeColor(docSpec.cbg))) { set("--mde-doc-cbg", c); set("--mde-doc-cborder", "color-mix(in srgb, " + c + " 78%, var(--mde-ink))"); }
      if (docSpec.cc && (c = safeColor(docSpec.cc))) set("--mde-doc-cc", c);
      if (docSpec.cfont && (c = safeFamily(docSpec.cfont, FAMILY_FB_MONO))) set("--mde-doc-cfont", c);
      // A document that chose its heading face gets a real heading weight: the default heading
      // is now a light sans (300), and Georgia/Helvetica at 300 read as body text, not headings.
      if (docSpec.hfont) set("--mde-h-weight", "600");
      applyUserTypography(set, bpx, lh);
      applyDocBox(false);
    }
    /* The reader's Appearance, written UNDER the document: each value lands only where the
       document's own %%doc: key is absent (see the precedence note at UPREF_KEY). It reuses the
       same --mde-doc-* inline vars, which is what puts it above the host skin — a host sets its
       look on an ancestor, and an inline value on the surface outranks anything inherited. */
    function applyUserTypography(set, docSize, docLh) {
      const up = getUserPrefs(); let c;
      if (!docSpec.font && up.font && (c = safeFamily(up.font))) set("--mde-doc-font", c);
      if (docSize == null && up.size) set("--mde-doc-size", up.size + "px");
      if (docLh == null && up.lh) set("--mde-doc-lh", up.lh);
      if (!docSpec.hfont && up.hstyle) {
        const hs = {

          light: ['var(--font-poppins, "Poppins"), ui-sans-serif, system-ui, -apple-system, sans-serif', "300", "var(--mde-ink-soft)"],
          serif: ["var(--mde-serif)", "600", "var(--mde-green-deep)"],
          bold:  ['ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", sans-serif', "700", "var(--mde-ink)"],
          body:  ["var(--mde-doc-font, var(--mde-sans))", "600", "var(--mde-ink)"],
        }[up.hstyle];
        if (hs) { set("--mde-hfont", hs[0]); set("--mde-h-weight", hs[1]); set("--mde-h-color", hs[2]); }
      }
    }

    const MIN_COL = 200;              // px of text the clamp will not let the margins eat into
    let boxCache = null;              // { key, boxW, padL, padR } — see applyDocBox's remeasure note
    // The reader's Appearance width stands in when the document names none (docW below).
    function docW() { if (docSpec.w != null && docSpec.w !== "") return docSpec.w; const w = getUserPrefs().width; return w == null ? "" : String(w); }
    function docBoxKey() { return [docW(), docSpec.ml || "", docSpec.mr || ""].join("|"); }
    // Resolve and write the box. `remeasure` is a real perf switch, not a hint: measuring forces
    // layout, and applyDocVars runs on every render() — i.e. every keystroke. So geometry is
    // measured only when the SPEC changed or the stage resized (ResizeObserver below), and a
    // plain re-render just re-writes the cached px.
    const BOX_PROPS = ["max-width", "margin-left", "margin-right", "padding-left", "padding-right"];
    function applyDocBox(remeasure) {
      const key = docBoxKey();
      // leaving zoom: the zoomed path wrote host-derived values the 100% path must not read back
      if (zoom === 1 && boxCache && boxCache.z != null) { for (const p of BOX_PROPS) surface.style.removeProperty(p); boxCache = null; }
      if (!key && zoom === 1) {                          // no box keys and no zoom: leave the host alone
        if (boxCache || surface.style.maxWidth || surface.style.paddingLeft || surface.style.paddingRight) {
          for (const p of BOX_PROPS) surface.style.removeProperty(p);
          delete surface.dataset.mdeDocMargins;
        }
        boxCache = null;
        return;
      }
      const wRaw = String(docW()).trim().toLowerCase();
      const wPx = wRaw === "fit" ? "fit" : safeNum(wRaw, 320, 2400);
      const mlPct = safeNum(docSpec.ml, 0, 35), mrPct = safeNum(docSpec.mr, 0, 35);
      if (zoom !== 1) {
        const ck = key + "|" + zoom;
        if (remeasure || !boxCache || boxCache.key !== ck) {
          // 1.27.1: measuring clears the inline box and reads the host's values at --mde-zoom 1. A
          // layout forced in that state can be SHORTER than the real page (measured at 175% and at
          // 50%); the scroller clamps to it and the clamp STAYS when the zoomed layout comes back,
          // so the view jumped thousands of px up. Put the place back once the box is written.
          const sc = mdeScroller(surface), y = sc.scrollTop;
          boxCache = measureZoomedBox(ck, wPx, mlPct, mrPct);
          writeZoomedBox(boxCache);
          if (sc.scrollTop !== y) mdeSetScroll(sc, y);
          return;
        }
        writeZoomedBox(boxCache);
        return;
      }

      if (wPx === "fit") { surface.style.maxWidth = "none"; surface.style.marginLeft = "auto"; surface.style.marginRight = "auto"; }
      else if (wPx != null) { surface.style.maxWidth = wPx + "px"; surface.style.marginLeft = "auto"; surface.style.marginRight = "auto"; }
      else { for (const p of ["max-width", "margin-left", "margin-right"]) surface.style.removeProperty(p); }

      if (mlPct == null && mrPct == null) {
        surface.style.removeProperty("padding-left"); surface.style.removeProperty("padding-right");
        delete surface.dataset.mdeDocMargins;
        boxCache = { key, boxW: 0, padL: null, padR: null };
        return;
      }
      if (remeasure || !boxCache || boxCache.key !== key || !boxCache.boxW) {

        const cs = getComputedStyle(surface);
        const hostL = parseFloat(cs.paddingLeft) || 0, hostR = parseFloat(cs.paddingRight) || 0;
        // measure the box with OUR padding temporarily cleared, so a previous run's value can't
        // feed back into the new one (the seeded-value feedback loop: 10% → 16.3% → 26.6% → …)
        const prevL = surface.style.paddingLeft, prevR = surface.style.paddingRight;
        if (mlPct != null) surface.style.paddingLeft = "0px";
        if (mrPct != null) surface.style.paddingRight = "0px";
        let boxW = surface.getBoundingClientRect().width || 0;
        surface.style.paddingLeft = prevL; surface.style.paddingRight = prevR;
        let padL = mlPct != null ? Math.round(boxW * mlPct / 100) : null;
        let padR = mrPct != null ? Math.round(boxW * mrPct / 100) : null;
        // the clamp is on RESOLVED PX against the real box, which is the only place it can be a
        // guarantee. Scale down proportionally, and only the sides we own.
        const fixed = (padL == null ? hostL : 0) + (padR == null ? hostR : 0);
        const ours = (padL || 0) + (padR || 0);
        const room = Math.max(0, boxW - fixed - MIN_COL);
        if (ours > room) {
          const k = ours ? room / ours : 0;
          if (padL != null) padL = Math.floor(padL * k);
          if (padR != null) padR = Math.floor(padR * k);
        }
        boxCache = { key, boxW, padL, padR };
      }
      if (boxCache.padL != null) surface.style.paddingLeft = boxCache.padL + "px"; else surface.style.removeProperty("padding-left");
      if (boxCache.padR != null) surface.style.paddingRight = boxCache.padR + "px"; else surface.style.removeProperty("padding-right");
      surface.dataset.mdeDocMargins = "1";
    }

    function measureZoomedBox(ck, wPx, mlPct, mrPct) {
      const st = surface.style;
      for (const p of BOX_PROPS) st.removeProperty(p);
      st.setProperty("--mde-zoom", 1);
      const hcs = getComputedStyle(surface);
      const hostMax = /^[\d.]+px$/.test(hcs.maxWidth) ? parseFloat(hcs.maxWidth) : null;
      const hostL = parseFloat(hcs.paddingLeft) || 0, hostR = parseFloat(hcs.paddingRight) || 0;
      st.setProperty("--mde-zoom", zoom);

      const z = parseFloat(getComputedStyle(surface).getPropertyValue("--mde-zoom")) || 1;
      const base = wPx === "fit" ? null : wPx != null ? wPx : hostMax;
      if (wPx != null) { st.marginLeft = "auto"; st.marginRight = "auto"; }
      if (wPx === "fit") st.maxWidth = "none";
      if (mlPct != null) st.paddingLeft = "0px";     // the same feedback-loop guard as the path above
      if (mrPct != null) st.paddingRight = "0px";
      let boxW, s = 1;
      if (base != null) {
        st.maxWidth = (base * z) + "px";
        boxW = surface.getBoundingClientRect().width || 0;
        // the 100% box: an auto-width block is min(room, max-width), and room ≥ boxW (= boxW when
        // the stage is what stopped it), so zooming IN needs no second layout; zooming out does
        let box1 = Math.min(base, boxW);
        if (z < 1) { st.maxWidth = base + "px"; box1 = surface.getBoundingClientRect().width || 0; }
        if (box1) s = boxW / box1;
      } else boxW = surface.getBoundingClientRect().width || 0;
      let dL = mlPct != null ? Math.round(boxW * mlPct / 100) : null;
      let dR = mrPct != null ? Math.round(boxW * mrPct / 100) : null;
      const hL = mlPct == null ? hostL * s : null, hR = mrPct == null ? hostR * s : null;
      // MIN_COL, as above: only the doc's own sides give way
      const ours = (dL || 0) + (dR || 0), room = Math.max(0, boxW - (hL || 0) - (hR || 0) - MIN_COL);
      if (ours > room) {
        const k = ours ? room / ours : 0;
        if (dL != null) dL = Math.floor(dL * k);
        if (dR != null) dR = Math.floor(dR * k);
      }
      return { key: ck, z, boxW,
        maxW: wPx === "fit" ? "none" : (base != null && (wPx != null || z !== 1)) ? base * z : null,
        center: wPx != null,
        padL: dL != null ? dL : (s !== 1 ? hL : null), padR: dR != null ? dR : (s !== 1 ? hR : null),
        own: mlPct != null || mrPct != null };
    }
    function writeZoomedBox(b) {
      const st = surface.style, z = b.z;
      // written as (100% value × --mde-zoom), so print — which pins --mde-zoom to 1 — gets the
      // unzoomed page back from the stylesheet alone, with no re-measure (a real ⌘P runs none)
      const px = v => z === 1 ? v + "px" : "calc(" + (Math.round(v / z * 1000) / 1000) + "px * var(--mde-zoom, 1))";
      if (b.maxW === "none") st.maxWidth = "none"; else if (b.maxW != null) st.maxWidth = px(b.maxW); else st.removeProperty("max-width");
      if (b.center) { st.marginLeft = "auto"; st.marginRight = "auto"; } else { st.removeProperty("margin-left"); st.removeProperty("margin-right"); }
      if (b.padL != null) st.paddingLeft = px(b.padL); else st.removeProperty("padding-left");
      if (b.padR != null) st.paddingRight = px(b.padR); else st.removeProperty("padding-right");
      if (b.own) surface.dataset.mdeDocMargins = "1"; else delete surface.dataset.mdeDocMargins;
    }

    if (typeof ResizeObserver === "function") {

      const boxROW = new Map();
      const boxRO = new ResizeObserver(es => {
        let wCh = false;
        for (const en of (es || [])) { const w = Math.round(en.contentRect.width); if (boxROW.get(en.target) !== w) { boxROW.set(en.target, w); wCh = true; } }
        if (zoom !== 1 ? wCh : docBoxKey()) applyDocBox(true); if (rulerOn) syncRuler(); applyTableBleed(); if (remoteCarets.length) positionRemoteCarets(); });
      try { boxRO.observe(stage); } catch (_) {}
      if (stage !== surface.parentElement && surface.parentElement) { try { boxRO.observe(surface.parentElement); } catch (_) {} }
      // the surface too: a doc width (%%doc:w) or the comments rail's stage padding moves the
      // column without resizing the stage, and the bleed is the room BETWEEN them
      try { boxRO.observe(surface); } catch (_) {}
    } else { requestAnimationFrame(applyTableBleed); }

    const TBL_MAX = 1440, TBL_GUTTER = 32, TBL_GUTTER_NARROW = 16;
    function applyTableBleed() {
      if (!stage || stage === surface || !surface.isConnected) return;
      const sr = surface.getBoundingClientRect(); if (!sr.width) return;
      const scs = getComputedStyle(surface);
      const colL = sr.left + (parseFloat(scs.borderLeftWidth) || 0) + (parseFloat(scs.paddingLeft) || 0);
      const colR = sr.right - (parseFloat(scs.borderRightWidth) || 0) - (parseFloat(scs.paddingRight) || 0);
      const ar = stage.getBoundingClientRect(), acs = getComputedStyle(stage);
      const aL = ar.left + stage.clientLeft + (parseFloat(acs.paddingLeft) || 0);
      const aR = ar.left + stage.clientLeft + stage.clientWidth - (parseFloat(acs.paddingRight) || 0);
      const gutter = (aR - aL) < 600 ? TBL_GUTTER_NARROW : TBL_GUTTER;
      let bleed = Math.min(colL - aL, aR - colR) - gutter;
      bleed = Math.min(bleed, (TBL_MAX - (colR - colL)) / 2);
      bleed = Math.max(0, Math.floor(bleed));
      const v = bleed + "px";
      if (surface.style.getPropertyValue("--mde-tbl-bleed") !== v) surface.style.setProperty("--mde-tbl-bleed", v);
      // the grip layers were fitted to each table's old box; a stale (wider) layer would itself
      // be the page's sideways overflow
      if (!readOnly) surface.querySelectorAll(".mtable-wrap").forEach(w => { if (w.querySelector(".mcol-grips")) repositionGrips(w); });
    }

    let rulerEl = null, rulerRail = null, rulerPage = null, rulerTextZone = null,
        rulerReadout = null, rulerHandles = null, rulerOn = false;
    try { rulerOn = localStorage.getItem("mde-ruler") === "1"; } catch (_) {}
    // Measure everything the ruler draws in ONE read, so a drag never interleaves reads and
    // writes on the same frame. rail = what the stage can give; page = the column's border box;
    // padL/padR = the gutters inside it (doc value when set, the host's computed one otherwise).
    function rulerGeom() {
      const railR = rulerRail ? rulerRail.getBoundingClientRect() : surface.getBoundingClientRect();
      const sr = surface.getBoundingClientRect();
      const cs = getComputedStyle(surface);
      const ml = safeNum(docSpec.ml, 0, 35), mr = safeNum(docSpec.mr, 0, 35);
      const pageW = sr.width || 1;
      return {
        railW: railR.width || pageW, railLeft: railR.left,
        pageW, pageLeft: sr.left - railR.left,
        padL: parseFloat(cs.paddingLeft) || 0, padR: parseFloat(cs.paddingRight) || 0,
        lPct: ml != null ? ml : Math.min(35, Math.round((parseFloat(cs.paddingLeft) || 0) / pageW * 1000) / 10),
        rPct: mr != null ? mr : Math.min(35, Math.round((parseFloat(cs.paddingRight) || 0) / pageW * 1000) / 10),
        lSet: ml != null, rSet: mr != null,
        wSet: docSpec.w != null && docSpec.w !== "",
        fit: String(docSpec.w || "").trim().toLowerCase() === "fit",
        // first-line indent: the existing doc-level `ind` key (em, 0–6 — the same one Document
        // styles' "Paragraph indent" writes). An em is the SURFACE's font-size, which already
        // carries the doc size and the zoom, so the dot sits exactly where line one starts.
        indEm: safeNum(docSpec.ind, 0, 6) || 0,
        emPx: parseFloat(cs.fontSize) || 16,
        // the page on screen is z × the stored width (applyDocBox's zoomed path); a width the
        // ruler shows or commits is divided back out, so the document never stores a zoomed px
        z: zoom || 1,
      };
    }
    /* The sticky offset, and why it is not simply barEl.height.
       (a) The toolbar only pushes the ruler down when it is INSIDE the ruler's scrollport. In
           makeTabs' topbar mode it is hoisted out of the stage, and the old unconditional
           `top: <barH>px` is what parked the bar mid-document (see the note above).
       (b) Chrome pins a sticky child at the scroll container's PADDING-TOP, not at its scrollport
           edge, so a stage with `padding: 12px …` leaves a 12px slot of live document visible
           above the pinned ruler. Measured, not assumed. The offset absorbs that padding and
           `--mde-ruler-lift` paints the reclaimed strip in the bar's own ground — the same solid
           box-shadow trick .mde-toolbar already uses for --mde-sb-pad, so it costs no layout. */
    function rulerStickyPad() {
      const sp = surface.parentElement;
      let pad = 0;
      try { if (stage) pad = parseFloat(getComputedStyle(stage).paddingTop) || 0; } catch (_) {}
      const bar = (barEl && sp && sp.contains(barEl)) ? Math.round(barEl.getBoundingClientRect().height) : 0;
      return { top: bar - pad, lift: pad };
    }
    function rulerStickyTop() { return rulerStickyPad().top; }
    function syncRuler() {
      if (!rulerEl || !rulerRail || !rulerPage) return;
      const sp = rulerStickyPad();
      rulerEl.style.top = sp.top + "px";
      rulerEl.style.setProperty("--mde-ruler-lift", sp.lift + "px");
      const g = rulerGeom();
      rulerPage.style.width = Math.round(g.pageW) + "px";
      rulerPage.style.marginLeft = Math.round(g.pageLeft) + "px";
      const padL = Math.round(g.pageW * g.lPct / 100), padR = Math.round(g.pageW * g.rPct / 100);
      rulerPage.style.setProperty("--r-l", padL + "px");
      rulerPage.style.setProperty("--r-r", padR + "px");
      rulerPage.style.setProperty("--r-i", Math.round(g.indEm * g.emPx) + "px");
      rulerPage.classList.toggle("fit", !!g.fit);
      if (rulerHandles) {
        const set = (k, now, min, max, txt) => {
          const h = rulerHandles[k]; if (!h) return;
          h.setAttribute("aria-valuenow", String(now));
          h.setAttribute("aria-valuemin", String(min)); h.setAttribute("aria-valuemax", String(max));
          h.setAttribute("aria-valuetext", txt);
        };
        set("tl", g.lPct, 0, 35, g.lPct + "%"); set("tr", g.rPct, 0, 35, g.rPct + "%");
        const wTxt = g.fit ? "Fit window" : Math.round(g.pageW / g.z) + " pixels";
        set("gl", Math.round(g.pageW / g.z), 320, 2400, wTxt); set("gr", Math.round(g.pageW / g.z), 320, 2400, wTxt);
        set("ti", g.indEm, 0, rulerIndCap(g), g.indEm ? fmtIndent(g.indEm) : "None");
      }
      // keep the floating TOC / tab-reveal buttons below the bar AND the ruler
      const barH = Math.max(0, sp.top) + sp.lift;
      const rulH = Math.round(rulerEl.getBoundingClientRect().height);
      const host = surface.parentElement || surface;
      host.style.setProperty("--mde-toc-below-top", (barH + rulH + 10) + "px");
      // makeTabs' topbar mode docks the rail-reveal handle at the ROW's top (7px), which is
      // exactly where the ruler sits — the ruler (z 52) painted over it and hid the only way to
      // open the tabs on a phone. The row gets the ruler's height so the handle can clear it.
      const row = surface.closest && surface.closest(".mde-tab-row");
      if (row) row.style.setProperty("--mde-ruler-h", (rulerEl.classList.contains("on") ? rulH : 0) + "px");
    }
    function showRulerReadout(el, label, value) {
      if (!rulerReadout) return;
      rulerReadout.innerHTML = '<span class="mde-ruler-ro-k">' + esc(label) + "</span>" + esc(value);
      rulerReadout.classList.add("on");
      const rr = rulerRail.getBoundingClientRect(), hr = el.getBoundingClientRect();
      rulerReadout.style.left = Math.round(hr.left + hr.width / 2 - rr.left) + "px";
    }
    function hideRulerReadout() { if (rulerReadout) rulerReadout.classList.remove("on"); }
    function mkRulerHandle(cls, side, kind, label) {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls + " " + cls + "-" + side;
      b.setAttribute("role", "slider"); b.setAttribute("aria-label", label);
      b.dataset.side = side; b.dataset.kind = kind;
      b.addEventListener("pointerdown", e => startRulerDrag(e, side, kind, b));
      b.addEventListener("keydown", e => rulerKey(e, side, kind, b));
      b.addEventListener("blur", hideRulerReadout);
      return b;
    }
    function buildRuler() {
      if (rulerEl || readOnly) return;
      const parent = surface.parentElement; if (!parent) return;
      rulerEl = document.createElement("div");
      rulerEl.className = "mde-ruler"; rulerEl.setAttribute("contenteditable", "false");
      rulerEl.setAttribute("aria-label", "Page width and margins");
      rulerRail = document.createElement("div"); rulerRail.className = "mde-ruler-rail";
      rulerPage = document.createElement("div"); rulerPage.className = "mde-ruler-page";
      rulerTextZone = document.createElement("div"); rulerTextZone.className = "mde-ruler-text";
      rulerPage.appendChild(rulerTextZone);
      rulerHandles = {
        gl: mkRulerHandle("mde-ruler-grip", "l", "w", "Page width, left edge"),
        gr: mkRulerHandle("mde-ruler-grip", "r", "w", "Page width, right edge"),
        tl: mkRulerHandle("mde-ruler-tri", "l", "m", "Left margin"),
        tr: mkRulerHandle("mde-ruler-tri", "r", "m", "Right margin"),
        ti: mkRulerHandle("mde-ruler-ind", "l", "i", "First-line indent"),
      };
      for (const k of ["gl", "gr", "tl", "tr", "ti"]) rulerPage.appendChild(rulerHandles[k]);
      rulerRail.appendChild(rulerPage);
      rulerReadout = document.createElement("div"); rulerReadout.className = "mde-ruler-readout";
      rulerRail.appendChild(rulerReadout);
      rulerEl.appendChild(rulerRail);
      // AFTER the toolbar: buildToolbar does parent.insertBefore(bar, surface), so inserting before
      // the surface now lands between the two. Order matters — whichever is inserted last ends up
      // closest to the surface, and a ruler above the bar would be nonsense.
      parent.insertBefore(rulerEl, surface);
      syncRuler();
    }
    // The width the rail can actually offer. clampDocBox's own 2400 ceiling still applies; this
    // is the additional, physical one — a page wider than the stage would just clip.
    function rulerMaxW(g) { return Math.max(320 * g.z, Math.min(2400 * g.z, Math.round(g.railW))); }
    function commitRulerW(px, g) {
      // dragged (or nudged) out to the rail's edge → "fit", which is the honest name for
      // "as wide as this window allows" and survives a resize; a baked 1742 would not.
      if (px >= rulerMaxW(g) - 2) setDocStyle(clampDocBox({ w: "fit" }));
      else setDocStyle(clampDocBox({ w: Math.round(px / g.z) }));
    }
    function rulerKey(e, side, kind, el) {
      if (readOnly) return;
      const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "Home" ? -99 : e.key === "End" ? 99 : 0;
      if (!dir) return;
      e.preventDefault();
      const g = rulerGeom(), sc = stage && stage.scrollTop;
      if (kind === "w") {
        // Each grip moves OUTWARD from the page, and the page is centred, so one handle-step of
        // `step` px changes the width by 2·step. Left arrow widens on the left grip, narrows on
        // the right — the same direction the hand would drag.
        const step = e.shiftKey ? 50 : 10;
        const outward = side === "l" ? -dir : dir;
        const maxW = rulerMaxW(g);
        const w = Math.abs(dir) > 9
          ? (dir < 0 ? 320 * g.z : maxW)
          : Math.max(320 * g.z, Math.min(maxW, g.pageW + outward * step * 2 * g.z));
        commitRulerW(w, g);
        showRulerReadout(el, "Width", w >= maxW - 2 ? "Fit window" : Math.round(w / g.z) + " px");
      } else if (kind === "i") {
        const step = e.shiftKey ? 1.5 : 0.5, cap = rulerIndCap(g);
        const v = Math.abs(dir) > 9 ? (dir < 0 ? 0 : cap) : Math.max(0, Math.min(cap, Math.round((g.indEm + dir * step) * 10) / 10));
        commitRulerInd(v);
        showRulerReadout(el, "Indent", v ? fmtIndent(v) : "None");
      } else {
        const step = e.shiftKey ? 2 : 0.5;
        const cur = side === "l" ? g.lPct : g.rPct;
        const cap = rulerMarginCap(g, side);
        const v = Math.abs(dir) > 9 ? (dir < 0 ? 0 : cap) : Math.max(0, Math.min(cap, Math.round((cur + dir * step) * 10) / 10));
        const props = {}; props[side === "l" ? "ml" : "mr"] = v;
        setDocStyle(clampDocBox(props));
        showRulerReadout(el, side === "l" ? "Left margin" : "Right margin", v + "%");
      }
      if (stage && sc != null) stage.scrollTop = sc;
      syncRuler();
      try { el.focus(); } catch (_) {}
    }
    // mirrors applyDocBox's MIN_COL guarantee, so a drag can't propose a column the commit refuses
    function rulerMarginCap(g, side) {
      const other = side === "l" ? g.rPct : g.lPct;
      return Math.max(0, Math.min(35, (g.pageW - MIN_COL) / g.pageW * 100 - other));
    }
    // Indent cap: the key's own 6em ceiling (safeNum rejects past it), and never past the text
    // column minus MIN_COL/2 — an indent that pushes line one off the measure is not an indent.
    function rulerIndCap(g) {
      const col = g.pageW * (1 - (g.lPct + g.rPct) / 100);
      return Math.max(0, Math.min(6, Math.floor((col - MIN_COL / 2) / g.emPx * 10) / 10));
    }
    // 0 removes the key (absent = the host's own default, which is no indent), anything else is
    // written as em — the unit Document styles already uses, so the two controls agree.
    function commitRulerInd(v) { setDocStyle({ ind: v > 0 ? Math.round(v * 10) / 10 : null }); }
    function fmtIndent(em) { return (Math.round(em * 10) / 10) + " em"; }
    function startRulerDrag(e, side, kind, el) {
      if (readOnly) return;
      e.preventDefault(); e.stopPropagation();
      try { el.focus(); } catch (_) {}
      const g = rulerGeom();
      const startX = e.clientX;
      const startPct = side === "l" ? g.lPct : g.rPct;
      const capPct = rulerMarginCap(g, side);
      const maxW = rulerMaxW(g);
      let pct = startPct, px = g.pageW, ind = g.indEm;
      const indCap = rulerIndCap(g);
      el.classList.add("dragging"); rulerEl.classList.add("dragging");
      let moved = false;

      const move = ev => {
        // outward is positive for both sides, so the two handles mirror rather than fight
        const dx = (ev.clientX - startX) * (side === "l" ? -1 : 1);
        if (Math.abs(ev.clientX - startX) >= 2) moved = true;
        if (kind === "w") {
          // the page is centred (applyDocBox writes margin-inline:auto whenever w is set), so a
          // grip moved by dx changes the width by 2·dx — the other edge moves the same amount.
          px = Math.max(320 * g.z, Math.min(maxW, g.pageW + dx * 2));
          rulerPage.style.width = Math.round(px) + "px";
          rulerPage.style.marginLeft = Math.round(Math.max(0, (g.railW - px) / 2)) + "px";
          showRulerReadout(el, "Width", px >= maxW - 2 ? "Fit window" : Math.round(px / g.z) + " px");
        } else if (kind === "i") {
          // the dot moves with the hand (rightward = deeper); snaps to 0 inside a quarter em so
          // "no indent" is easy to land on. Preview writes the CSS var only: no text mutation.
          let v = g.indEm + (ev.clientX - startX) / g.emPx;
          v = v < 0.25 ? 0 : Math.min(indCap, Math.round(v * 10) / 10);
          ind = v;
          surface.style.setProperty("--mde-doc-indent", v + "em");
          rulerPage.style.setProperty("--r-i", Math.round(v * g.emPx) + "px");
          showRulerReadout(el, "Indent", v ? fmtIndent(v) : "None");
        } else {
          pct = Math.max(0, Math.min(capPct, Math.round((startPct + (-dx) / g.pageW * 100) * 10) / 10));
          // preview writes the inline padding directly: no text mutation, no snapshot, so the whole
          // gesture stays ONE undo step. A re-render mid-drag resets it to the committed value for a
          // frame, then the next pointermove re-writes it.
          surface.style[side === "l" ? "paddingLeft" : "paddingRight"] = Math.round(g.pageW * pct / 100) + "px";
          rulerPage.style.setProperty(side === "l" ? "--r-l" : "--r-r", Math.round(g.pageW * pct / 100) + "px");
          showRulerReadout(el, side === "l" ? "Left margin" : "Right margin", pct + "%");
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        el.classList.remove("dragging"); rulerEl.classList.remove("dragging");
        setTimeout(hideRulerReadout, 700);
        // commit ONLY the key this handle owns (see the seeding note above), and hold the reading
        // position: setDocStyle ends in render() + setCaret(), which rebuilds the surface and
        // scrolls the caret into view — a margin nudge should not jump the page.
        const sc = stage && stage.scrollTop;
        if (!moved) { syncRuler(); return; }
        if (kind === "w") commitRulerW(px, g);
        else if (kind === "i") { if (ind !== g.indEm) commitRulerInd(ind); }
        else { const props = {}; props[side === "l" ? "ml" : "mr"] = pct; setDocStyle(clampDocBox(props)); }
        if (stage && sc != null) stage.scrollTop = sc;
        syncRuler();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    }
    function setRulerVisible(v) {
      if (readOnly) return;
      rulerOn = !!v;
      try { localStorage.setItem("mde-ruler", rulerOn ? "1" : "0"); } catch (_) {}
      if (rulerOn) { buildRuler(); if (rulerEl) rulerEl.classList.add("on"); }
      else if (rulerEl) rulerEl.classList.remove("on");
      if (rulerOn) syncRuler();
      else if (surface.parentElement) surface.parentElement.style.removeProperty("--mde-toc-below-top");
      if (!rulerOn) { const row = surface.closest && surface.closest(".mde-tab-row"); if (row) row.style.removeProperty("--mde-ruler-h"); }
    }
    function isRulerVisible() { return !!rulerOn && !readOnly; }
    // Pre-clamp before writing to %%doc:%%, because safeNum REJECTS an out-of-range value instead
    // of clamping it (:274) — an unclamped 40 would be silently dropped and read back as "no
    // margin", which looks like the control is broken rather than limited.
    function clampDocBox(props) {
      const o = {};
      for (const k in props) {
        let v = props[k];
        if (v == null || v === "") { o[k] = null; continue; }
        if (k === "ml" || k === "mr") v = Math.max(0, Math.min(35, Math.round(parseFloat(v) * 10) / 10));
        else if (k === "w") v = String(v).trim().toLowerCase() === "fit" ? "fit" : Math.max(320, Math.min(2400, Math.round(parseFloat(v))));
        o[k] = v;
      }
      return o;
    }

    const DOC_THEMES = [
      { id: "default", name: "Default", sub: "The host's own look",
        spec: { pg: null, c: null, font: null, hfont: null, sz: null, lh: null, ind: null,
                h1c: null, h2c: null, h3c: null, linkc: null, cbg: null, cc: null, cfont: null,
                thbg: null, thc: null, tband: null } },
      { id: "manuscript", name: "Manuscript", sub: "Serif, cream page, indented paragraphs",
        spec: { pg: "#fbf7ee", c: "#2b2722", font: "Georgia", hfont: "Georgia",
                sz: 17.5, lh: 1.8, ind: 1.4, h1c: "#1d1a16", h2c: "#1d1a16", h3c: "#3a352d",
                linkc: "#7a4a1f", cbg: "#f2ead9", cc: "#4a4034", cfont: "Menlo" } },
      { id: "night", name: "Night", sub: "Dark page, warm ink — travels with the document",
        spec: { pg: "#16171a", c: "#e6e4df", font: null, hfont: null,
                sz: 17, lh: 1.75, ind: null, h1c: "#f3f1ec", h2c: "#f3f1ec", h3c: "#cfccc4",
                linkc: "#e0a071", cbg: "#23252a", cc: "#d9d5cc", cfont: null,
                thbg: "#23252a", thc: "#f3f1ec", tband: "#1c1e22" } },
      { id: "typewriter", name: "Typewriter", sub: "Mono throughout, flat code, no colour",
        spec: { pg: "#ffffff", c: "#1f1f1f", font: "Menlo", hfont: "Menlo",
                sz: 15.5, lh: 1.85, ind: null, h1c: "#000000", h2c: "#000000", h3c: "#000000",
                linkc: "#1f1f1f", cbg: "#f4f4f4", cc: "#1f1f1f", cfont: "Menlo" } },
      { id: "slate", name: "Slate", sub: "Cool sans, tinted code, blue links",
        spec: { pg: "#fdfdfe", c: "#20242b", font: "Helvetica Neue", hfont: "Helvetica Neue",
                sz: 16.5, lh: 1.7, ind: null, h1c: "#11141a", h2c: "#11141a", h3c: "#39404b",
                linkc: "#1f5fd0", cbg: "#eef1f6", cc: "#2c3542", cfont: "Menlo",
                thbg: "#eef1f6", thc: "#11141a", tband: "#f6f8fb" } },
    ];
    function currentDocTheme() { return docSpec.th ? String(docSpec.th) : null; }
    function applyDocTheme(id) {
      const t = DOC_THEMES.find(x => x.id === id); if (!t) return;
      const props = {}; for (const k in t.spec) props[k] = t.spec[k];
      // what an earlier theme had set and this one does not mention goes with it (Night's dark table stayed behind on
      // Typewriter's white page); a value somebody changed by hand since then is theirs and stays (2.0.3)
      for (const was of DOC_THEMES) if (was !== t) for (const k in was.spec) if (!(k in t.spec) && was.spec[k] != null && String(docSpec[k]) === String(was.spec[k])) props[k] = null;
      // "Default" clears the box keys too, so Reset means reset — but it is the only one that
      // touches them: a theme is typography and colour, and silently re-flowing someone's column
      // because they tried a palette would be a different, unasked-for edit.
      if (id === "default") { props.w = null; props.ml = null; props.mr = null; props.th = null; }
      else props.th = id;
      setDocStyle(props, true);
      if (rulerOn) syncRuler();
      toast(id === "default" ? "Document styles reset" : t.name + " theme applied");
    }
    function getDocStyle() { const o = {}; for (const k in docSpec) o[k] = docSpec[k]; return o; }
    /* `keepTheme` is only ever true for applyDocTheme itself. Every other write — a colour from
       the palette, a size from Document styles, a ruler drag — drops the `th` stamp, because a
       hand-tuned document is no longer that theme and a ✓ next to a preset it no longer matches
       is a lie the UI would tell on every open. Losing the stamp costs nothing: the keys the
       theme wrote all stay. */
    function setDocStyle(props, keepTheme) {
      if (readOnly) return;   // it writes into the document
      const cur = {}; for (const k in docSpec) cur[k] = docSpec[k];
      if (!keepTheme && cur.th && !("th" in props)) delete cur.th;
      for (const k in props) { if (props[k] == null || props[k] === "") delete cur[k]; else cur[k] = String(props[k]); }
      const spec = styleSpecToStr(cur);
      const lines = text.split("\n");
      let idx = -1, ls = 0;
      for (let k = 0, o = 0; k < lines.length; o += lines[k].length + 1, k++)
        if (DOC_LINE_RE.test(lines[k])) { idx = k; ls = o; break; }
      snapshot("doc");
      let delta = 0, at = 0;
      if (idx >= 0) {
        const le = ls + lines[idx].length;
        if (spec) { const nl = "%%doc:" + spec + "%%"; text = text.slice(0, ls) + nl + text.slice(le); delta = nl.length - (le - ls); at = ls; }
        else { const e2 = le < text.length ? le + 1 : le; text = text.slice(0, ls) + text.slice(e2); delta = -(e2 - ls); at = ls; }
      } else if (spec) {
        const ins = "%%doc:" + spec + "%%\n";
        text = ins + text; delta = ins.length; at = 0;
      }
      const nA = selA >= at ? Math.max(at, selA + delta) : selA, nB = selB >= at ? Math.max(at, selB + delta) : selB;
      render(); setCaret(nA, nB); onInput();
    }

    function cpClamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
    function cpHexToRgb(hex) {
      let h = (hex || "").replace("#", "").trim();
      if (h.length === 3) h = h.split("").map(c => c + c).join("");
      if (!/^[0-9a-f]{6}$/i.test(h)) return null;
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
    }
    function cpRgbToHex(r, g, b) { return "#" + [r, g, b].map(n => cpClamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")).join(""); }
    function cpRgbToHsv(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      let h = 0;
      if (d) {
        if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
        h *= 60; if (h < 0) h += 360;
      }
      return { h, s: mx ? d / mx : 0, v: mx };
    }
    function cpHsvToRgb(h, s, v) {
      const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
      let r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
      else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
      else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
      return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
    }
    function cpRgbToHsl(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
      let h = 0, s = 0;
      if (d) {
        s = d / (1 - Math.abs(2 * l - 1));
        if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
        h *= 60; if (h < 0) h += 360;
      }
      return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
    }
    function cpHslToRgb(h, s, l) {
      s /= 100; l /= 100;
      const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
      let r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
      else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
      else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
      return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
    }
    function buildColorPicker(value, onChange) {
      const root = document.createElement("div"); root.className = "mde-cp";
      const seedRgb = cpHexToRgb(value) || { r: 136, g: 136, b: 136 };
      let hsv = cpRgbToHsv(seedRgb.r, seedRgb.g, seedRgb.b);
      root.innerHTML =
        '<div class="mde-cp-sv"><span class="mde-cp-sv-dot"></span></div>' +
        '<div class="mde-cp-hue"><span class="mde-cp-hue-thumb"></span></div>' +
        '<div class="mde-cp-fields">' +
          '<label class="mde-cp-row"><span>HEX</span><input class="mde-cp-tx" data-cp="hex" spellcheck="false"></label>' +
          '<label class="mde-cp-row"><span>RGB</span><div class="mde-cp-triple">' +
            '<input class="mde-cp-num" type="number" data-cp="r"><input class="mde-cp-num" type="number" data-cp="g"><input class="mde-cp-num" type="number" data-cp="b"></div></label>' +
          '<label class="mde-cp-row"><span>HSL</span><div class="mde-cp-triple">' +
            '<input class="mde-cp-num" type="number" data-cp="hh"><input class="mde-cp-num" type="number" data-cp="hs"><input class="mde-cp-num" type="number" data-cp="hl"></div></label>' +
        "</div>";
      const sv = root.querySelector(".mde-cp-sv"), dot = root.querySelector(".mde-cp-sv-dot");
      const hue = root.querySelector(".mde-cp-hue"), thumb = root.querySelector(".mde-cp-hue-thumb");
      const F = {}; root.querySelectorAll("[data-cp]").forEach(el => { F[el.dataset.cp] = el; });
      const hex = () => { const c = cpHsvToRgb(hsv.h, hsv.s, hsv.v); return cpRgbToHex(c.r, c.g, c.b); };
      function paint() {
        sv.style.background = "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(" + hsv.h + " 100% 50%)";
        dot.style.left = hsv.s * 100 + "%"; dot.style.top = (1 - hsv.v) * 100 + "%"; dot.style.background = hex();
        thumb.style.left = hsv.h / 360 * 100 + "%";
        const c = cpHsvToRgb(hsv.h, hsv.s, hsv.v), hsl = cpRgbToHsl(c.r, c.g, c.b);
        const vals = { hex: hex().toUpperCase(), r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), hh: hsl.h, hs: hsl.s, hl: hsl.l };
        for (const k in vals) if (document.activeElement !== F[k]) F[k].value = vals[k];
      }
      function push() { paint(); onChange(hex()); }
      function dragTrack(el, move) {
        el.addEventListener("pointerdown", e => {
          e.preventDefault();
          const rect = el.getBoundingClientRect();
          const mv = ev => { move(ev, rect); push(); };
          mv(e);
          const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
          window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
        });
      }
      dragTrack(sv, (ev, rect) => {
        hsv = { h: hsv.h, s: cpClamp((ev.clientX - rect.left) / rect.width, 0, 1), v: cpClamp(1 - (ev.clientY - rect.top) / rect.height, 0, 1) };
      });
      dragTrack(hue, (ev, rect) => { hsv = { h: cpClamp((ev.clientX - rect.left) / rect.width, 0, 1) * 360, s: hsv.s, v: hsv.v }; });
      F.hex.addEventListener("input", () => { const c = cpHexToRgb(F.hex.value); if (c) { hsv = cpRgbToHsv(c.r, c.g, c.b); push(); } });
      const num = (el, fn) => el.addEventListener("input", fn);
      const rgbIn = () => { hsv = cpRgbToHsv(cpClamp(+F.r.value || 0, 0, 255), cpClamp(+F.g.value || 0, 0, 255), cpClamp(+F.b.value || 0, 0, 255)); push(); };
      num(F.r, rgbIn); num(F.g, rgbIn); num(F.b, rgbIn);
      const hslIn = () => { const c = cpHslToRgb(cpClamp(+F.hh.value || 0, 0, 360), cpClamp(+F.hs.value || 0, 0, 100), cpClamp(+F.hl.value || 0, 0, 100)); hsv = cpRgbToHsv(c.r, c.g, c.b); push(); };
      num(F.hh, hslIn); num(F.hs, hslIn); num(F.hl, hslIn);
      root.setHex = h => { const c = cpHexToRgb(h); if (c) { hsv = cpRgbToHsv(c.r, c.g, c.b); paint(); } };
      root.getHex = hex;
      paint();
      return root;
    }

    /* ---- color popover: quick swatches + the custom picker + default/OK ---- */
    const colorPop = document.createElement("div"); colorPop.className = "mde-colorpop"; document.body.appendChild(colorPop);
    let colorPopOpen = false;
    function placePop(el, anchor) {
      el.style.visibility = "hidden"; el.style.left = "0"; el.style.top = "0";
      const r = anchor.getBoundingClientRect(), pr = el.getBoundingClientRect(), M = 10;
      let left = r.left, top = r.bottom + 6;
      if (left + pr.width > window.innerWidth - M) left = window.innerWidth - M - pr.width;
      if (left < M) left = M;
      if (top + pr.height > window.innerHeight - M) top = Math.max(M, r.top - pr.height - 6);
      el.style.left = left + "px"; el.style.top = top + "px"; el.style.visibility = "";
    }
    function closeColorPop() { if (colorPopOpen) { colorPopOpen = false; colorPop.classList.remove("open"); } }
    // o: { value, swatches:[[name,hex]], defaultLabel, extra:[[label,value]], onPick(v|null) }
    function openColorPop(anchor, o) {
      closeColorPop();
      colorPop.innerHTML = ""; colorPop.classList.remove("mde-parapop");
      const grid = document.createElement("div"); grid.className = "mde-colorpop-grid";
      (o.swatches || []).forEach(sw => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mde-colorpop-sw"; b.title = sw[0]; b.style.background = TC_VARS[sw[1].toLowerCase()] ? tcPaint(sw[1]) : hlPaint(sw[1]);
        if (o.value && o.value.toLowerCase() === sw[1].toLowerCase()) b.classList.add("on");
        b.addEventListener("mousedown", e => { e.preventDefault(); closeColorPop(); o.onPick(sw[1]); });
        grid.appendChild(b);
      });
      colorPop.appendChild(grid);
      let pending = o.value || "#c0392b";
      const picker = buildColorPicker(pending, h => { pending = h; });
      colorPop.appendChild(picker);
      const foot = document.createElement("div"); foot.className = "mde-colorpop-foot";
      const mkBtn = (label, cls, fn) => {
        const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label;
        b.addEventListener("mousedown", e => { e.preventDefault(); fn(); });
        foot.appendChild(b);
      };
      mkBtn(o.defaultLabel || "Default", "mde-colorpop-none", () => { closeColorPop(); o.onPick(null); });
      (o.extra || []).forEach(ex => mkBtn(ex[0], "mde-colorpop-none", () => { closeColorPop(); o.onPick(ex[1]); }));
      const sp = document.createElement("span"); sp.className = "mde-colorpop-spring"; foot.appendChild(sp);
      mkBtn("Apply", "mde-colorpop-ok", () => { closeColorPop(); o.onPick(pending); });
      colorPop.appendChild(foot);
      colorPopOpen = true; colorPop.classList.add("open");
      placePop(colorPop, anchor);
    }
    // Alignment & indent popover (1.17.0) — the toolbar's one paragraph-format button. Reuses the
    // colour popover's element and dismissal (one floating pop at a time), restyled by
    // .mde-parapop. Rows: alignment, then the Word/Docs "special" indent and its amount.
    function openParaPop(anchor) {
      closeColorPop();
      colorPop.innerHTML = ""; colorPop.classList.add("mde-parapop");
      const fm = curParaFmt(), amt = fm.h || fm.f || 1;
      const row = (label, items) => {
        const r = document.createElement("div"); r.className = "mde-parapop-row";
        const l = document.createElement("div"); l.className = "mde-parapop-lbl"; l.textContent = label; r.appendChild(l);
        const seg = document.createElement("div"); seg.className = "mde-parapop-seg";
        items.forEach(([ico, title, on, run, txt]) => {
          const b = document.createElement("button");
          b.type = "button"; b.className = "mde-parapop-btn" + (on ? " on" : "") + (txt ? " txt" : "");
          b.title = title; b.setAttribute("aria-label", title); b.setAttribute("aria-pressed", on ? "true" : "false");
          b.innerHTML = ico + (txt ? "<span>" + txt + "</span>" : "");
          b.addEventListener("mousedown", e => { e.preventDefault(); run(); if (barRefresh) barRefresh(); openParaPop(anchor); });
          seg.appendChild(b);
        });
        r.appendChild(seg); colorPop.appendChild(r);
        return seg;
      };
      row("Align", [
        [TB_ICONS.alignl, "Left (⇧⌘L)", !fm.a, () => setParaFmt({ a: "" })],
        [TB_ICONS.alignc, "Center (⇧⌘E)", fm.a === "c", () => setParaFmt({ a: "c" })],
        [TB_ICONS.alignr, "Right (⇧⌘R)", fm.a === "r", () => setParaFmt({ a: "r" })],
        [TB_ICONS.alignj, "Justify (⇧⌘J)", fm.a === "j", () => setParaFmt({ a: "j" })],
      ]);
      row("Indent", [
        [TB_ICONS.indnone, "No special indent", !fm.f && !fm.h, () => setParaFmt({ f: 0, h: 0 }), "None"],
        [TB_ICONS.indfirst, "First line", !!fm.f, () => setParaFmt({ f: amt, h: 0 }), "First line"],
        [TB_ICONS.indhang, "Hanging", !!fm.h, () => setParaFmt({ h: amt, f: 0 }), "Hanging"],
      ]);
      if (fm.f || fm.h) {
        const key = fm.h ? "h" : "f", step = d => { const v = Math.max(1, Math.min(6, amt + d)); const p = {}; p[key] = v; setParaFmt(p); };
        const r = document.createElement("div"); r.className = "mde-parapop-row";
        const l = document.createElement("div"); l.className = "mde-parapop-lbl"; l.textContent = "By"; r.appendChild(l);
        const st = document.createElement("div"); st.className = "mde-parapop-step";
        const mk = (txt, title, d, dis) => {
          const b = document.createElement("button"); b.type = "button"; b.className = "mde-parapop-btn"; b.textContent = txt;
          b.title = title; b.setAttribute("aria-label", title); b.disabled = dis;
          b.addEventListener("mousedown", e => { e.preventDefault(); if (b.disabled) return; step(d); openParaPop(anchor); });
          return b;
        };
        st.appendChild(mk("−", "Less", -1, amt <= 1));
        const v = document.createElement("span"); v.className = "mde-parapop-val"; v.textContent = (amt / 2) + " in"; st.appendChild(v);
        st.appendChild(mk("+", "More", 1, amt >= 6));
        r.appendChild(st); colorPop.appendChild(r);
      }
      colorPopOpen = true; colorPop.classList.add("open");
      placePop(colorPop, anchor);
    }
    document.addEventListener("mousedown", e => { if (colorPopOpen && !colorPop.contains(e.target)) closeColorPop(); }, true);

    /* ---- Document-styles dialog (fonts, colors, heading + table looks) ---- */
    let dsScrim = null, dsModal = null;
    const DS_FONTS = [["Default", ""], ["Sans", "sans"], ["Serif", "serif"], ["Poppins", "poppins"], ["Georgia", "georgia"], ["Times", "times"], ["Arial", "arial"], ["Courier", "courier"], ["Mono", "mono"]];
    function dsWell(key, title, swatches, defColorCss, extra) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "mde-ds-well"; b.title = title; b.dataset.dskey = key;
      const paint = () => {
        const v = docSpec[key];
        b.classList.toggle("auto", !v);
        b.style.background = v && v !== "none" ? v : (defColorCss || "transparent");
        b.classList.toggle("none", v === "none");
      };
      paint(); b._paint = paint;
      b.addEventListener("mousedown", e => {
        e.preventDefault();
        openColorPop(b, {
          value: (docSpec[key] && docSpec[key] !== "none") ? docSpec[key] : null,
          swatches, extra,
          onPick: v => { const p = {}; p[key] = v; setDocStyle(p); refreshDs(); },
        });
      });
      return b;
    }
    function dsSelect(key, options, fonts) {
      const s = document.createElement("select"); s.className = "mde-ds-select";
      options.forEach(op => { const o = document.createElement("option"); o.value = op[1]; o.textContent = op[0]; s.appendChild(o); });
      if (fonts) {
        if (installedFams.length) {
          const g = document.createElement("optgroup"); g.label = "Installed";
          installedFams.forEach(f => {
            const o = document.createElement("option"); o.value = f; o.textContent = f;
            o.style.fontFamily = '"' + f + '", ' + FAMILY_FB;
            g.appendChild(o);
          });
          s.appendChild(g);
        }
        const cu = document.createElement("option"); cu.hidden = true; cu.value = FONT_CUSTOM_SENTINEL;
        s.appendChild(cu); s._dsCustom = cu;
      }
      s.addEventListener("change", () => {
        if (s.value === FONT_CUSTOM_SENTINEL) return;
        const p = {}; p[key] = s.value || null; setDocStyle(p); refreshDs();
      });
      dsSyncSelect(s, key);
      return s;
    }
    /* Reflect docSpec[key] back into a select. For the font selects a family this machine
       doesn't list still has to display: without the hidden mirror the select lands on
       selectedIndex -1 and renders BLANK while the document is in fact styled — and an arrow
       key on a -1 select selects the first option and fires change, silently wiping the doc's
       font. */
    function dsSyncSelect(s, key) {
      const v = docSpec[key] || "", cu = s._dsCustom;
      if (cu) {
        const known = !!v && Array.from(s.options).some(o => o !== cu && o.value === v);
        if (v && !known) { cu.value = v; cu.textContent = v; }
        else { cu.value = FONT_CUSTOM_SENTINEL; cu.textContent = ""; }
      }
      s.value = v;
    }
    function dsNum(key, ph, lo, hi) {
      const n = document.createElement("input");
      n.type = "number"; n.className = "mde-ds-num"; n.placeholder = ph; n.min = lo; n.max = hi;
      n.value = docSpec[key] || "";
      n.addEventListener("change", () => {
        const v = safeNum(n.value, lo, hi);
        const p = {}; p[key] = v == null ? null : v; setDocStyle(p); refreshDs();
      });
      return n;
    }
    function dsRow(label, ...ctrls) {
      const row = document.createElement("div"); row.className = "mde-ds-row";
      const l = document.createElement("span"); l.className = "mde-ds-k"; l.textContent = label; row.appendChild(l);
      const wrap = document.createElement("span"); wrap.className = "mde-ds-v";
      ctrls.forEach(c => wrap.appendChild(c)); row.appendChild(wrap);
      return row;
    }
    function dsHead(label) { const h = document.createElement("div"); h.className = "mde-ds-h"; h.textContent = label; return h; }
    function refreshDs() {
      if (!dsModal) return;
      dsModal.querySelectorAll(".mde-ds-well").forEach(w => w._paint && w._paint());
      dsModal.querySelectorAll(".mde-ds-select").forEach(s => { if (s.dataset.dskey) dsSyncSelect(s, s.dataset.dskey); });
    }
    function buildDsDom() {
      dsScrim = document.createElement("div"); dsScrim.className = "mde-ds-scrim";
      dsModal = document.createElement("div"); dsModal.className = "mde-ds";
      dsModal.setAttribute("role", "dialog"); dsModal.setAttribute("aria-modal", "true"); dsModal.setAttribute("aria-label", "Document styles");
      dsScrim.appendChild(dsModal);
      document.body.appendChild(dsScrim);
      dsScrim.addEventListener("mousedown", e => { if (e.target === dsScrim) closeDocStyles(); });
      dsScrim.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); closeDocStyles(); } });
    }
    function openDocStyles() {
      if (!dsScrim) buildDsDom();
      dsModal.innerHTML = '<div class="mde-ds-title">Document styles<span class="mde-ds-sub">saved inside this document</span></div>';
      const bodyFont = dsSelect("font", DS_FONTS, true); bodyFont.dataset.dskey = "font";
      const headFont = dsSelect("hfont", DS_FONTS, true); headFont.dataset.dskey = "hfont";
      const lineSpacing = dsSelect("lh", [["Default", ""], ["Single", "1"], ["1.15", "1.15"], ["1.5", "1.5"], ["Double", "2"]]);
      lineSpacing.dataset.dskey = "lh";
      const paraIndent = dsSelect("ind", [["None", ""], ["0.25in", "1.5"], ["0.5in", "3"]]);
      paraIndent.dataset.dskey = "ind";
      // sections scroll in their own body layer so the scrollbar lives inside the
      // card (matching its height) while the title + actions stay put
      const dsBody = document.createElement("div"); dsBody.className = "mde-ds-body";
      dsBody.appendChild(dsHead("Body"));
      dsBody.appendChild(dsRow("Font", bodyFont, dsNum("sz", "16.5", 10, 32)));
      dsBody.appendChild(dsRow("Text color", dsWell("c", "Text color", PAL_COLORS, "var(--mde-ink)")));
      dsBody.appendChild(dsRow("Line spacing", lineSpacing));
      dsBody.appendChild(dsRow("Paragraph indent", paraIndent));
      dsBody.appendChild(dsHead("Headings"));
      dsBody.appendChild(dsRow("Font", headFont));
      dsBody.appendChild(dsRow("H1", dsWell("h1c", "H1 color", PAL_COLORS, "var(--mde-green-deep)"), dsNum("h1sz", "30", 10, 72)));
      dsBody.appendChild(dsRow("H2", dsWell("h2c", "H2 color", PAL_COLORS, "var(--mde-green-deep)"), dsNum("h2sz", "24", 10, 72)));
      dsBody.appendChild(dsRow("H3", dsWell("h3c", "H3 color", PAL_COLORS, "var(--mde-green-deep)"), dsNum("h3sz", "20", 10, 72)));
      dsBody.appendChild(dsHead("Tables"));
      dsBody.appendChild(dsRow("Header fill", dsWell("thbg", "Header row fill", PAL_COLORS, "var(--mde-tbl-head-bg, var(--mde-green))")));
      dsBody.appendChild(dsRow("Header text", dsWell("thc", "Header row text", [["White", "#ffffff"], ["Black", "#111111"]].concat(PAL_COLORS), "var(--mde-tbl-head-fg, #fff)")));
      dsBody.appendChild(dsRow("Row banding", dsWell("tband", "Even-row fill", PAL_HILITES, "var(--mde-tbl-band, var(--mde-leaf))", [["No banding", "none"]])));
      dsBody.appendChild(dsHead("Links"));
      dsBody.appendChild(dsRow("Link color", dsWell("linkc", "Link color", PAL_COLORS, "var(--mde-green)")));
      dsModal.appendChild(dsBody);
      const foot = document.createElement("div"); foot.className = "mde-ds-actions";
      const reset = document.createElement("button"); reset.type = "button"; reset.className = "mde-ds-reset"; reset.textContent = "Reset all";
      reset.addEventListener("click", e => {
        e.preventDefault();
        const p = {}; for (const k in docSpec) p[k] = null;
        setDocStyle(p); openDocStyles();   // rebuild with cleared state
      });
      const done = document.createElement("button"); done.type = "button"; done.className = "mde-ds-ok"; done.textContent = "Done";
      done.addEventListener("click", e => { e.preventDefault(); closeDocStyles(); });
      foot.appendChild(reset); foot.appendChild(done);
      dsModal.appendChild(foot);
      dsScrim.classList.add("open");
      done.focus();
    }
    function closeDocStyles() { if (dsScrim) dsScrim.classList.remove("open"); closeColorPop(); refocus(); }

    let cbBtn = null, cbRun = null, cbHideT = 0;
    function cbRunOf(el) {
      let open = el; while (open && !open.classList.contains("cb-open")) open = open.previousElementSibling;
      if (!open || !open.classList.contains("cb")) return null;
      const body = []; let n = open.nextElementSibling;
      while (n && n.classList.contains("cb") && !n.classList.contains("cb-close")) { body.push(n.textContent); n = n.nextElementSibling; }
      return { open, text: body.join("\n") };
    }
    function cbPlace() {
      if (!cbBtn || !cbRun || !cbRun.open.isConnected) { if (cbBtn) cbBtn.classList.remove("on"); return; }
      const r = cbRun.open.getBoundingClientRect();
      cbBtn.style.left = Math.round(r.right - cbBtn.offsetWidth - 6) + "px"; cbBtn.style.top = Math.round(r.top + 4) + "px";
      cbBtn.classList.add("on");
    }
    surface.addEventListener("mousemove", e => {
      const ln = e.target && e.target.closest && e.target.closest(".ln.cb");
      if (!ln) { if (cbRun) { clearTimeout(cbHideT); cbHideT = setTimeout(() => { cbRun = null; cbPlace(); }, 250); } return; }
      clearTimeout(cbHideT);
      const run = cbRunOf(ln); if (!run) return;
      if (!cbBtn) {
        cbBtn = document.createElement("button"); cbBtn.type = "button"; cbBtn.className = "mde-cb-copy"; cbBtn.textContent = "Copy";
        cbBtn.setAttribute("aria-label", "Copy code block");
        cbBtn.addEventListener("mousedown", ev => ev.preventDefault());
        cbBtn.addEventListener("mouseenter", () => clearTimeout(cbHideT));
        cbBtn.addEventListener("click", () => {
          if (!cbRun) return;
          const done = () => { cbBtn.textContent = "Copied"; setTimeout(() => { if (cbBtn) cbBtn.textContent = "Copy"; }, 1200); };
          try { navigator.clipboard.writeText(cbRun.text).then(done, () => toast("Couldn’t copy")); } catch (_) { toast("Couldn’t copy"); }
        });
        document.body.appendChild(cbBtn);
        apTeardown.push(() => { if (cbBtn) cbBtn.remove(); cbBtn = null; cbRun = null; });
        if (stage) stage.addEventListener("scroll", () => { if (cbRun) cbPlace(); }, { passive: true });
      }
      cbRun = run; cbPlace();
    });
    surface.addEventListener("mouseleave", () => { clearTimeout(cbHideT); cbHideT = setTimeout(() => { cbRun = null; cbPlace(); }, 250); });

    /* ===== Appearance panel (1.13.0) — Apple Books' "Aa" sheet, for the reader's own defaults ====
       Everything applies live, saves on every change (localStorage + the host's hook), and never
       touches the document. See UPREF_KEY for the precedence and storage rules. */
    let apEl = null, apAnchor = null;
    // the page colour lives on the widget root (the tab shell, else the stage), not on <html>,
    // so a host's page around the editor keeps its own colour and two editors cannot fight
    const pageRoot = () => (surface.closest && surface.closest(".mde-tabs")) || surface.parentElement;
    const PAGE_PROPS = ["--mde-paper", "--mde-tb-bg", "--mde-ink", "--mde-tab-bg", "background-color"];
    function applyUserPage() {
      const root = pageRoot(); if (!root) return;
      if (themesOn && surface.isConnected && pageSkin() !== (document.documentElement.dataset.mdeTheme || null)) paintTheme();   // put on the page after another editor had painted it plain
      syncSkin();
      if (root.dataset.mdeTheme) { PAGE_PROPS.forEach(pp => root.style.removeProperty(pp)); delete root.dataset.mdePage; return; }   // a theme brings its own page; the pick waits for Light / Dark
      const up = getUserPrefs(), mode = isDark() ? "dark" : "light";
      const sw = UPREF_PAGES[mode].find(x => x[0] === (mode === "dark" ? up.pageDark : up.pageLight));
      if (!sw || !sw[2]) { PAGE_PROPS.forEach(pp => root.style.removeProperty(pp)); delete root.dataset.mdePage; return; }
      root.style.setProperty("--mde-paper", sw[2]); root.style.setProperty("--mde-tb-bg", sw[2]);
      root.style.setProperty("--mde-tab-bg", sw[2]); root.style.setProperty("--mde-ink", sw[3]);
      root.style.setProperty("background-color", sw[2]);
      root.dataset.mdePage = sw[0];
    }
    function applyUserPrefsNow() { applyDocVars(text.split("\n")); applyDocBox(true); applyUserPage(); applyPro(); if (apEl && apEl.classList.contains("open")) apRefresh(); if (thEl && thEl.classList.contains("open")) paintMotion(); }
    const onPrefs = (p, origin) => {
      applyUserPrefsNow();
      if (origin === "user" && typeof opts.onUserPrefsChange === "function") { try { opts.onUserPrefsChange(p); } catch (_) {} }
    };

    const apTeardown = [];
    apTeardown.push(() => { if (pickClose) pickClose(false); linkPop.remove(); chipHint.remove(); window.removeEventListener("scroll", chipHintScroll, true); });   // the body-mounted link bubble/picker
    apTeardown.push(() => followReading(null));
    apTeardown.push(() => { if (skinEditors.has(surface)) setSkinAttr(surface.closest && surface.closest(".mde-tabs") || surface.parentElement, null); if (skinEditors.delete(surface) && !pageSkin()) for (const el of [document.documentElement, document.body]) setSkinAttr(el, null); });
    apTeardown.push(closeComposer);   // its pending highlight is page-global (1.20.1)
    upStore.subs.add(onPrefs); apTeardown.push(() => upStore.subs.delete(onPrefs));
    if (opts.userPrefs && typeof opts.userPrefs === "object") replaceUserPrefs(opts.userPrefs, "host");
    try { const mo = new MutationObserver(applyUserPage); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-mde-theme"] }); apTeardown.push(() => mo.disconnect()); } catch (_) {}
    try { const mq = window.matchMedia("(prefers-color-scheme: dark)"); mq.addEventListener("change", applyUserPage); apTeardown.push(() => mq.removeEventListener("change", applyUserPage)); } catch (_) {}
    // a tab shell may attach the surface a beat after makeEditor returns, so paint again then
    applyUserPage(); try { requestAnimationFrame(applyUserPage); } catch (_) {}

    const AP_ICON = '<svg viewBox="0 0 24 24"><path d="M2.8 19 8 5.2 13.2 19M4.7 14.2h6.6"/><path d="M14.6 19l3.4-8.6 3.4 8.6M15.7 16.4h4.6"/></svg>';
    function apSeg(items, cur, onPick, cls) {
      const g = document.createElement("div"); g.className = "mde-ap-seg" + (cls ? " " + cls : ""); g.setAttribute("role", "radiogroup");
      items.forEach(it => {
        const b = document.createElement("button"); b.type = "button"; b.className = "mde-ap-opt"; b.setAttribute("role", "radio");
        b.innerHTML = it.html || esc(it.label); if (it.title) b.title = it.title;
        if (it.style) b.setAttribute("style", it.style);
        const on = it.value === cur; b.classList.toggle("on", on); b.setAttribute("aria-checked", on ? "true" : "false");
        b.addEventListener("click", e => { e.preventDefault(); onPick(it.value); });
        g.appendChild(b);
      });
      return g;
    }
    function apRow(label, ctl, note) {
      const r = document.createElement("div"); r.className = "mde-ap-row";
      const l = document.createElement("div"); l.className = "mde-ap-lab"; l.textContent = label;
      if (note) { const n = document.createElement("span"); n.className = "mde-ap-note"; n.textContent = note; l.appendChild(n); }
      r.appendChild(l); r.appendChild(ctl); return r;
    }
    // the size the reader is actually seeing when no size is chosen: the surface's base px / zoom
    function apBaseSize() { const up = getUserPrefs(); if (up.size) return up.size; const fs = parseFloat(getComputedStyle(surface).fontSize) || 16.5; return Math.round(fs / (zoom || 1) * 2) / 2; }
    function apBaseWidth() { const up = getUserPrefs(); if (typeof up.width === "number") return up.width; const w = surface.getBoundingClientRect().width / (zoom || 1); return Math.round(Math.max(UPREF_W[0], Math.min(UPREF_W[1], w || 860)) / 20) * 20; }
    function apRefresh() {
      if (!apEl) return;
      const up = getUserPrefs(), mode = isDark() ? "dark" : "light";
      const body = apEl.querySelector(".mde-ap-body"); body.textContent = "";
      // text size — A / A with the live readout between, like Books
      const sz = document.createElement("div"); sz.className = "mde-ap-size";
      const step = d => { const cur = apBaseSize(); const nx = Math.max(12, Math.min(28, cur + d)); setUserPrefs({ size: nx }); };
      const small = document.createElement("button"); small.type = "button"; small.className = "mde-ap-a mde-ap-a-s"; small.textContent = "A"; small.title = "Smaller text"; small.setAttribute("aria-label", "Smaller text");
      small.addEventListener("click", e => { e.preventDefault(); step(-1); });
      const read = document.createElement("span"); read.className = "mde-ap-szread";
      read.textContent = docSpec.sz ? "this doc sets " + docSpec.sz + " px" : apBaseSize() + " px" + (up.size ? "" : " · default");
      const big = document.createElement("button"); big.type = "button"; big.className = "mde-ap-a mde-ap-a-l"; big.textContent = "A"; big.title = "Larger text"; big.setAttribute("aria-label", "Larger text");
      big.addEventListener("click", e => { e.preventDefault(); step(1); });
      sz.appendChild(small); sz.appendChild(read); sz.appendChild(big);
      body.appendChild(sz);
      // theme (2.0.0): the same cards as the toolbar's picker
      if (themesOn) body.appendChild(apRow("Theme", themeGrid(true)));
      body.appendChild(motionRow());
      // the toolbar: everything, or only the buttons that open something
      if (toolbarEnabled) body.appendChild(apRow("Toolbar", apSeg([{ value: "", label: "Full" }, { value: "pro", label: "Pro" }], up.pro ? "pro" : "", v => setUserPrefs({ pro: v ? true : null })), "pro hides what a shortcut does"));
      // page colour for THIS mode; a theme with a page of its own has nothing to pick here
      const key = mode === "dark" ? "pageDark" : "pageLight";
      const pages = apSeg(UPREF_PAGES[mode].map(x => ({ value: x[0], title: x[1],
        html: '<span class="mde-ap-sw' + (x[2] ? "" : " mde-ap-sw-def") + '" style="' + (x[2] ? "background:" + x[2] + ";color:" + x[3] : "") + '">Aa</span><span class="mde-ap-swl">' + esc(x[1]) + "</span>" })),
        up[key] || "default", v => setUserPrefs({ [key]: v === "default" ? null : v }), "mde-ap-pages");
      if (!isSkin(getTheme()) || !themesOn) body.appendChild(apRow(mode === "dark" ? "Page · dark mode" : "Page · light mode", pages, mode === "dark" ? "light mode keeps its own" : "dark mode keeps its own"));
      // body font — each name previewed in its own face; installed families after the curated set
      const fonts = UPREF_FONTS.slice();
      installedFams.forEach(f => { if (!fonts.some(x => x[1] === f)) fonts.push([f, f]); });
      const list = document.createElement("div"); list.className = "mde-ap-fonts"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Font");
      fonts.forEach(([lab, val]) => {
        const b = document.createElement("button"); b.type = "button"; b.className = "mde-ap-font"; b.setAttribute("role", "option");
        b.textContent = lab; const fam = val && safeFamily(val); if (fam) b.style.fontFamily = fam;
        const on = (up.font || "") === val; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false");
        b.addEventListener("click", e => { e.preventDefault(); setUserPrefs({ font: val || null }); });
        list.appendChild(b);
      });
      body.appendChild(apRow("Font", list));
      requestAnimationFrame(() => { const on = list.querySelector(".on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" }); });
      // headings
      const hPrev = { light: "font-family:var(--font-poppins, 'Poppins'),ui-sans-serif,system-ui,sans-serif;font-weight:300",
                      serif: "font-family:var(--mde-serif);font-weight:600", bold: "font-family:ui-sans-serif,system-ui,sans-serif;font-weight:700",
                      body: "font-family:" + (up.font ? (safeFamily(up.font) || "inherit").replace(/"/g, "'") : "var(--mde-sans)") + ";font-weight:600" };
      body.appendChild(apRow("Headings", apSeg([{ value: "", label: "Default", title: "This app's own heading style" }].concat(UPREF_HSTYLES.map(h => ({ value: h[0], label: h[1], style: hPrev[h[0]] }))),
        up.hstyle || "", v => setUserPrefs({ hstyle: v || null }))));
      // line spacing
      body.appendChild(apRow("Line spacing", apSeg([{ value: "", label: "Default" }].concat(UPREF_LH.map(l => ({ value: String(l[1]), label: l[0] }))),
        up.lh ? String(up.lh) : "", v => setUserPrefs({ lh: v ? parseFloat(v) : null }))));
      // page width — the margins, set as how wide the text column may grow
      const wrap = document.createElement("div"); wrap.className = "mde-ap-width";
      const rng = document.createElement("input"); rng.type = "range"; rng.min = UPREF_W[0]; rng.max = UPREF_W[1]; rng.step = 20;
      rng.value = apBaseWidth(); rng.disabled = up.width === "fit"; rng.setAttribute("aria-label", "Page width");
      const wread = document.createElement("span"); wread.className = "mde-ap-wread";
      wread.textContent = up.width === "fit" ? "Fit window" : (up.width ? up.width + " px" : "Default");
      rng.addEventListener("input", () => { wread.textContent = rng.value + " px"; });
      rng.addEventListener("change", () => setUserPrefs({ width: +rng.value }));
      wrap.appendChild(rng); wrap.appendChild(wread);
      const wbtns = apSeg([{ value: "", label: "Default" }, { value: "fit", label: "Fit window" }], up.width === "fit" ? "fit" : (up.width ? "custom" : ""),
        v => setUserPrefs({ width: v || null }), "mde-ap-wbtns");
      wrap.appendChild(wbtns);
      body.appendChild(apRow("Page width", wrap, docSpec.w ? "this document sets its own" : null));
    }
    /* The theme picker (2.0.0). A card is a miniature drawn by the theme's own tokens (it carries the same
       data-mde-theme attribute the editor does). One click applies, the popover stays, so trying several
       costs one click each and the page behind it answers at once. */
    function themeGrid(compact) {   // compact (Appearance): no group headings
      const g = document.createElement("div"); g.className = "mde-th-grid"; g.setAttribute("role", "radiogroup"); g.setAttribute("aria-label", "Theme");
      let group = null; const cur = getTheme();
      themeList().forEach(([id, label, , grp]) => {
        if (!compact && grp !== group) { group = grp; const l = document.createElement("div"); l.className = "mde-th-lab"; l.textContent = grp; g.appendChild(l); }
        const b = document.createElement("button"); b.type = "button"; b.className = "mde-th-card" + (id === cur ? " on" : ""); b.dataset.theme = id;
        b.setAttribute("role", "radio"); b.setAttribute("aria-checked", id === cur ? "true" : "false");
        b.innerHTML = '<span class="mde-th-mini' + (id === "auto" ? " mde-th-auto" : "") + '"' + (id === "auto" ? "" : ' data-mde-theme="' + id + '"') + ' aria-hidden="true"><span class="mde-th-h">Aa</span><span class="mde-th-l"></span><span class="mde-th-l"></span><span class="mde-th-dot"></span></span><span class="mde-th-name">' + esc(compact && id === "auto" ? "System" : label) + "</span>";
        b.addEventListener("click", e => { e.preventDefault(); pickTheme(id); paintThemeCards(); if (apEl && apEl.classList.contains("open")) apRefresh(); if (barRefresh) barRefresh(); });
        g.appendChild(b);
      });
      return g;
    }
    function paintThemeCards() {
      const cur = getTheme();
      for (const root of [thEl, apEl]) if (root) root.querySelectorAll(".mde-th-card").forEach(c => { const on = c.dataset.theme === cur; c.classList.toggle("on", on); c.setAttribute("aria-checked", on ? "true" : "false"); });
    }
    // moving decorations, springy buttons and gliding scrolls, all at once; the system's own Reduce Motion wins
    function motionRow() {
      const sys = !!(mdeStillMq && mdeStillMq.matches), r = apRow("Motion", apSeg([{ value: "", label: "On" }, { value: "still", label: "Off" }], mdeStill() ? "still" : "", v => setUserPrefs({ still: v ? true : null })), sys ? "off: your system asks for less motion" : null);
      r.classList.add("mde-ap-motion"); if (sys) r.querySelectorAll("button").forEach(b => { b.disabled = true; }); return r;
    }
    function paintMotion() { const r = thEl && thEl.querySelector(".mde-ap-motion"); if (r) { const had = r.contains(document.activeElement), n = motionRow(); r.replaceWith(n); if (had) { const on = n.querySelector(".on"); if (on) on.focus({ preventScroll: true }); } } }
    let thEl = null, thAnchor = null;
    function closeThemes(keepFocus) { if (!thEl || !thEl.classList.contains("open")) return; thEl.classList.remove("open"); if (!keepFocus) refocus(); }
    function openThemes(anchorEl) {
      if (!thEl) {
        thEl = document.createElement("div"); thEl.className = "mde-ap mde-th-pop"; thEl.setAttribute("role", "dialog"); thEl.setAttribute("aria-label", "Theme"); thEl.setAttribute("contenteditable", "false");
        const body = document.createElement("div"); body.className = "mde-ap-body"; body.appendChild(themeGrid()); body.appendChild(motionRow()); thEl.appendChild(body);
        thEl.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); });
        thEl.addEventListener("keydown", e => {
          const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
          const cards = [...thEl.querySelectorAll(".mde-th-card")], i = cards.indexOf(document.activeElement); if (i < 0) return;
          e.preventDefault(); cards[(i + d + cards.length) % cards.length].focus();
        });
        document.body.appendChild(thEl);
        const esc2 = e => { if (e.key === "Escape" && thEl && thEl.classList.contains("open")) { e.preventDefault(); e.stopPropagation(); closeThemes(); } };   // focus may still be in the document
        document.addEventListener("keydown", esc2, true); apTeardown.push(() => document.removeEventListener("keydown", esc2, true));
        const outside = e => { if (thEl && thEl.classList.contains("open") && !thEl.contains(e.target) && !(thAnchor && thAnchor.contains(e.target))) closeThemes(true); };
        document.addEventListener("mousedown", outside, true);
        apTeardown.push(() => { document.removeEventListener("mousedown", outside, true); if (thEl) thEl.remove(); thEl = null; });
      }
      if (thEl.classList.contains("open")) { closeThemes(); return; }
      thAnchor = anchorEl || null; paintThemeCards(); paintMotion(); thEl.classList.add("open");
      const M = 10, r = thEl.getBoundingClientRect(), a = anchorEl ? anchorEl.getBoundingClientRect() : null;
      thEl.style.left = Math.max(M, a ? Math.min(a.right - r.width, window.innerWidth - r.width - M) : (window.innerWidth - r.width) / 2) + "px";
      thEl.style.top = Math.max(M, a ? Math.min(a.bottom + 8, window.innerHeight - r.height - M) : (window.innerHeight - r.height) / 2) + "px";
      // from the palette or a host command there is no pointer on it: the arrows start at the current theme
      const on = thEl.querySelector(".mde-th-card.on"); if (on && !anchorEl) on.focus({ preventScroll: true });
    }

    function applyPro() {
      if (!barEl) return;
      const pro = !!getUserPrefs().pro; barEl.classList.toggle("pro", pro);
      const kids = [...barEl.children], sep = k => k.classList.contains("mde-tb-sep");
      const gone = k => pro && (k.classList.contains("mde-tb-inst"));
      let pend = null, seen = false;
      kids.forEach(k => {
        if (sep(k)) { k.classList.toggle("mde-tb-hide", pro); if (pro && seen && !pend) pend = k; }
        else if (!gone(k) && !(k.classList.contains("mde-tb-wc") && k.classList.contains("off"))) { if (pend) { pend.classList.remove("mde-tb-hide"); pend = null; } seen = true; }
      });
    }
    function openAppearance(anchorEl) {
      if (!apEl) {
        apEl = document.createElement("div"); apEl.className = "mde-ap"; apEl.setAttribute("role", "dialog"); apEl.setAttribute("aria-label", "Appearance");
        apEl.setAttribute("contenteditable", "false");
        apEl.innerHTML = '<div class="mde-ap-head"><div class="mde-ap-title">Appearance<span class="mde-ap-sub">your defaults, for every document</span></div></div><div class="mde-ap-body"></div>' +
          '<div class="mde-ap-foot"><button type="button" class="mde-ap-reset">Reset</button><button type="button" class="mde-ap-done">Done</button></div>';
        apEl.querySelector(".mde-ap-reset").addEventListener("click", e => { e.preventDefault(); setUserPrefs({ font: null, hstyle: null, size: null, lh: null, width: null, pageLight: null, pageDark: null, pro: null, still: null }); });
        apEl.querySelector(".mde-ap-done").addEventListener("click", e => { e.preventDefault(); closeAppearance(); });
        apEl.addEventListener("mousedown", e => { if (e.target.tagName !== "INPUT") e.preventDefault(); e.stopPropagation(); });
        apEl.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeAppearance(); } });
        document.body.appendChild(apEl);
        const apOutside = e => {
          if (!apEl || !apEl.classList.contains("open") || apEl.contains(e.target) || (apAnchor && apAnchor.contains(e.target))) return;
          closeAppearance(true);
        };
        document.addEventListener("mousedown", apOutside, true);
        apTeardown.push(() => { document.removeEventListener("mousedown", apOutside, true); if (apEl) apEl.remove(); apEl = null; });
      }
      if (apEl.classList.contains("open")) { closeAppearance(); return; }
      apAnchor = anchorEl || null;
      apRefresh();
      apEl.classList.add("open");
      const M = 10, r = apEl.getBoundingClientRect();
      if (anchorEl) {
        const a = anchorEl.getBoundingClientRect();
        apEl.style.left = Math.max(M, Math.min(a.right - r.width, window.innerWidth - r.width - M)) + "px";
        apEl.style.top = Math.min(a.bottom + 8, window.innerHeight - r.height - M) + "px";
      } else { apEl.style.left = Math.max(M, (window.innerWidth - r.width) / 2) + "px"; apEl.style.top = Math.max(M, (window.innerHeight - r.height) / 2) + "px"; }
      const first = apEl.querySelector(".mde-ap-a"); if (first) first.focus({ preventScroll: true });
    }
    function closeAppearance(keepFocus) { if (apEl) apEl.classList.remove("open"); if (barRefresh) barRefresh(); if (!keepFocus) surface.focus({ preventScroll: true }); }

    /* ======================================================================
       TOOLBAR (opts.toolbar) — a Docs-style formatting bar docked above the
       surface (sticky inside the scrolling stage). Buttons run the same
       internals as the palette; state mirrors the caret via caretFormats().
       ====================================================================== */
    const TB_ICONS = {

      palette: '<svg viewBox="0 0 24 24"><path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/></svg>',
      undo: '<svg viewBox="0 0 24 24"><path d="M3.5 8h11a6 6 0 1 1 0 12h-6"/><path d="M7.5 4 3.5 8l4 4"/></svg>',
      redo: '<svg viewBox="0 0 24 24"><path d="M20.5 8h-11a6 6 0 1 0 0 12h6"/><path d="M16.5 4l4 4-4 4"/></svg>',
      bullets: '<svg viewBox="0 0 24 24"><path d="M9.5 7h10M9.5 12h10M9.5 17h10"/><circle class="fill" cx="5" cy="7" r="1.4"/><circle class="fill" cx="5" cy="12" r="1.4"/><circle class="fill" cx="5" cy="17" r="1.4"/></svg>',
      numbers: '<svg viewBox="0 0 24 24"><path d="M10 7h10M10 12h10M10 17h10"/><path d="M4 5.6 5.2 5v4M3.3 13.1c0-.6.5-1 1.1-1s1.1.4 1.1 1c0 1-2.3 1.3-2.3 2.9h2.4"/></svg>',
      task: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="7" height="7" rx="1.8"/><path d="M5.5 7.4l1.4 1.4 2.4-2.6M14 7.5h6.5M14 16.5h6.5"/><rect x="3.5" y="13" width="7" height="7" rx="1.8"/></svg>',
      quote: '<svg viewBox="0 0 24 24"><path d="M5 6.5v11M9.5 8h10M9.5 12h10M9.5 16h7"/></svg>',
      link: '<svg viewBox="0 0 24 24"><path d="M9.5 14.5l5-5"/><path d="M8 11 6 13a3.6 3.6 0 0 0 5 5l2-2"/><path d="M16 13l2-2a3.6 3.6 0 0 0-5-5l-2 2"/></svg>',
      image: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2.2"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.7-4.7a1.5 1.5 0 0 1 2.1 0L18 19M14.5 15.5 16.7 13.3a1.5 1.5 0 0 1 2.1 0l1.7 1.7"/></svg>',
      table: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9 9.5V19.5M15 9.5V19.5"/></svg>',
      clear: '<svg viewBox="0 0 24 24"><path d="M6 5h12M12 5v4.5M12 14v5"/><path d="M4.5 19.5 19.5 4.5"/></svg>',
      styles: '<svg viewBox="0 0 24 24"><path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle class="fill" cx="13.5" cy="6.5" r="1.1"/><circle class="fill" cx="17.5" cy="10.5" r="1.1"/><circle class="fill" cx="8.5" cy="7.5" r="1.1"/><circle class="fill" cx="6.5" cy="12.5" r="1.1"/></svg>',
      chev: '<svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>',
      // paragraph alignment + special indents (1.17.0)
      alignl: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 10h10M4 14h16M4 18h10"/></svg>',
      alignc: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7 10h10M4 14h16M7 18h10"/></svg>',
      alignr: '<svg viewBox="0 0 24 24"><path d="M4 6h16M10 10h10M4 14h16M10 18h10"/></svg>',
      alignj: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 10h16M4 14h16M4 18h16"/></svg>',
      indnone: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 10h16M4 14h16M4 18h11"/></svg>',
      indfirst: '<svg viewBox="0 0 24 24"><path d="M10 6h10M4 10h16M4 14h16M4 18h11"/></svg>',
      indhang: '<svg viewBox="0 0 24 24"><path d="M4 6h16M10 10h10M10 14h10M10 18h7"/></svg>',
      sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5V5M12 19v2.5M4.4 4.4 6 6M18 18l1.6 1.6M2.5 12H5M19 12h2.5M4.4 19.6 6 18M18 6l1.6-1.6"/></svg>',
      moon: '<svg viewBox="0 0 24 24"><path d="M20 14.2A8 8 0 0 1 9.8 4 7 7 0 1 0 20 14.2z"/></svg>',
      system: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M9 21h6M12 17v4"/></svg>',
      // Lucide "swatch-book" — unmodified path data
      themes: '<svg viewBox="0 0 24 24"><path d="M11 17a4 4 0 0 1-8 0V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2Z"/><path d="M16.7 13H19a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7"/><path d="M7 17h.01"/><path d="m11 8 2.3-2.3a2.4 2.4 0 0 1 3.404.004L18.6 7.6a2.4 2.4 0 0 1 .026 3.434L9.9 19.8"/></svg>',

      hilite: '<svg viewBox="0 0 24 24"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>',
      // vendored Lucide "history" (24×24, 2px stroke, round caps) — unmodified path data
      history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>',
    };
    const toolbarEnabled = !!opts.toolbar;

    function syncToolbarPad() {
      if (!barEl || !barEl.parentNode) return;
      try { barEl.style.setProperty("--mde-sb-pad", getComputedStyle(barEl.parentNode).paddingTop || "0px"); } catch (_) {}
    }

    function stringBars(bar) {
      const shows = k => k && k.offsetWidth > 0, live = new Map(); let raf = 0, last = 0, near = [];
      const draw = (st, x) => {   // x: 0 the bar, 1 the wave; it never goes below 0, which would fold it over
        const a = 2.5 * x, t = -2 * x, h = (20 + 4 * x) / STRING_BENDS; let d = "M.5 " + t.toFixed(2);
        for (let i = 0; i < STRING_BENDS; i++) { const c = (.5 + (i % 2 ? -1 : 1) * a * 1.333).toFixed(2), y = t + i * h; d += "C" + c + " " + (y + h * .4244).toFixed(2) + " " + c + " " + (y + h * .5756).toFixed(2) + " .5 " + (y + h).toFixed(2); }
        st.path.setAttribute("d", d); st.path.setAttribute("stroke-width", (1 + 1.8 * x).toFixed(2));
      };
      const step = now => {
        const dt = Math.min(.032, (now - last) / 1000 || .016); last = now; raf = 0;
        for (const [sep, st] of live) {
          for (let i = 0; i < 4; i++) { st.v += (420 * (st.to - st.x) - (st.to ? 27 : 38) * st.v) * dt / 4; st.x += st.v * dt / 4; if (st.x < 0) { st.x = 0; st.v = 0; } }
          if (Math.abs(st.to - st.x) < .004 && Math.abs(st.v) < .05) { st.x = st.to; st.v = 0; live.delete(sep); }
          draw(st, st.x);
        }
        if (live.size) raf = requestAnimationFrame(step);
      };
      const send = (sep, to) => {
        sep.classList.toggle("near", !!to);
        if (to && !(themesOn && pageSkin() === "expressive")) return;
        let st = sep._string;
        if (!st) { if (!to || mdeStill()) return; const NS = "http://www.w3.org/2000/svg", el = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path"); el.setAttribute("class", "mde-tb-string"); el.setAttribute("aria-hidden", "true"); el.appendChild(path); sep.appendChild(el); st = sep._string = { path, x: 0, v: 0, to: 0 }; draw(st, 0); sep.classList.add("strung"); }
        st.to = mdeStill() ? 0 : to; if (mdeStill()) { st.x = st.v = 0; draw(st, 0); live.delete(sep); return; }
        live.set(sep, st); if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
      };
      const point = el => {   // what is pointed at: the dividers beside it answer, whatever is hidden in between
        while (el && el.parentElement !== bar) el = el.parentElement;
        const now = []; if (el && !el.classList.contains("mde-tb-sep")) for (const side of ["previousElementSibling", "nextElementSibling"]) { let k = el[side]; while (k && !shows(k)) k = k[side]; if (k && k.classList.contains("mde-tb-sep")) now.push([k, el.classList.contains("mde-tb-btn") ? (side[0] === "p" ? "l" : "r") : ""]); }
        for (const [k] of near) if (!now.some(n => n[0] === k)) { send(k, 0); delete k.dataset.push; }
        for (const [k, push] of now) { if (push) k.dataset.push = push; else delete k.dataset.push; if (!near.some(n => n[0] === k)) send(k, 1); }
        near = now;
      };
      bar.addEventListener("pointerover", e => { if (e.pointerType !== "touch") point(e.target); });
      bar.addEventListener("pointerleave", () => point(null));
    }
    const STRING_BENDS = 2;   // one wave: out, and back the other way
    let barB = {};   // toolbar element refs for state reflection
    function tbBtn(bar2, html, title, run, cls) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "mde-tb-btn" + (cls ? " " + cls : ""); b.innerHTML = html;
      b.title = title; b.setAttribute("aria-label", title);
      b.addEventListener("mousedown", e => { e.preventDefault(); run(b); if (barRefresh) barRefresh(); });
      bar2.appendChild(b);
      return b;
    }
    function tbSep(bar2) { const s = document.createElement("span"); s.className = "mde-tb-sep"; bar2.appendChild(s); }
    // wrap a <select> so it carries the little dropdown chevron (native arrow is hidden)
    function tbDd(bar2, sel) {
      const w = document.createElement("span"); w.className = "mde-tb-dd";
      w.appendChild(sel);
      const c = document.createElement("span"); c.className = "mde-tb-chev"; c.innerHTML = TB_ICONS.chev;
      w.appendChild(c);
      bar2.appendChild(w);
      return w;
    }
    // Docs-style point sizes; stored as the @{s:sz=…} em multiple (11 = the body size)
    const TB_SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36].map(n => [String(n), n === 11 ? "1" : String(Math.round(n / 11 * 100) / 100)]);
    function buildToolbar() {
      const parent = surface.parentNode;
      if (!parent) return;
      const bar = document.createElement("div");
      bar.className = "mde-toolbar"; bar.setAttribute("contenteditable", "false");

      if (wcEnabled) {
        wcTb = document.createElement("span");
        wcTb.className = "mde-tb-wc"; wcTb.setAttribute("role", "status"); wcTb.setAttribute("aria-label", "Word count");
        wcTb.addEventListener("mousedown", e => e.preventDefault());
        wcTb.addEventListener("click", e => { e.preventDefault(); openWordCount(); });
        bar.appendChild(wcTb);
        updateWordCount();
      }

      const palMac = (function () { try { return /Mac|iPhone|iPad|iPod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || ""); } catch (_) { return false; } })();
      barB.pal = tbBtn(bar, TB_ICONS.palette, "Search actions (" + (palMac ? "⌥/" : "Alt+/") + ")", () => openPalette(), "mde-tb-pal");
      { const s = document.createElement("span"); s.className = "mde-tb-sep mde-tb-palsep"; bar.appendChild(s); }
      // undo / redo
      barB.undo = tbBtn(bar, TB_ICONS.undo, "Undo (⌘Z)", () => doUndo(), "mde-tb-inst");
      barB.redo = tbBtn(bar, TB_ICONS.redo, "Redo (⇧⌘Z)", () => doRedo(), "mde-tb-inst");
      // Suggested edits (1.16.0): ONE control, beside undo/redo because it decides what typing does,
      // and early in the bar so a narrow window never scrolls it out of sight. Lit while suggesting,
      // carrying the count while the doc holds suggestions; it opens the menu that holds the mode and
      // the document actions (⌘⌥⇧X flips the mode without it).
      if (sugEnabled && !readOnly) {
        const sb = tbBtn(bar, SUG_ICONS.mode + '<span class="mde-tb-sugn"></span>', "Suggestions", b => {
          const r = b.getBoundingClientRect(); openCtxRows(r.left, r.bottom + 4, sugMenuRows());
        }, "mde-tb-sug");
        sb.setAttribute("aria-haspopup", "menu");
        sugBtns = { btn: sb, count: sb.querySelector(".mde-tb-sugn") };
        updateSugUi();
      }
      tbSep(bar);
      // zoom
      const zoomSel = document.createElement("select");
      zoomSel.className = "mde-tb-select mde-tb-zoom"; zoomSel.title = "Zoom";
      ZOOM_STEPS.forEach(z => { const o = document.createElement("option"); o.value = String(z); o.textContent = Math.round(z * 100) + "%"; zoomSel.appendChild(o); });
      zoomSel.addEventListener("change", () => { setZoom(zoomSel.value); refocus(); setCaret(selA, selB); });
      tbDd(bar, zoomSel); barB.zoom = zoomSel;
      tbSep(bar);
      // paragraph style
      const headSel = document.createElement("select");
      headSel.className = "mde-tb-select mde-tb-head"; headSel.title = "Paragraph style";
      [["Normal text", "p"], ["Heading 1", "1"], ["Heading 2", "2"], ["Heading 3", "3"]].forEach(op => {
        const o = document.createElement("option"); o.value = op[1]; o.textContent = op[0]; headSel.appendChild(o);
      });
      headSel.addEventListener("change", () => {
        const f = caretFormats();
        if (headSel.value === "p") { if (f.h) setHeading(f.h); }
        else setHeading(+headSel.value);
        refocus();
      });
      tbDd(bar, headSel); barB.head = headSel;
      tbSep(bar);
      // font family + size (selection-level, invisible @{s:…} styling)
      const fontSel = document.createElement("select");
      fontSel.className = "mde-tb-select mde-tb-font"; fontSel.title = "Font (selection)";
      const fontCustom = document.createElement("option"); fontCustom.hidden = true; fontCustom.value = FONT_CUSTOM_SENTINEL;
      // Rebuilt rather than appended to, because a host's fontList may resolve asynchronously —
      // buildToolbar() runs synchronously inside makeEditor, long before a fetch() comes back.
      const fillFonts = () => {
        const keep = fontSel.value;
        fontSel.textContent = "";
        DS_FONTS.forEach(op => { const o = document.createElement("option"); o.value = op[1]; o.textContent = op[0]; fontSel.appendChild(o); });
        if (installedFams.length) {
          const g = document.createElement("optgroup"); g.label = "Installed";
          installedFams.forEach(f => {
            const o = document.createElement("option"); o.value = f; o.textContent = f;
            o.style.fontFamily = '"' + f + '", ' + FAMILY_FB;   // preview each name in its own face
            g.appendChild(o);
          });
          fontSel.appendChild(g);
        }
        fontSel.appendChild(fontCustom);
        fontSel.value = keep;
      };
      fillFonts();
      fontPickerRefresh = () => { fillFonts(); updateToolbar(); };
      // Deliberately NO `value === "custom"` early-return of the kind sizeSel has: the hidden
      // option carries the REAL family name as its value, so re-selecting it rewrites the same
      // font instead of writing a literal "custom" into the document (which would pass
      // FAMILY_RE and silently corrupt the doc's font).
      fontSel.addEventListener("change", () => {
        if (fontSel.value === FONT_CUSTOM_SENTINEL) return;
        applyStyle({ f: fontSel.value || null }); refocus();
      });
      tbDd(bar, fontSel); barB.font = fontSel; barB.fontCustom = fontCustom;
      tbSep(bar);
      const sizeSel = document.createElement("select");
      sizeSel.className = "mde-tb-select mde-tb-size"; sizeSel.title = "Text size (selection)";
      TB_SIZES.forEach(op => { const o = document.createElement("option"); o.value = op[1]; o.textContent = op[0]; sizeSel.appendChild(o); });
      const sizeCustom = document.createElement("option"); sizeCustom.hidden = true; sizeCustom.value = "custom";
      sizeSel.appendChild(sizeCustom); sizeSel.value = "1";
      sizeSel.addEventListener("change", () => { if (sizeSel.value === "custom") return; applyStyle({ sz: sizeSel.value !== "1" ? sizeSel.value : null }); refocus(); });
      tbDd(bar, sizeSel); barB.size = sizeSel; barB.sizeCustom = sizeCustom;
      tbSep(bar);
      // inline formatting
      barB.b = tbBtn(bar, "<b>B</b>", "Bold (⌘B)", () => toggleInline("b"), "mde-tb-inst");
      barB.em = tbBtn(bar, "<i>I</i>", "Italic (⌘I)", () => toggleInline("em"), "i mde-tb-inst");
      barB.u = tbBtn(bar, "<u>U</u>", "Underline (⌘U)", () => toggleUnderline(), "mde-tb-inst");
      barB.del = tbBtn(bar, "<s>S</s>", "Strikethrough (⇧⌘X)", () => toggleInline("del"), "mde-tb-inst");
      // text color + highlight
      barB.color = tbBtn(bar, '<span class="mde-tb-A">A</span><span class="mde-tb-cbar"></span>', "Text color", b => {
        openColorPop(b, { value: curStyleKey("c"), swatches: PAL_COLORS, onPick: v => { applyStyle({ c: v }); refocus(); if (barRefresh) barRefresh(); } });
      }, "mde-tb-color");
      barB.hilite = tbBtn(bar, TB_ICONS.hilite + '<span class="mde-tb-cbar mde-tb-cbar-h"></span>', "Highlight color", b => {
        openColorPop(b, { value: curStyleKey("bg"), swatches: PAL_HILITES, defaultLabel: "No highlight", onPick: v => { applyStyle({ bg: v }); refocus(); if (barRefresh) barRefresh(); } });
      }, "mde-tb-color");
      tbSep(bar);
      // blocks
      barB.li = tbBtn(bar, TB_ICONS.bullets, "Bullet list (⇧⌘8)", () => togglePrefix(/^(\s*)[-*+]\s+(?!\[( |x|X)\]\s)/, "- "), "mde-tb-inst");
      barB.ol = tbBtn(bar, TB_ICONS.numbers, "Numbered list (⇧⌘7)", () => togglePrefix(/^(\s*)\d+\.\s+/, "1. "), "mde-tb-inst");
      barB.task = tbBtn(bar, TB_ICONS.task, "Checklist (⇧⌘9)", () => togglePrefix(/^(\s*)[-*+]\s+\[(?: |x|X)\]\s+/, "- [ ] "), "mde-tb-inst");
      barB.bq = tbBtn(bar, TB_ICONS.quote, "Quote", () => togglePrefix(/^(\s*)>\s?/, "> "), "mde-tb-inst");
      barB.para = tbBtn(bar, TB_ICONS.alignl, "Alignment & indent", b => openParaPop(b), "mde-tb-para");
      tbSep(bar);
      // inserts
      tbBtn(bar, TB_ICONS.link, "Insert link (⌘K)", () => insertLink());
      tbBtn(bar, TB_ICONS.image, "Insert image", () => pickImage());
      tbBtn(bar, TB_ICONS.table, "Insert table", () => { const s = readSel() || [selA, selB]; openGrid(s[0], s[1]); });
      tbSep(bar);
      tbBtn(bar, TB_ICONS.clear, "Clear formatting (⌘\\)", () => clearFormatting(), "mde-tb-inst");
      tbBtn(bar, TB_ICONS.styles, "Document styles", () => openDocStyles());
      barB.appear = tbBtn(bar, AP_ICON, "Appearance — your page, font and width", b => openAppearance(b), "mde-tb-appear");

      if (typeof opts.onHistory === "function")
        tbBtn(bar, TB_ICONS.history, "Version history", () => opts.onHistory(), "mde-tb-history");
      // theme: light / dark / match-system — grouped inline with the buttons (the whole bar centers)
      const seg = document.createElement("span"); seg.className = "mde-tb-theme";
      barB.thLight = tbBtn(seg, TB_ICONS.sun, "Light", () => { pickTheme("light"); }, "mde-tb-inst");
      barB.thDark = tbBtn(seg, TB_ICONS.moon, "Dark", () => { pickTheme("dark"); }, "mde-tb-inst");
      barB.thAuto = tbBtn(seg, TB_ICONS.system, "Match system", () => { pickTheme("auto"); }, "mde-tb-inst");
      if (themesOn) {
        barB.themes = tbBtn(seg, TB_ICONS.themes, "Themes", b => openThemes(b), "mde-tb-themes");
        barB.themes.setAttribute("aria-haspopup", "dialog");
      }
      else seg.classList.add("mde-tb-inst");
      bar.appendChild(seg);
      parent.insertBefore(bar, surface);
      // Publish the stage's top padding to the bar so its box-shadow can paint the page paper
      // up over that strip (see .mde-toolbar / --mde-sb-pad in md-editor.css), keeping it in
      // sync on resize. Purely presentational — never touches the contenteditable surface.
      barEl = bar; stringBars(bar);
      syncToolbarPad(); applyPro();
      try { window.addEventListener("resize", syncToolbarPad, { passive: true }); } catch (_) {}
      barRefresh = updateToolbar;
      try { new MutationObserver(updateToolbar).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-mde-theme"] }); } catch (_) {}
      updateToolbar();
    }
    function curStyleKey(k) { return caretFormats().st[k] || null; }
    function updateToolbar() {
      if (!barB.b) return;
      const f = caretFormats();
      barB.b.classList.toggle("on", f.b);
      barB.em.classList.toggle("on", f.em);
      barB.u.classList.toggle("on", f.u);
      barB.del.classList.toggle("on", f.del);
      barB.li.classList.toggle("on", f.li && !f.task);
      barB.ol.classList.toggle("on", f.ol);
      barB.task.classList.toggle("on", !!f.task);
      barB.bq.classList.toggle("on", f.bq);
      if (barB.para) {   // the button shows the caret paragraph's alignment, lit when anything is set
        const pf = curParaFmt(), ico = TB_ICONS["align" + (pf.a || "l")];
        if (barB.para._ico !== ico) { barB.para.innerHTML = ico; barB.para._ico = ico; }
        barB.para.classList.toggle("on", !!(pf.a || pf.f || pf.h));
      }
      barB.head.value = f.h ? String(Math.min(f.h, 3)) : "p";
      const m = f.st;   // the caret's typing format, or what the whole selection shares
      // A family the local picker doesn't list — uninstalled here, or the doc was authored on
      // another machine — must still DISPLAY, so mirror it into the hidden option carrying its
      // real value. Without this the select lands on selectedIndex -1 and renders blank while
      // the document is in fact styled.
      const fv = m.f ? String(m.f).trim().normalize("NFC") : "";
      const known = !!fv && Array.from(barB.font.options).some(o => o !== barB.fontCustom && o.value === fv);
      if (fv && !known) { barB.fontCustom.value = fv; barB.fontCustom.textContent = fv; }
      else { barB.fontCustom.value = FONT_CUSTOM_SENTINEL; barB.fontCustom.textContent = ""; }
      barB.font.value = fv;
      const szv = m.sz || "1";
      if (TB_SIZES.some(op => op[1] === szv)) barB.size.value = szv;
      else { barB.sizeCustom.textContent = String(Math.round((parseFloat(szv) || 1) * 11)); barB.size.value = "custom"; }
      barB.zoom.value = String(zoom);
      const cbar = barB.color.querySelector(".mde-tb-cbar"); if (cbar) cbar.style.background = (m.c && tcPaint(safeColor(m.c))) || "var(--mde-ink)";
      const hbar = barB.hilite.querySelector(".mde-tb-cbar"); if (hbar) hbar.style.background = (m.bg && hlPaint(safeColor(m.bg))) || "transparent";
      const th = getTheme();
      barB.thLight.classList.toggle("on", th === "light");
      barB.thDark.classList.toggle("on", th === "dark");
      barB.thAuto.classList.toggle("on", th === "auto");
      if (barB.themes) barB.themes.classList.toggle("on", isSkin(th));
    }
    if (toolbarEnabled) buildToolbar();
    // The ruler mounts AFTER the toolbar exists (it docks below the bar and measures its height),
    // and only when the pref says so — never in a read-only view. Deferred a frame so the host has
    // finished laying the stage out; measuring at construction reads a zero-width surface.
    if (rulerOn && !readOnly) {
      const mountRuler = () => { buildRuler(); if (rulerEl) { rulerEl.classList.add("on"); syncRuler(); } };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(mountRuler); else setTimeout(mountRuler, 0);
    }

    /* Resolve opts.fontList (array | function | async function) exactly once. Names are filtered
       through the SAME FAMILY_RE the sanitizer uses — a family safeFamily would reject must
       never be offerable — and deduped case-insensitively against the built-in keys AND labels,
       so a real installed "Arial" doesn't sit next to the built-in Arial producing two entries
       with different CSS and different spec values. */
    function ingestFontList(list) {
      if (!Array.isArray(list)) return;
      const taken = new Set(Object.keys(FONT_STACKS).concat(DS_FONTS.map(op => String(op[0]).toLowerCase())));
      const seen = new Set();
      installedFams = list
        .map(f => String(f == null ? "" : f).trim().normalize("NFC"))
        .filter(f => {
          const k = f.toLowerCase();
          if (!f || taken.has(k) || seen.has(k) || !FAMILY_RE.test(f)) return false;
          seen.add(k); return true;
        })
        .sort((a, b) => a.localeCompare(b));
      if (fontPickerRefresh) fontPickerRefresh();
    }
    if (fontListOpt) {
      try {
        const r = typeof fontListOpt === "function" ? fontListOpt() : fontListOpt;
        if (r && typeof r.then === "function") r.then(ingestFontList, () => {});
        else ingestFontList(r);
      } catch (_) {}
    }

    const FIND_CAP = 5000;
    const FIND_IS_MAC = (function () { try { const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || ""; return /Mac|iPhone|iPad|iPod/i.test(p); } catch (_) { return false; } })();
    const FIND_ICONS = {
      chev:  '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
      up:    '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
      down:  '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
      close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    };
    let findEl = null, findInput = null, findReplInput = null, findCountEl = null, findReplRow = null;
    let findToggleBtn = null, findCaseBtn = null, findWordBtn = null, findReplBtn = null, findAllBtn = null;
    let findOpenState = false, findShowRepl = false, findQuery = "", findCase = false, findWord = false;
    let findMatches = [], findCur = -1, findAnchor = 0, findSel0 = null, findCorpusCache = null;
    let findMine = { all: [], cur: [] };   // THIS editor's ranges in the shared highlights
    function findCanEdit() { return !readOnly && surface.getAttribute("contenteditable") !== "false" && !suggestingOn(); }
    function findEscRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
    const FIND_WORD_RE = /[\p{L}\p{N}_]/u;
    function findIsWordAt(str, i, dir) {   // is the code point that ENDS at i (dir -1) / STARTS at i (dir +1) a word char?
      if (dir < 0) { if (i <= 0) return false; let j = i - 1; const c = str.charCodeAt(j); if (c >= 0xDC00 && c <= 0xDFFF && j > 0) j--; return FIND_WORD_RE.test(String.fromCodePoint(str.codePointAt(j))); }
      if (i >= str.length) return false; return FIND_WORD_RE.test(String.fromCodePoint(str.codePointAt(i)));
    }
    // The visible corpus: { plain, pieces:[{s,len,p,el}] } — pieces in source order, each one leaf.
    function findCorpus() {
      const pieces = [], bars = [];
      for (const lf of leaves) {
        const c = lf.el && lf.el.classList; if (!c) continue;
        if (lf.atomic) { if (c.contains("chip") || c.contains("mimg") || c.contains("mtable-wrap")) bars.push(lf.s); continue; }
        if (!lf.len) continue;
        // classic mode (acceptMd off) SHOWS the emphasis marks, so the reader can see — and
        // search for — them; such a piece is marked, and a match touching one is find-only
        const visMark = !acceptMd && c.contains("mk") && lf.el.parentNode && lf.el.parentNode.classList && isEmphTok(lf.el.parentNode);
        if (!(c.contains("seg") || c.contains("ltext") || visMark)) continue;
        if (lf.el.closest(".tok.cm, .ln.hr, .ln.meta")) continue;   // hidden comment text, a rule's `---`, a directive line
        pieces.push(visMark ? { el: lf.el, s: lf.s, len: lf.len, mark: true } : lf);
      }
      pieces.sort((x, y) => x.s - y.s); bars.sort((x, y) => x - y);
      const out = []; let plain = "", prevEnd = -1, bi = 0;
      for (const lf of pieces) {
        if (prevEnd >= 0) {
          if (text.slice(prevEnd, lf.s).indexOf("\n") >= 0) plain += "\n";
          else { while (bi < bars.length && bars[bi] < prevEnd) bi++; if (bi < bars.length && bars[bi] < lf.s) plain += "￼"; }
        }
        out.push({ s: lf.s, len: lf.len, p: plain.length, el: lf.el, mark: !!lf.mark });
        plain += text.substr(lf.s, lf.len);
        prevEnd = lf.s + lf.len;
      }
      return { plain, pieces: out };
    }
    function findPieceAt(C, p) {   // last piece whose plain start <= p
      let lo = 0, hi = C.pieces.length - 1, ans = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (C.pieces[mid].p <= p) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
      return ans;
    }
    function findRunsFor(C, p0, p1) {
      const runs = [];
      for (let k = Math.max(0, findPieceAt(C, p0)); k < C.pieces.length && C.pieces[k].p < p1; k++) {
        const pc = C.pieces[k], a = Math.max(p0, pc.p), b = Math.min(p1, pc.p + pc.len);
        if (b > a) runs.push({ s: pc.s + (a - pc.p), e: pc.s + (b - pc.p), piece: pc, o0: a - pc.p, o1: b - pc.p });
      }
      return runs;
    }
    function findCompute(C, cap) {
      if (cap == null) cap = FIND_CAP;
      const out = [];
      const q = findQuery.replace(/[\n\r￼]/g, "");
      if (!q) return out;
      const re = new RegExp(findEscRe(q), "gu" + (findCase ? "" : "i"));
      let m;
      while ((m = re.exec(C.plain))) {
        const p0 = m.index, p1 = p0 + m[0].length;
        if (p1 === p0) { re.lastIndex = p0 + 1; continue; }
        if (findWord && (findIsWordAt(C.plain, p0, -1) || findIsWordAt(C.plain, p1, 1))) { re.lastIndex = p0 + 1; continue; }
        if (!C.pieces) { out.push({ p0, p1 }); if (out.length >= cap) break; continue; }   // a count, for another tab
        const runs = findRunsFor(C, p0, p1);
        if (!runs.length) continue;
        out.push({ runs, from: runs[0].s, to: runs[runs.length - 1].e, p0, p1, findOnly: runs.some(r => r.piece.mark) });
        if (out.length >= cap) break;
      }
      return out;
    }
    // recompute against the CURRENT render; the current match is the first at/after `anchor`
    function findRecompute(anchor) {
      findCorpusCache = findCorpus();
      findMatches = findCompute(findCorpusCache);
      if (!findMatches.length) { findCur = -1; return; }
      const a = anchor == null ? findAnchor : anchor;
      let k = findMatches.findIndex(m => m.from >= a);
      findCur = k < 0 ? 0 : k;
    }
    /* ---- highlights: the CSS Custom Highlight API, so the rendered DOM is never touched (render,
       caret mapping and the comment paint all stay exactly as they were). The two Highlight
       objects are page-global (a ::highlight() name is a literal in the stylesheet), so each
       editor adds and removes only its OWN ranges (findMine). No API (WebKit < 17.2): nothing is
       painted, and the current match is shown by selecting it when the editor has focus. */
    function findHlStore() {
      try {
        if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight !== "function") return null;
        let all = CSS.highlights.get("mde-find"), cur = CSS.highlights.get("mde-find-cur");
        if (!all) { all = new Highlight(); CSS.highlights.set("mde-find", all); }
        if (!cur) { cur = new Highlight(); cur.priority = 1; CSS.highlights.set("mde-find-cur", cur); }
        return { all, cur };
      } catch (_) { return null; }
    }
    function findRangeOf(run) {
      const node = run.piece.el.firstChild;
      if (!node || node.nodeType !== 3 || !node.isConnected) return null;
      const r = document.createRange();
      try { r.setStart(node, Math.min(run.o0, node.length)); r.setEnd(node, Math.min(run.o1, node.length)); } catch (_) { return null; }
      return r;
    }
    function findUnpaint() {
      const H = findHlStore(); if (!H) { findMine = { all: [], cur: [] }; return; }
      for (const r of findMine.all) H.all.delete(r);
      for (const r of findMine.cur) H.cur.delete(r);
      findMine = { all: [], cur: [] };
    }
    function findPaint() {
      findUnpaint();
      const H = findHlStore(); if (!H || !findOpenState) return;
      findMatches.forEach((m, i) => {
        for (const run of m.runs) {
          const r = findRangeOf(run); if (!r) continue;
          if (i === findCur) { H.cur.add(r); findMine.cur.push(r); }
          else { H.all.add(r); findMine.all.push(r); }
        }
      });
    }
    function findUpdateCount() {
      if (!findCountEl) return;
      const n = findMatches.length;
      let total = n, before = 0, plus = n >= FIND_CAP;
      if (findQuery && findTabsOn()) {
        const ord = findTabOrder(), cur = findActiveTab();
        let seen = false;
        for (const id of ord) {
          if (id === cur) { seen = true; continue; }
          const c = findCountIn(id);
          total += c; if (c >= FIND_CAP) plus = true;
          if (!seen) before += c;
        }
      }
      findCountEl.textContent = !findQuery ? "" : n ? ((before + findCur + 1) + " of " + total + (plus ? "+" : ""))
        : total ? (total + (plus ? "+" : "") + " in other tabs") : "No results";
      findCountEl.classList.toggle("none", !!findQuery && !total);
      const dis = !total;
      [findEl && findEl.querySelector(".mde-find-prev"), findEl && findEl.querySelector(".mde-find-next"), findReplBtn, findAllBtn].forEach(b => { if (b) b.disabled = ((b === findReplBtn || b === findAllBtn) ? !n : dis) || ((b === findReplBtn || b === findAllBtn) && !findCanEdit()); });
    }
    // bring the current match into the visible band: below the bar, above the bottom of the
    // visual viewport (which is what shrinks under an on-screen keyboard), inside any scroller
    function findReveal() {
      const m = findMatches[findCur]; if (!m) return;
      findRevealRun(m.runs[0]);
    }
    // 1.28.0: any visible source offset, for a host jump (the tab search opening a content hit)
    function revealAt(a) {
      const C = findCorpus();
      for (const pc of C.pieces) {
        if (pc.s <= a && a < pc.s + pc.len) { findRevealRun({ piece: pc, o0: a - pc.s, o1: a - pc.s + 1 }); return; }
      }
    }
    function findRevealRun(run) {
      const r = findRangeOf(run); if (!r) return;
      const rect = r.getBoundingClientRect(); if (!rect || (!rect.height && !rect.width && !rect.top)) return;
      let top = 0, bottom = window.innerHeight;
      const vv = window.visualViewport;
      if (vv) { top = vv.offsetTop; bottom = vv.offsetTop + vv.height; }
      let sc = null;
      for (let el = surface.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) { sc = el; break; }
      }
      if (sc) { const sr = sc.getBoundingClientRect(); top = Math.max(top, sr.top); bottom = Math.min(bottom, sr.bottom); }
      if (findEl && findOpenState) { const br = findEl.getBoundingClientRect(); if (br.height) top = Math.max(top, br.bottom); }
      if (rect.top >= top + 4 && rect.bottom <= bottom - 4) return;
      const delta = rect.top - (top + Math.max(0, (bottom - top) / 3));
      if (sc) sc.scrollTop += delta; else window.scrollBy(0, delta);
    }
    function findSurfaceFocused() { const a = document.activeElement; return !!a && (a === surface || surface.contains(a)); }
    // show the current match in the document: a highlight while the bar has focus (moving the DOM
    // selection into the contenteditable there would pull focus out of the field), the real
    // selection when the editor itself has focus (⌘G from the page)
    function findShowCurrent(selectIt) {
      const m = findMatches[findCur];
      findUpdateCount(); findPaint();
      if (!m) return;
      findAnchor = m.from;
      findReveal();
      if (selectIt) setCaret(m.from, m.to);
    }
    function findStep(dir) {
      if (findHopping) return true;   // a crossing is still switching tabs: one step at a time
      if (!findEl || !findOpenState) findRecompute(dir > 0 ? (selB > selA ? selB : selA) : selA);
      // 1.28.0: with the bar open and "All tabs" on, stepping past this tab's last match (or its
      // first, going up) moves on to the next tab down the rail that has one. The closed-bar ⌘G path
      // stays in this tab: its callers want a synchronous answer.
      if (findOpenState && findTabsOn()) {
        const atEdge = !findMatches.length || (dir > 0 ? findCur >= findMatches.length - 1 : findCur <= 0);
        const to = atEdge ? findNextTab(dir) : null;
        if (to) { findHop(to, dir, 0, findSurfaceFocused()); return true; }
      }
      if (!findMatches.length) { findUpdateCount(); return false; }
      if (findOpenState || dir < 0) {
        findCur = (findCur + dir + findMatches.length) % findMatches.length;
      }
      // bar closed + ⌘G: findRecompute already picked the first match at/after the selection's end
      findShowCurrent(findSurfaceFocused());
      return true;
    }
    // the visible text of a source range — prefill for the query (never raw markdown)
    function findPlainOf(a, b) {
      const C = findCorpus(); let out = "", last = null;
      for (const pc of C.pieces) {
        const s = Math.max(a, pc.s), e = Math.min(b, pc.s + pc.len);
        if (e <= s) continue;
        if (last) out += C.plain.slice(last.p + last.len, pc.p);   // the separator between them, if any
        out += text.slice(s, e); last = pc;
      }
      return out;
    }
    /* ---- the bar ---- */
    function findBtn(cls, html, label, run) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "mde-find-btn " + cls; b.innerHTML = html;
      b.setAttribute("aria-label", label); b.title = label;
      // mousedown preventDefault: a click never pulls focus out of the field it acts on
      b.addEventListener("mousedown", e => e.preventDefault());
      b.addEventListener("click", e => { e.preventDefault(); run(); });
      return b;
    }
    const findKeyLabel = (mac, other) => FIND_IS_MAC ? mac : other;
    function buildFind() {
      if (findEl) return;
      findEl = document.createElement("div");
      findEl.className = "mde-find"; findEl.setAttribute("contenteditable", "false");
      findEl.setAttribute("role", "search"); findEl.setAttribute("aria-label", "Find in document");
      const inner = document.createElement("div"); inner.className = "mde-find-in";
      findToggleBtn = findBtn("mde-find-toggle", FIND_ICONS.chev, "Toggle replace", () => { findSetRepl(!findShowRepl); (findShowRepl ? findReplInput : findInput).focus(); });
      const fieldWrap = document.createElement("div"); fieldWrap.className = "mde-find-field";
      findInput = document.createElement("input");
      findInput.type = "text"; findInput.className = "mde-find-q"; findInput.placeholder = "Find";
      findInput.setAttribute("aria-label", "Find"); findInput.setAttribute("spellcheck", "false");
      findInput.setAttribute("autocomplete", "off"); findInput.setAttribute("autocapitalize", "off"); findInput.setAttribute("autocorrect", "off");
      findInput.setAttribute("enterkeyhint", "search");
      findCountEl = document.createElement("span"); findCountEl.className = "mde-find-count"; findCountEl.setAttribute("aria-live", "polite");
      fieldWrap.appendChild(findInput); fieldWrap.appendChild(findCountEl);
      findCaseBtn = findBtn("mde-find-opt mde-find-case", '<span aria-hidden="true">Aa</span>', "Match case (" + findKeyLabel("⌥⌘C", "Alt+C") + ")", () => { findCase = !findCase; findOptsChanged(); });
      findWordBtn = findBtn("mde-find-opt mde-find-word", '<span aria-hidden="true" class="mde-find-w">ab</span>', "Whole word (" + findKeyLabel("⌥⌘W", "Alt+W") + ")", () => { findWord = !findWord; findOptsChanged(); });
      const prev = findBtn("mde-find-prev", FIND_ICONS.up, "Previous match (" + findKeyLabel("⇧⌘G", "Shift+Enter") + ")", () => findStep(-1));
      const next = findBtn("mde-find-next", FIND_ICONS.down, "Next match (" + findKeyLabel("⌘G", "Enter") + ")", () => findStep(1));
      const close = findBtn("mde-find-close", FIND_ICONS.close, "Close (Esc)", () => closeFind(true));
      const opts2 = document.createElement("div"); opts2.className = "mde-find-opts";
      opts2.appendChild(findCaseBtn); opts2.appendChild(findWordBtn);
      // 1.28.0: search every tab, not just this one (a host with tabs only); on by default
      if (opts.docTabs && typeof opts.docTabs.select === "function") {
        findTabsBtn = findBtn("mde-find-opt mde-find-tabs", '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/></svg>', "Search all tabs", () => {
          findAllTabs = !findAllTabs;
          try { localStorage.setItem("mde-find-alltabs", findAllTabs ? "1" : "0"); } catch (_) {}
          findOptsChanged();
        });
        opts2.appendChild(findTabsBtn);
      }
      const nav = document.createElement("div"); nav.className = "mde-find-nav";
      nav.appendChild(prev); nav.appendChild(next); nav.appendChild(close);
      const row1 = document.createElement("div"); row1.className = "mde-find-row mde-find-row1";
      row1.appendChild(findToggleBtn); row1.appendChild(fieldWrap); row1.appendChild(opts2); row1.appendChild(nav);
      findReplRow = document.createElement("div"); findReplRow.className = "mde-find-row mde-find-row2";
      const rWrap = document.createElement("div"); rWrap.className = "mde-find-field";
      findReplInput = document.createElement("input");
      findReplInput.type = "text"; findReplInput.className = "mde-find-r"; findReplInput.placeholder = "Replace with";
      findReplInput.setAttribute("aria-label", "Replace with"); findReplInput.setAttribute("spellcheck", "false");
      findReplInput.setAttribute("autocomplete", "off"); findReplInput.setAttribute("autocapitalize", "off"); findReplInput.setAttribute("autocorrect", "off");
      rWrap.appendChild(findReplInput);
      findReplBtn = findBtn("mde-find-text mde-find-one", "Replace", "Replace (Enter)", () => findReplaceOne());
      findAllBtn = findBtn("mde-find-text mde-find-all", "All", "Replace all (" + findKeyLabel("⌘Enter", "Ctrl+Enter") + ")", () => findReplaceAll());
      findAllBtn.innerHTML = '<span class="mde-find-all-long">Replace all</span><span class="mde-find-all-short">All</span>';
      findReplRow.appendChild(rWrap); findReplRow.appendChild(findReplBtn); findReplRow.appendChild(findAllBtn);
      inner.appendChild(row1); inner.appendChild(findReplRow);
      findEl.appendChild(inner);
      findReplInput.addEventListener("input", () => { findJustReplaced = false; });
      findInput.addEventListener("input", () => { findJustReplaced = false; findQuery = findInput.value; findRecompute(findAnchorForQuery()); findShowCurrent(false); });
      findInput.addEventListener("keydown", e => findFieldKey(e, false));
      findReplInput.addEventListener("keydown", e => findFieldKey(e, true));
      // a click on the bar's own ground (not a control) keeps focus in the query field
      findEl.addEventListener("mousedown", e => { if (e.target === findEl || e.target === inner || e.target.classList.contains("mde-find-row")) e.preventDefault(); });
      findSyncOpts();
    }
    // typing a query searches from where the caret was when the bar opened, not from the last hit
    let findQueryAnchor = 0;
    function findAnchorForQuery() { return findQueryAnchor; }

    let findTabsBtn = null, findHopping = false, findHopSeq = 0, findTabId = null, findRevealOnRefresh = false;
    let findAllTabs = (function () { try { return localStorage.getItem("mde-find-alltabs") !== "0"; } catch (_) { return true; } })();
    const findPlainCache = new Map();   // tab id -> { src, acc, plain }
    const findCountCache = new Map();   // tab id -> { plain, key, n }
    function findTabOrder() {
      const dt = opts.docTabs; if (!dt) return [];
      try { return (typeof dt.order === "function" ? dt.order() : (dt.list() || []).map(t => t.id)) || []; } catch (_) { return []; }
    }
    function findActiveTab() { try { return opts.docTabs && opts.docTabs.active ? opts.docTabs.active() : null; } catch (_) { return null; } }
    function findTabsOn() { return !!(findAllTabs && findTabsBtn && !sugPreview && findTabOrder().length > 1); }
    // a tab's visible text, by findCorpus's rules: no hidden lines, tables, rules or comments; a
    // chip, image or table is one U+FFFC; marks shown only while acceptMd is off
    function findInlinePlain(content) {
      let out = "";
      for (const t of parseInline(content, 0)) {
        if (t.kind === "text") out += t.text.replace(STY_G_RE, "");
        else if (t.kind === "chip" || t.kind === "img") out += "\uFFFC";
        else if (t.kind === "comment" || t.kind === "cmark") { /* hidden */ }
        else if (t.kind === "code") out += acceptMd ? t.inner : "`" + t.inner + "`";
        else if (t.kind === "link") out += t.ltext;
        else if (t.kind === "style") out += findInlinePlain(t.inner);
        else if (!acceptMd && t.mark) out += t.mark + findInlinePlain(t.inner) + t.mark;
        else out += findInlinePlain(t.inner || "");
      }
      return out;
    }
    function findSrcPlain(src) {
      const lines = String(src).replace(/\r\n?/g, "\n").split("\n"), out = []; let i = 0;
      const hidden = hiddenSourceLines(lines), fences = fenceLines(lines, hidden);
      while (i < lines.length) {
        if (hidden[i]) { i++; continue; }
        if (fences[i]) { out.push(lines[i]); i++; continue; }   // code is shown as typed, fences included
        const tr = tableRunEnd(lines, i);
        if (tr) { out.push("\uFFFC"); i = tr[1]; continue; }
        const ln = lines[i], b = classify(ln, 0, ln.length);
        if (b.type === "meta" || b.type === "hr" || b.type === "blank") { i++; continue; }
        const pre = b.type === "h" || b.type === "bq" || b.type === "li" || b.type === "ol" || b.type === "task";
        out.push(findInlinePlain(pre ? ((b.type === "h" || b.type === "bq") ? unescOl(ln.slice(b.mlen)) : ln.slice(b.mlen)) : unescOl(ln)));
        i++;
      }
      return out.join("\n");
    }
    function findPlainOfTab(id) {
      let src = null;
      try { src = opts.docTabs.text(id); } catch (_) {}
      if (typeof src !== "string") return null;
      const c = findPlainCache.get(id);
      if (c && c.src === src && c.acc === acceptMd) return c.plain;
      let plain = "";
      try { plain = findSrcPlain(src); } catch (_) { plain = ""; }
      findPlainCache.set(id, { src, acc: acceptMd, plain });
      return plain;
    }
    function findCountIn(id) {
      const plain = findPlainOfTab(id); if (plain == null) return 0;
      const key = findQuery + "\u0000" + findCase + findWord;
      const c = findCountCache.get(id);
      if (c && c.plain === plain && c.key === key) return c.n;
      const n = findCompute({ plain, pieces: null }, FIND_CAP).length;
      findCountCache.set(id, { plain, key, n });
      return n;
    }
    // the next tab in `dir` (rail display order, wrapping) that has a match; null when none does
    function findNextTab(dir) {
      const ord = findTabOrder(), cur = findActiveTab(), k = ord.indexOf(cur);
      if (k < 0 || !findQuery) return null;
      for (let step = 1; step < ord.length; step++) {
        const id = ord[(k + dir * step + ord.length * step) % ord.length];
        if (findCountIn(id) > 0) return id;
      }
      return null;
    }
    async function findHop(id, dir, tries, selectIt) {
      // a hop is one generation: closing or reopening the bar ends it, so a host switch that never
      // settles (a hung save in onSelect) cannot leave stepping latched off
      const seq = ++findHopSeq;
      findHopping = true;
      let ok = false;
      try { ok = await opts.docTabs.select(id); } catch (_) {}
      if (seq !== findHopSeq) return;
      findHopping = false;
      if (!findOpenState) return;
      if (!ok || findActiveTab() !== id) { findUpdateCount(); return; }   // superseded by another switch
      findTabId = id; findQueryAnchor = 0; findSel0 = null;
      findAnchor = dir > 0 ? 0 : text.length;
      findRecompute(findAnchor);
      if (!findMatches.length) {
        // its source counted a match its page does not show: carry on, at most once round the rail
        const nxt = tries < findTabOrder().length ? findNextTab(dir) : null;
        if (nxt && nxt !== id) { findHop(nxt, dir, tries + 1, selectIt); return; }
        findUpdateCount(); findPaint(); return;
      }
      findCur = dir > 0 ? 0 : findMatches.length - 1;
      findRevealOnRefresh = true;
      findShowCurrent(!!selectIt);   // ⌘G from the page selects the match, as within a tab
    }
    // the text was swapped (a tab switch, or a newer copy of the same tab): offsets taken in
    // another tab mean nothing here
    function findOnTextSwap() {
      const cur = findActiveTab();
      if (cur !== findTabId) { findTabId = cur; findAnchor = 0; findQueryAnchor = 0; findSel0 = null; }
      findRevealOnRefresh = true;
    }
    function findSyncOpts() {
      if (!findEl) return;
      findCaseBtn.classList.toggle("on", findCase); findCaseBtn.setAttribute("aria-pressed", findCase ? "true" : "false");
      findWordBtn.classList.toggle("on", findWord); findWordBtn.setAttribute("aria-pressed", findWord ? "true" : "false");
      if (findTabsBtn) {
        const multi = findTabOrder().length > 1;
        findTabsBtn.hidden = !multi;
        findTabsBtn.classList.toggle("on", findAllTabs); findTabsBtn.setAttribute("aria-pressed", findAllTabs ? "true" : "false");
        const t = findTabsOn() ? "Replace all in this tab" : "Replace all";
        if (findAllBtn) { findAllBtn.title = t + " (" + findKeyLabel("⌘Enter", "Ctrl+Enter") + ")"; findAllBtn.setAttribute("aria-label", t); }
      }
    }
    function findOptsChanged() { findSyncOpts(); findRecompute(findAnchor); findShowCurrent(false); }
    function findSetRepl(on) {
      findShowRepl = !!on && findCanEdit();
      if (!findEl) return;
      findEl.classList.toggle("repl", findShowRepl);
      findToggleBtn.setAttribute("aria-expanded", findShowRepl ? "true" : "false");
      findToggleBtn.hidden = !findCanEdit();
      findEl.classList.toggle("ro", !findCanEdit());
      findPlace();
    }
    function findFieldKey(e, isRepl) {
      if (e.isComposing || e.keyCode === 229) return;   // an IME candidate commit is not "search"
      const mod = FIND_IS_MAC ? e.metaKey : e.ctrlKey;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }
      if (mod && !e.altKey && (e.code === "KeyZ" || e.key === "z" || e.key === "Z") && findJustReplaced) {
        e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (isRepl) { if (mod || e.altKey) findReplaceAll(); else findReplaceOne(); }
        else if (mod && e.altKey) findReplaceAll();
        else findStep(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.altKey && !e.ctrlKey && (e.code === "KeyC" || e.code === "KeyW") && (FIND_IS_MAC ? e.metaKey : !e.metaKey)) {
        e.preventDefault();
        if (e.code === "KeyC") findCase = !findCase; else findWord = !findWord;
        findOptsChanged(); return;
      }
      if (findHotkey(e)) return;
    }

    function findPlace() {
      if (!findEl || !surface.parentNode) return;
      const par = surface.parentNode;
      if (findEl.parentNode !== par || findEl.nextSibling !== surface) {
        const hadFocus = findEl.contains(document.activeElement) ? document.activeElement : null;
        par.insertBefore(findEl, surface);
        if (hadFocus) hadFocus.focus();
      }
      let pad = 0;
      try { const cs = getComputedStyle(par); if (/(auto|scroll)/.test(cs.overflowY)) pad = parseFloat(cs.paddingTop) || 0; } catch (_) {}
      let pinned = -1;
      for (let el = findEl.previousElementSibling; el; el = el.previousElementSibling) {
        let cs; try { cs = getComputedStyle(el); } catch (_) { continue; }
        if (cs.position !== "sticky" || cs.display === "none") continue;
        const b = pad + (parseFloat(cs.top) || 0) + el.getBoundingClientRect().height;
        if (b > pinned) pinned = b;
      }
      if (pinned >= 0) { findEl.style.top = Math.round(pinned - pad) + "px"; findEl.style.setProperty("--mde-find-lift", "0px"); }
      else { findEl.style.top = (-pad) + "px"; findEl.style.setProperty("--mde-find-lift", pad + "px"); }
      // the floating chrome that docks at the stage's top edge must clear the bar
      const h = findOpenState ? Math.round(findEl.getBoundingClientRect().height) : 0;
      const tabsEl = surface.closest && surface.closest(".mde-tabs");
      if (tabsEl) { if (h) tabsEl.style.setProperty("--mde-find-h", h + "px"); else tabsEl.style.removeProperty("--mde-find-h"); }
      if (tocRoot) tocRoot.classList.toggle("find-open", findOpenState);
    }
    function openFind(withRepl) {
      buildFind();
      const focusedIn = findSurfaceFocused(), wasOpen = findOpenState;
      const sel = focusedIn ? (readSel() || [selA, selB]) : [selA, selB];
      if (!wasOpen || focusedIn) findSel0 = sel.slice();
      // prefill from the document's selection — but never while the user is typing in the bar
      // itself (⌘F there re-selects the query; it must not swap it for a stale doc selection)
      if (sel[0] !== sel[1] && (!wasOpen || focusedIn)) {
        const t = findPlainOf(sel[0], sel[1]);
        if (t && t.indexOf("\n") < 0 && t.indexOf("￼") < 0 && t.length <= 300) findQuery = t;
      }
      if (!wasOpen || focusedIn) { findQueryAnchor = sel[0]; findAnchor = sel[0]; }
      findTabId = findActiveTab();
      findHopSeq++; findHopping = false;
      findOpenState = true;
      findEl.classList.add("open");
      findInput.value = findQuery;
      findSetRepl(withRepl ? true : (findOpenState && findShowRepl && withRepl !== false));
      findSyncOpts();   // the tab count may have changed since the bar was built (the "All tabs" toggle)
      findPlace();
      findRecompute(findAnchor);
      findShowCurrent(false);
      const focusIt = () => {
        if (!findOpenState) return;
        const target = (withRepl && findShowRepl && findQuery) ? findReplInput : findInput;
        target.focus({ preventScroll: true }); target.select();
      };
      focusIt();
      // the ⌥/ palette runs an item and THEN refocuses the surface (runPalette → closePalette), so
      // a synchronous focus alone would be stolen back; take it again once that has happened
      setTimeout(focusIt, 0);
      return findMatches.length;
    }
    function closeFind(focusDoc) {
      if (!findOpenState) return;
      findOpenState = false;
      findHopSeq++; findHopping = false;
      findUnpaint();
      if (findEl) findEl.classList.remove("open");
      findPlace();
      if (findEl && findEl.parentNode) findEl.parentNode.removeChild(findEl);   // out of layout AND out of print/export
      if (focusDoc) {
        const m = findMatches[findCur];
        refocus();
        if (m) setCaret(m.from, m.to);
        else if (findSel0) setCaret(findSel0[0], findSel0[1]);
      }
    }
    // after every render: re-find against the new DOM. Coalesced to one pass per frame (a burst
    // of remote ops renders once per op); highlights point at the old, detached leaves until then,
    // which paint nothing, and a frame is shorter than anyone can see.
    let findRaf = 0;
    findRefresh = function () {
      if (!findOpenState || findRaf) return;
      findRaf = requestAnimationFrame(() => {
        findRaf = 0;
        if (!findOpenState || composing) return;
        findRecompute(findAnchor);
        findUpdateCount(); findPaint();
        if (findRevealOnRefresh) { findRevealOnRefresh = false; findReveal(); }
      });
    };
    /* ---- replace ----
       A match is runs of visible text with hidden markers between them. The splice writes the
       replacement where the first run was, deletes the other runs, and keeps every marker — EXCEPT
       the markers of a formatting pair (emphasis, code, style span, link) whose visible text the
       replacement empties out entirely. Those are decided on the PRE-edit parse, because after the
       edit a husk no longer parses as what it was: `**_x_**` with x deleted leaves `**__**`, where
       `__` is plain text inside bold, not an empty italic — a text-level re-parse cannot see it.
       Hidden things that are not a pair's own markers (comment anchors, an inline %%note%%) are
       always kept; the comment GC owns those. */
    function findLineTokens(at) {   // formatting pairs on the line holding `at`: [{s,e,is,ie}], nested ones included
      const ls = lineStart(at);
      let le = text.indexOf("\n", at); if (le < 0) le = text.length;
      const ln = text.slice(ls, le), b = classify(ln, ls, le);
      const mlen = (b.type === "h" || b.type === "bq" || b.type === "task" || b.type === "li" || b.type === "ol") ? b.mlen : 0;
      const out = [];
      (function scan(content, base) {
        for (const t of parseInline(content, base)) {
          let is = null, ie = null;
          if (t.kind === "strong" || t.kind === "em" || t.kind === "del") { is = t.s + t.mark.length; ie = t.e - t.mark.length; }
          else if (t.kind === "code") { is = t.s + 1; ie = t.e - 1; }
          else if (t.kind === "style") { is = t.openEnd; ie = t.closeStart; }
          else if (t.kind === "link") { is = t.s + 1; ie = t.s + 1 + t.ltext.length; }
          if (is == null) continue;
          out.push({ s: t.s, e: t.e, is, ie });
          if (t.kind !== "code" && t.kind !== "link") scan(t.inner, is);
        }
      })(ln.slice(mlen), ls + mlen);
      return out;
    }
    function findSpliceOf(m, R, C) {
      const runs = m.runs, first = runs[0].s;
      const inRuns = (a, b) => { let x = a; for (const r of runs) { if (r.e <= x) continue; if (r.s > x) return false; x = r.e; if (x >= b) return true; } return x >= b; };
      const dead = [];   // pairs left with no visible text
      // judged on the CURRENT text (Replace All works right to left, so a match further right on
      // this line may already have been rewritten; the corpus offsets past it would be stale)
      const vmap = findLineVis(m.from).map;
      for (const t of findLineTokens(m.from)) {
        if (!runs.some(r => r.s < t.ie && r.e > t.is)) continue;             // untouched by this match
        if (R && first >= t.is && first < t.ie) continue;                     // the replacement lands inside it
        if (vmap.every(o => o < t.is || o >= t.ie || inRuns(o, o + 1))) dead.push(t);
      }
      let A = m.from, B = m.to;
      for (const t of dead) { A = Math.min(A, t.s); B = Math.max(B, t.e); }
      const inDeadMark = i => dead.some(t => (i >= t.s && i < t.is) || (i >= t.ie && i < t.e));
      let ins = "", ri = 0;
      for (let i = A; i < B; i++) {
        if (i === first) ins += R;
        while (ri < runs.length && runs[ri].e <= i) ri++;
        const inRun = ri < runs.length && i >= runs[ri].s && i < runs[ri].e;
        if (inRun || inDeadMark(i)) continue;
        ins += text[i];
      }
      return { at: A, del: B - A, ins };
    }
    // The visible text of the line holding `at`, char by char with source offsets — the same
    // semantics as findCorpus (hidden markers contribute nothing, chips/images are one U+FFFC),
    // but from the SOURCE, so it can judge a candidate edit before anything is rendered.
    function findLineVis(at) {
      const ls = lineStart(at);
      let le = text.indexOf("\n", at); if (le < 0) le = text.length;
      const ln = text.slice(ls, le), b = classify(ln, ls, le);
      let vis = ""; const map = [];
      const push = (str, s0) => { for (let k = 0; k < str.length; k++) { vis += str[k]; map.push(s0 + k); } };
      if (b.type !== "hr" && b.type !== "meta" && b.type !== "blank") {
        const mlen = (b.type === "h" || b.type === "bq" || b.type === "task" || b.type === "li" || b.type === "ol") ? b.mlen : 0;
        (function walk(content, base) {
          for (const t of parseInline(content, base)) {
            if (t.kind === "text") {   // 1.25.2: a hidden orphan style marker is not visible text
              let p = 0; STY_G_RE.lastIndex = 0;
              for (let m; (m = STY_G_RE.exec(t.text));) { push(t.text.slice(p, m.index), t.s + p); p = m.index + m[0].length; }
              push(t.text.slice(p), t.s + p);
            }
            else if (t.kind === "strong" || t.kind === "em" || t.kind === "del") walk(t.inner, t.s + t.mark.length);
            else if (t.kind === "code") push(t.inner, t.s + 1);
            else if (t.kind === "style") walk(t.inner, t.openEnd);
            else if (t.kind === "link") push(t.ltext, t.s + 1);
            else if (t.kind === "chip" || t.kind === "img") { vis += "\uFFFC"; map.push(t.s); }
          }
        })(ln.slice(mlen), ls + mlen);
      }
      return { vis, map, type: b.type + (b.lvl || "") };
    }
    const FIND_MERGE_MARKS = ["**", "__", "~~", "*", "_", "`"];
    // Apply ONE match's splice to `text`, then PROVE it: the line's visible text must be exactly
    // the old visible text with the match swapped for R, and the line must keep its block type.
    // The parser has no escapes, so a deletion can butt two pairs together (`*a* b *c*` minus
    // " b " is `*a**c*`, one italic with a raw `**` inside) and a replacement can carry markdown
    // that re-pairs or re-blocks (`*`, `# `, `- `). Adjacent identical pairs are merged (`*ac*`,
    // which looks exactly like the two italics did); anything else is rolled back and the match
    // is SKIPPED — never written half-right. Returns the applied splice(s), or null if skipped.
    function findApplyOne(m, R, C) {
      // a match that touches suggestion syntax, or sits inside a pending deletion, is skipped: the
      // replacement would land inside a deletion and vanish on accept
      if (/@\{\/?(?:ins|del):/.test(text.slice(m.from, m.to)) ||
          getSugModel().segs.some(sg => sg.kind === "del" && m.from < sg.cs && m.to > sg.oe)) return null;
      const before = findLineVis(m.from);
      const i0 = before.map.indexOf(m.from), i1 = before.map.indexOf(m.to - 1) + 1;
      if (i0 < 0 || i1 <= 0) return null;
      const expect = before.vis.slice(0, i0) + R + before.vis.slice(i1);
      const husks = () => findLineTokens(m.from).filter(t => t.is === t.ie).length;   // empty pairs on the line
      const husks0 = husks();
      const sp = findSpliceOf(m, R, C);
      const saved = text;
      text = text.slice(0, sp.at) + sp.ins + text.slice(sp.at + sp.del);
      // the same visible text, the same block type, and no NEW invisible empty pair (`****`)
      const ok = () => { const a = findLineVis(sp.at); return a.vis === expect && a.type === before.type && husks() <= husks0; };
      if (ok()) return [sp];
      for (let J = sp.at; J <= sp.at + sp.ins.length; J++) {
        for (const mk of FIND_MERGE_MARKS) {
          const L = mk.length;
          if (J - L < 0 || text.slice(J - L, J) !== mk || text.slice(J, J + L) !== mk) continue;
          const t2 = text;
          text = text.slice(0, J - L) + text.slice(J + L);
          if (ok()) return [sp, { at: J - L, del: 2 * L, ins: "" }];
          text = t2;
        }
      }
      text = saved;
      return null;
    }
    // Change listeners get the splice list, so a collab binding can write the whole replace as
    // ONE transaction (one update for peers, one undo item) instead of diffing N times.
    function fireChangeListeners(info) {
      if (remoteApplying) return;
      for (let i = 0; i < changeListeners.length; i++) { try { changeListeners[i](info); } catch (_) {} }
    }
    let findSkipped = 0;
    // Replace `ms` (matches of the CURRENT text) with R as ONE undo step. Returns the rebased
    // position of `track`; findSkipped holds how many matches were refused (see findApplyOne).
    function findSplice(ms, R, track) {
      const C = findCorpusCache || findCorpus();
      // one line in, one line out (a newline would re-block the line it lands in), and never a
      // comment anchor or directive (the same stripping paste does)
      R = stripSugSyntax(stripCmtSyntax(String(R))).replace(/\r\n?|\n/g, " ");
      findSkipped = 0;
      const order = ms.slice().sort((x, y) => y.from - x.from);   // right to left: earlier offsets stay valid
      const before = text, done = [];
      let pos = track;
      for (const m of order) {
        if (m.findOnly) { findSkipped++; continue; }
        const sps = findApplyOne(m, R, C);
        if (!sps) { findSkipped++; continue; }
        for (const sp of sps) { done.push(sp); pos = rebasePos(pos, sp.at, sp.del, sp.ins.length); }
      }
      if (!done.length) return track;
      // `text` already holds the result; rewind to snapshot the pre-edit state as the undo entry
      const after = text; text = before;
      fireBeforeDiscreteOp();
      snapshot("find"); lastType = null;
      pendInline = null;
      text = after;
      render();
      fireChangeListeners({ splices: done, before });
      _hostOnInput();
      fireBeforeDiscreteOp();
      return Math.max(0, Math.min(pos, text.length));
    }
    function findPlaceCaret(pos) {
      if (findSurfaceFocused()) setCaret(pos);
      else { selA = selB = pos; applyReveal(); notifyCaret(); }
    }
    let findJustReplaced = false;   // ⌘Z in a field right after a replace undoes the DOCUMENT
    function findReplaceOne(R) {
      if (!findCanEdit()) return 0;
      if (R == null) R = findReplInput ? findReplInput.value : "";
      findRecompute(findAnchor);
      const m = findMatches[findCur]; if (!m) { findUpdateCount(); return 0; }
      const endAt = findSplice([m], R, m.to);
      const n = findSkipped ? 0 : 1;
      if (!n) toast("Can’t replace this one without changing its formatting");
      const next = n ? endAt : m.to;   // skipped: step past it rather than stalling on it
      findAnchor = next;
      findRecompute(next);
      if (n) findPlaceCaret(endAt);
      findJustReplaced = !!n;
      findShowCurrent(false);
      return n;
    }
    function findReplaceAll(R) {
      if (!findCanEdit()) return 0;
      if (R == null) R = findReplInput ? findReplInput.value : "";
      const ms = findCompute(findCorpusCache = findCorpus(), Infinity);   // no cap: "all" means all
      if (!ms.length) { findRecompute(findAnchor); findUpdateCount(); return 0; }
      const at = findSplice(ms, R, selA);
      const n = ms.length - findSkipped;
      findAnchor = at;
      findRecompute(at);
      if (n) findPlaceCaret(at);
      findJustReplaced = n > 0;
      findShowCurrent(false);
      toast(!findSkipped ? (n === 1 ? "Replaced 1 match" : "Replaced " + n + " matches")
                         : "Replaced " + n + " of " + ms.length + " — " + findSkipped + " would have changed formatting");
      return n;
    }
    /* ---- keys. Mac: ⌘F find, ⌥⌘F replace, ⌘G / ⇧⌘G next/prev. Elsewhere: Ctrl+F, Ctrl+H,
       Ctrl+G / Shift+Ctrl+G, F3 / Shift+F3. ⌘H is never taken on a Mac (it hides the app), and
       Ctrl+F on a Mac is left to the text system (emacs forward-char). Returns true if handled. */
    function findHotkey(e) {
      const mod = FIND_IS_MAC ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey);
      const k = e.code || "";
      if (mod && !e.shiftKey && (k === "KeyF" || e.key === "f" || e.key === "F")) {
        e.preventDefault(); openFind(e.altKey ? true : undefined); return true;
      }
      if (!FIND_IS_MAC && mod && !e.altKey && !e.shiftKey && (k === "KeyH" || e.key === "h" || e.key === "H")) {
        e.preventDefault(); openFind(true); return true;
      }
      const g = mod && !e.altKey && (k === "KeyG" || e.key === "g" || e.key === "G");
      const f3 = !FIND_IS_MAC && e.key === "F3" && !e.ctrlKey && !e.metaKey && !e.altKey;
      if ((g || f3) && (findOpenState || findQuery)) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); return true; }
      return false;
    }
    // this editor's bar is open but focus is somewhere else on the page (a sidebar, the body):
    // ⌘F still belongs to it rather than to the browser. Bubble phase + defaultPrevented, so
    // another editor's surface (or its own field) that already handled the key wins.
    document.addEventListener("keydown", e => {
      if (!findOpenState || e.defaultPrevented) return;
      if (findEl && findEl.contains(e.target)) return;
      findHotkey(e);
    });
    window.addEventListener("resize", () => { if (findOpenState) findPlace(); });

    /* A small whitelisted command API so a HOST TOOLBAR can run the essential
       editing actions (the same internals the palette drives). Keeps formatting
       logic in one place; the host just paints buttons and calls ed.cmd("bold"). */
    function cmd(name) {
      if (sugPreview && !/^(find|findnext|findprev|closefind)$/.test(name)) return;

      if (findOpenState && findEl && findEl.contains(document.activeElement) &&
          !/^(find|replace|findnext|findprev|closefind|undo|redo)$/.test(name)) return;
      switch (name) {
        case "bold":    return toggleInline("b");
        case "italic":  return toggleInline("em");
        case "strike":  return toggleInline("del");
        case "code":    return toggleInline("code");
        case "underline": return toggleUnderline();
        case "image":   return pickImage();
        case "docstyle":return openDocStyles();
        case "appearance":return openAppearance();
        case "themes":  return openThemes();
        case "unwrap":  return unwrapParagraphs();
        case "h1":      return setHeading(1);
        case "h2":      return setHeading(2);
        case "h3":      return setHeading(3);
        case "bullets": return togglePrefix(/^(\s*)[-*+]\s+(?!\s*\[(?: |x|X)\]\s)/, "- ");
        case "numbers": return togglePrefix(/^(\s*)\d+\.\s+/, "1. ");
        case "restartnumbering": return restartOrderedList();
        case "continuenumbering": return continueOrderedList();
        case "task":    return togglePrefix(/^(\s*)[-*+]\s+\[(?: |x|X)\]\s+/, "- [ ] ");
        case "quote":   return togglePrefix(/^(\s*)>\s?/, "> ");
        case "alignleft":   return setParaFmt({ a: "" });
        case "aligncenter": return setParaFmt({ a: "c" });
        case "alignright":  return setParaFmt({ a: "r" });
        case "justify":     return setParaFmt({ a: "j" });
        case "indentnone":    return setParaFmt({ f: 0, h: 0 });
        case "indentfirst":   { const f = curParaFmt(); return setParaFmt({ f: f.h || f.f || 1, h: 0 }); }
        case "indenthanging": { const f = curParaFmt(); return setParaFmt({ h: f.h || f.f || 1, f: 0 }); }
        case "indent":  return indentCmd(1);
        case "outdent": return indentCmd(-1);
        case "link":    return insertLink();
        case "rule":    return insertRule();
        case "note": case "question": return setCallout(name);
        case "table":   { const s = readSel() || [selA, selB]; return openGrid(s[0], s[1]); }
        case "clearfmt":return clearFormatting();
        case "acceptmd":return setAcceptMarkdown(!acceptMd);

        case "find":      return openFind();
        case "replace":   return openFind(true);
        case "findnext":  return findStep(1);
        case "findprev":  return findStep(-1);
        case "closefind": return closeFind(true);
        case "undo":    return doUndo();
        case "redo":    return doRedo();
      }
    }

    return {
      setText(v) { dismiss(); closeComposer(); if (sugPreview) exitSugPreview(true); text = (v == null ? "" : String(v)).replace(/\r\n?/g, "\n"); undo = []; redo = []; lastType = null; pendInline = null; cellPend = null; selA = selB = 0; if (findOpenState) findOnTextSwap(); render(); notifyReseed(); },
      getText() { return text; },
      focus() { refocus(); },
      caretToEnd() { setCaret(text.length); },
      dismiss,

      getClean(opts) { const o = opts || {}; const a = (o.selection && selA !== selB) ? selA : 0, b = (o.selection && selA !== selB) ? selB : text.length; const md = text.slice(a, b); return o.html ? rangeToHtml(md) : rangeToPlain(md, a); },

      getPortable(opts) { const o = opts || {}, sel = !!(o.selection && selA !== selB); return toPortableMarkdown(sel ? text.slice(selA, selB) : text, sel ? selA : 0); },

      openPalette, applyStyle, clearStyle, clearFormatting, toggleUnderline,

      setTheme, getTheme, toggleTheme, openThemes, listThemes: () => themeList().map(t => ({ id: t[0], name: t[1], mode: t[2] })),
      // the toolbar's pro mode (a per-person preference, with the Appearance ones)
      setProMode(on) { setUserPrefs({ pro: on ? true : null }); }, getProMode: () => !!getUserPrefs().pro,
      // zoom — a pure view scale (0.5–2), persisted per user.
      setZoom, getZoom,
      // document styles — the hidden %%doc:…%% line (fonts, colors, heading/table looks).
      openDocStyles, setDocStyle, getDocStyle,
      // Appearance — the READER's defaults (page colour per mode, font, size, spacing, width).
      // Per person, never written into the document; see UPREF_KEY.
      unwrapParagraphs,
      // release what this editor registered on shared state (the Appearance store, <html> observer,
      // body-mounted Appearance sheet + code-copy button). Call it when a host unmounts the editor.
      destroy() { while (apTeardown.length) { try { apTeardown.pop()(); } catch (_) {} } },
      openAppearance, closeAppearance, getUserPrefs, setUserPrefs: p => setUserPrefs(p, "user"),
      replaceUserPrefs: p => replaceUserPrefs(p, "host"),
      // document themes — named bundles of the %%doc: keys (see DOC_THEMES). Exposed so a host
      // can offer its own picker, and so the test harness can assert a preset end to end.
      applyDocTheme, getDocTheme: currentDocTheme, listDocThemes: () => DOC_THEMES.map(t => ({ id: t.id, name: t.name, sub: t.sub })),
      // document box — column width (%%doc:w%%) + ruler margins (%%doc:ml/mr%%). setDocBox clamps
      // before writing, which matters: safeNum REJECTS an out-of-range value rather than clamping,
      // so an unclamped 40 would be dropped and read back as "no margin" — a control that looks
      // broken instead of limited. Ruler visibility is a per-browser preference, not a doc property.
      setDocBox: props => setDocStyle(clampDocBox(props || {})),
      getDocBox: () => ({ w: docSpec.w == null ? null : docSpec.w, ml: docSpec.ml == null ? null : docSpec.ml, mr: docSpec.mr == null ? null : docSpec.mr }),
      setRulerVisible, isRulerVisible,
      // images — insert programmatically (src is sanitized; relative paths allowed).
      insertImage: insertImageSrc,

      toggleTOC, openTOC, closeTOC, isTOCOpen, refreshTOC,
      /* ---- outline (H1/H2) for a host-rendered sidebar, e.g. the merged Tabs+Headings rail ----
         getOutline() → [{level,title}] · onOutlineChange(cb)/onActiveHeadingChange(cb) → unsubscribe
         · gotoHeading(idx) scroll-to. Works with the TOC panel off (opts.toc:false). */
      getOutline() { headings = collectHeadings(); return headings.map(h => ({ level: h.level, title: h.title })); },
      onOutlineChange(cb) { if (typeof cb !== "function") return function () {}; outlineListeners.push(cb); wireHeadingReflow(); headings = collectHeadings(); outlineHash = ""; return function () { const i = outlineListeners.indexOf(cb); if (i >= 0) outlineListeners.splice(i, 1); }; },
      onActiveHeadingChange(cb) { if (typeof cb !== "function") return function () {}; activeHeadingListeners.push(cb); wireHeadingReflow(); return function () { const i = activeHeadingListeners.indexOf(cb); if (i >= 0) activeHeadingListeners.splice(i, 1); }; },
      gotoHeading(idx) { gotoHeading(idx | 0); },
      // Scroll to the first heading (any level) whose slug matches — the target of an "@" heading
      // chip (MarkdownEditor.headingsOf / headingSlug). Returns false when no heading has it.
      gotoHeadingSlug(slug) { return gotoSlug(slug); },
      // Redraw every "@" heading / tab chip's face (2026-12-12) — makeTabs calls it when a tab's
      // title or icon changes, which changes no text. Cheap: it touches only those chips.
      refreshChips() { refreshDrefChips(); },
      // Fade the floating TOC button + word-count pill out of the way (e.g. while a host
      // overlay/drawer covers the editor) — they live on body-mounted roots the host can't reach.
      setTocButtonHidden(b) { if (tocRoot) tocRoot.classList.toggle("rail-open", !!b); if (wcRoot) wcRoot.classList.toggle("rail-open", !!b); },

      openWordCount, wordCount: wcCounts,
      // 1.26.0: the caret's H1 section, {title, limit, words, chars, charsNoSpaces}, or null (a
      // selection, a caret above the first H1, no H1). What the bar shows; for hosts and tests.
      sectionWordCount: () => { const sec = wcSection(); return sec ? Object.assign({ title: sec.title, limit: sec.limit }, wcSectionCounts(sec)) : null; },
      setWordCountVisible(v) { wcVisible = !!v; wcSaveVisible(wcVisible); updateWordCount(); },
      // Whitelisted editing commands for a host toolbar (bold/italic/headings/lists/link/table/
      // undo/redo/…). The same internals the command palette uses.
      cmd,
      /* Find & replace (v1.10.0). find(query, {matchCase, wholeWord, replace}) opens the bar with
         that query and returns the match count; replace/replaceAll return how many were replaced
         (0 on a read-only editor). getFindState().matches are SOURCE offsets {from, to}. */
      find(query, o) {
        o = o || {};
        if (typeof o.matchCase === "boolean") findCase = o.matchCase;
        if (typeof o.wholeWord === "boolean") findWord = o.wholeWord;
        openFind(!!o.replace);
        if (query != null) { findQuery = String(query); findInput.value = findQuery; findSyncOpts(); findRecompute(findQueryAnchor); findShowCurrent(false); }
        return findMatches.length;
      },
      findNext() { return findStep(1); },
      findPrev() { return findStep(-1); },
      replace(r) { if (!findOpenState) return 0; return findReplaceOne(r == null ? "" : String(r)); },
      replaceAll(r) { if (!findOpenState) return 0; return findReplaceAll(r == null ? "" : String(r)); },
      closeFind() { closeFind(false); },
      getFindState() {
        return { open: findOpenState, query: findQuery, matchCase: findCase, wholeWord: findWord, replaceShown: findShowRepl,
                 count: findMatches.length, current: findCur, matches: findMatches.map(m => ({ from: m.from, to: m.to })) };
      },
      // Markdown demotion — per-user "accept markdown" toggle (persisted). On (default): marks
      // (emphasis + heading/quote prefixes) never render — Word feel; off: raw marks stay
      // visible (classic). A host settings UI can drive these.
      getAcceptMarkdown, setAcceptMarkdown,
      toggleAcceptMarkdown() { setAcceptMarkdown(!acceptMd); },

      onChange(cb) { if (typeof cb !== "function") return function () {}; changeListeners.push(cb); return function () { const i = changeListeners.indexOf(cb); if (i >= 0) changeListeners.splice(i, 1); }; },
      onCaret(cb) { if (typeof cb !== "function") return function () {}; caretListeners.push(cb); return function () { const i = caretListeners.indexOf(cb); if (i >= 0) caretListeners.splice(i, 1); }; },
      onReseed(cb) { if (typeof cb !== "function") return function () {}; reseedListeners.push(cb); return function () { const i = reseedListeners.indexOf(cb); if (i >= 0) reseedListeners.splice(i, 1); }; },
      applyRemote, applyRemoteBatch, setRemoteCarets,
      setUndoHandler(u, r) { extUndo = (typeof u === "function") ? u : null; extRedo = (typeof r === "function") ? r : null; },
      getSelection() { return [selA, selB]; },
      // 2.0.0: what the caret would type, or what the whole selection shares: { b, em, del, code, u, h, li,
      // ol, bq, task, st: { c, bg, f, sz, u } } — for a host's own toolbar (a format can be armed with no text yet)
      getFormats() { return caretFormats(); },
      // place the selection programmatically (source offsets) — host toolbars & tests
      setSelection(a, b) { setCaret(Math.max(0, Math.min(a | 0, text.length)), b == null ? null : Math.max(0, Math.min(b | 0, text.length))); },
      // 1.28.0, for the rail's tab search: a source's searchable text (Find's own rules), the first
      // visible occurrence of a query in THIS text ([from, to] source offsets, or null), and a
      // scroll that brings a source offset into view below the toolbar and any Find bar
      plainOf(src) { return findSrcPlain(src == null ? text : src); },
      firstMatch(q) {
        q = String(q || "").replace(/[\n\r\uFFFC]/g, ""); if (!q) return null;
        const C = findCorpus(), m = new RegExp(findEscRe(q), "iu").exec(C.plain); if (!m) return null;
        const runs = findRunsFor(C, m.index, m.index + m[0].length);
        return runs.length ? [runs[0].s, runs[runs.length - 1].e] : null;
      },
      revealAt(a) { revealAt(Math.max(0, Math.min(a | 0, text.length))); },
      // formats active at the caret/selection: {b, em, del, code, u, h, li, ol, task, bq}
      getFormats() { return caretFormats(); },
      /* ---- side comments + emoji reactions (opts.comments) ----
         getComments() → { comments:[{id,state,authorId,authorName,ts,body,from,to,quote}],
                           reactions:[{id,emoji,users:[{id,name,ts}],from,to}] } (offsets volatile)
         addComment(a,b,body) · resolveComment(id) · reopenComment(id) · deleteComment(id)
         toggleReaction(a,b,emoji) — a,b a source range OR (id,null,emoji) an existing anchor
         focusComment(id) · setCommentsCollapsed(v) · onCommentsChange(cb) → unsubscribe
         setUser({id,name,color}) — update the authoring identity after construction */
      getComments: apiGetComments,
      addComment(a, b, body) { return addCommentOp(a, b, body); },
      resolveComment(id) { return setCommentState(id, "r"); },
      reopenComment(id) { return setCommentState(id, "o"); },
      deleteComment(id) { return deleteCommentOp(id); },
      toggleReaction(a, b, emoji) { return toggleReactionOp(a, b, emoji); },
      focusComment(id) { return commentsEnabled ? focusComment(id) : false; },
      setCommentsCollapsed(v) { if (commentsEnabled) setCommentsCollapsed(v); },
      onCommentsChange(cb) { if (typeof cb !== "function") return function () {}; commentListeners.push(cb); return function () { const i = commentListeners.indexOf(cb); if (i >= 0) commentListeners.splice(i, 1); }; },
      // a collab binding maps this to Y.UndoManager.stopCapturing() so quick discrete comment ops stay separate undos
      onBeforeDiscreteOp(cb) { if (typeof cb !== "function") return function () {}; discreteOpListeners.push(cb); return function () { const i = discreteOpListeners.indexOf(cb); if (i >= 0) discreteOpListeners.splice(i, 1); }; },
      setUser(u) { cmtUser = normCmtUser(u); },
      /* ---- suggested edits (1.16.0) ----
         getSuggestions() → [{id, del:[text], ins:[text], authorId, authorName, ts, note, from, to}]
         acceptSuggestion(id?) / rejectSuggestion(id?) — the caret's when no id · acceptAll() / rejectAll()
         → how many · setSuggesting(bool) / isSuggesting() · preview("accept"|"reject"|null) */
      getSuggestions() { return sugList(text).map(x => ({ id: x.id, del: x.del.map(g => text.slice(g.oe, g.cs)), ins: x.ins.map(g => text.slice(g.oe, g.cs)), authorId: x.authorId, authorName: x.authorName, ts: x.ts, note: x.note, from: x.from, to: x.to })); },
      acceptSuggestion(id) { return acceptSuggestion(id); },
      rejectSuggestion(id) { return rejectSuggestion(id); },
      acceptAll() { return sugResolveOp("accept", null); },
      rejectAll() { return sugResolveOp("reject", null); },
      setSuggesting(v) { return setSuggesting(v); },
      isSuggesting() { return suggestingOn(); },
      preview(mode) { if (mode === "accept" || mode === "reject") enterSugPreview(mode); else exitSugPreview(); return sugPreview; },
      setWordCountMode(m) { setWcMode(m); return wcMode; },
    };
  }

  /* ======================================================================
     MarkdownTabs — a project-agnostic tabbed-document wrapper around makeEditor.
     One editor surface; switching a tab swaps the markdown in/out. Tab IDS ARE
     OPAQUE STRINGS supplied by the host — this widget holds NO identity, sync, or
     persistence logic (the host owns those via the hooks below). Styled by
     --mde-tab-* tokens.

     LAYOUT: tabs are a COLLAPSIBLE LEFT RAIL (panel icon toggles it; state persists
     in localStorage `mde-tabs-collapsed`), separated from the editor by a hairline.
     The ACTIVE tab's headings (its outline) nest under its row; a twisty on that row
     folds them away (one preference for the rail, localStorage `mde-tab-outline-collapsed`;
     ← / → on a focused active row do the same). Opt out of the merged outline entirely
     with outline:false.

       makeTabs(container, {
         tabs:[{id,title,emoji?,dim?,deletable?}], activeId?, people?, emptyLabel?,
         railTitle?,       // sidebar header label (default "Tabs")
         exportName?,      // string | () => string — download name for "Export portable markdown" (default: the active tab's title)
         atCommands?,      // forwarded to makeEditor (host @ commands, e.g. @buddy)
         toc?, tocButton?, // forwarded to makeEditor (TOC panel + floating button)
         tabMenu?,         // set false to hide the per-tab ⋮ options menu
         loadTab(id) -> markdown (string|Promise),   // REQUIRED to show content
         onTabInput(id),   // content changed — host debounces + saves getText()
         onTabSave(id),    // Cmd/Ctrl-S — host flushes
         onSelect(prevId,nextId),  // before switching — host flushes prev
         onRename(id,title),       // inline rename committed
         onAddTab() -> {id,title,emoji?} | Promise | null,  // host creates the tab
         onReorder(orderedIds),    // drag-reorder committed — ids in their new order
         onDelete(id) -> bool|Promise,   // host deletes; return false to veto removal
         confirmDelete(tab) -> bool|Promise,  // 1.23.4: host words the Delete confirm; true goes on (else the engine's own confirm)
         // Delete shows per-tab only when onDelete is set AND tab.deletable !== false
         // (default shown). onAddTab/onDuplicate results may carry deletable too.
         onDuplicate(id) -> {id,title?,emoji?} | Promise,  // host clones; a NEW id is required
         onSetEmoji(id, emoji),    // emoji chosen ("" clears it) — host persists
         linkForTab(id) -> url (string|Promise),   // override the "Copy link" target
         tabText(id) -> markdown | null,   // optional, sync, no side effects: any tab's current text
                                           // the host holds, so "@" lists every tab's headings
         rememberPlace?,   // 1.27.0: each tab's scroll + selection come back (default on); a string keys its sessionStorage copy, false = off
       })
     Tab IDS ARE STABLE, OPAQUE SLUGS owned by the host: reorder/rename/emoji never
     change them — only onAddTab / onDuplicate mint new ones. The kebab (⋮) menu shows
     only the actions whose hooks are supplied (Copy link is always available).
     Instance: setTabs(list,selectId?) · addTab(t,select?) · renameTab(id,title) ·
       setEmoji(id,emoji) · getTabs() · selectTab(id) · getActiveId() · getText() ·
       setText(v) · getEditor() · focus() · setOutlineCollapsed(v) · getOutlineCollapsed()
     ====================================================================== */
  function makeTabs(container, opts) {
    opts = opts || {};
    const loadTab = opts.loadTab || function () { return ""; };

    const seenText = Object.create(null);
    const tabsState = [];       // [{ id, title, emoji, dim }] — id is the host's stable slug
    let activeId = null, loading = false, renaming = null, renameCommit = null;
    const tabMenuEnabled = opts.tabMenu !== false;
    // Merged Tabs+Headings rail: the active tab's outline nests under it, and the editor's
    // right-docked TOC panel is turned OFF (its logic is reused via ed.onOutlineChange). Opt out
    // with outline:false to keep the legacy floating TOC panel (bare-editor hosts are unaffected).
    const outlineEnabled = opts.outline !== false;
    const OUTLINE_TWIST = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';

    function loadOutlineCollapsed() { try { return localStorage.getItem("mde-tab-outline-collapsed") === "1"; } catch (_) { return false; } }
    let outlineCollapsed = outlineEnabled && loadOutlineCollapsed();
    function setOutlineCollapsed(v) {
      if (!outlineEnabled) return;
      // renderRail() rebuilds every row; a rename in progress would lose its label (and its blur
      // commit) mid-edit and leave `renaming` stuck — so the fold simply waits until the rename ends
      if (renaming) return;
      outlineCollapsed = !!v;
      try { localStorage.setItem("mde-tab-outline-collapsed", outlineCollapsed ? "1" : "0"); } catch (_) {}
      renderRail();
    }

    const TABS_PANEL_ICON = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/></svg>';
    const TABS_PLUS_ICON  = '<svg viewBox="0 0 24 24"><path d="M12 5.5v13M5.5 12h13"/></svg>';
    // 1.28.0: Lucide search / list-filter / x / check (ISC, lucide.dev), same 24px grid and stroke
    const TABS_SEARCH_ICON = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.9-3.9"/></svg>';
    const TABS_SORT_ICON   = '<svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/></svg>';
    const TABS_X_ICON      = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    const TABS_CHECK_ICON  = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
    const TAB_KEBAB_ICON  = '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>';
    const MENU_ICONS = {
      rename:    '<svg viewBox="0 0 24 24"><path d="M4 20.5h4l9.5-9.5a2.1 2.1 0 0 0-3-3L5 17.5v3z"/><path d="M13 7l3 3"/></svg>',
      emoji:     '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.7 14.3a4 4 0 0 0 6.6 0M9 9.8h.01M15 9.8h.01"/></svg>',
      duplicate: '<svg viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M5.5 15.5H5A1.5 1.5 0 0 1 3.5 14V5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5"/></svg>',
      link:      '<svg viewBox="0 0 24 24"><path d="M9.5 14.5l5-5"/><path d="M8 11 6 13a3.6 3.6 0 0 0 5 5l2-2"/><path d="M16 13l2-2a3.6 3.6 0 0 0-5-5l-2 2"/></svg>',
      trash:     '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M6.6 7l.8 12.4a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.4 7"/></svg>',
    };

    const TAB_ICON_PREFIX = "lucide:";
    const TAB_ICONS = {
      __proto__: null,
      "file-text": '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
      "file-pen": '<path d="M12.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v9.34"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10.378 12.622a1 1 0 0 1 3 3.003L8.36 20.637a2 2 0 0 1-.854.506l-2.867.837a.5.5 0 0 1-.62-.62l.836-2.869a2 2 0 0 1 .506-.853z"/>',
      "notebook-pen": '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
      "notebook": '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M16 2v20"/>',
      "notebook-text": '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9.5 8h5"/><path d="M9.5 12H16"/><path d="M9.5 16H14"/>',
      "pen-line": '<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
      "pen-tool": '<path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z"/><path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18"/><path d="m2.3 2.3 7.286 7.286"/><circle cx="11" cy="11" r="2"/>',
      "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
      "pencil-line": '<path d="M13 21h8"/><path d="m15 5 4 4"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
      "feather": '<path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9"/>',
      "signature": '<path d="m21 17-2.156-1.868A.5.5 0 0 0 18 15.5v.5a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1c0-2.545-3.991-3.97-8.5-4a1 1 0 0 0 0 5c4.153 0 4.745-11.295 5.708-13.5a2.5 2.5 0 1 1 3.31 3.284"/><path d="M3 21h18"/>',
      "sticky-note": '<path d="M21 9a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2z"/><path d="M15 3v5a1 1 0 0 0 1 1h5"/>',
      "scroll-text": '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
      "book-open": '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
      "book-open-text": '<path d="M12 7v14"/><path d="M16 12h2"/><path d="M16 8h2"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/><path d="M6 12h2"/><path d="M6 8h2"/>',
      "book": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
      "book-marked": '<path d="M10 2v8l3-3 3 3V2"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
      "book-text": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="M8 11h8"/><path d="M8 7h6"/>',
      "library": '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
      "library-big": '<rect width="8" height="18" x="3" y="3" rx="1"/><path d="M7 3v18"/><path d="M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z"/>',
      "bookmark": '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>',
      "type": '<path d="M12 4v16"/><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"/><path d="M9 20h6"/>',
      "heading": '<path d="M6 12h12"/><path d="M6 20V4"/><path d="M18 20V4"/>',
      "pilcrow": '<path d="M13 4v16"/><path d="M17 4v16"/><path d="M19 4H9.5a4.5 4.5 0 0 0 0 9H13"/>',
      "quote": '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
      "text-quote": '<path d="M17 5H3"/><path d="M21 12H8"/><path d="M21 19H8"/><path d="M3 12v7"/>',
      "languages": '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
      "spell-check": '<path d="m6 16 6-12 6 12"/><path d="M8 12h8"/><path d="m16 20 2 2 4-4"/>',
      "whole-word": '<circle cx="7" cy="12" r="3"/><path d="M10 9v6"/><circle cx="17" cy="12" r="3"/><path d="M14 7v8"/><path d="M22 17v1c0 .5-.5 1-1 1H3c-.5 0-1-.5-1-1v-1"/>',
      "a-large-small": '<path d="m15 16 2.536-7.328a1.02 1.02 1 0 1 1.928 0L22 16"/><path d="M15.697 14h5.606"/><path d="m2 16 4.039-9.69a.5.5 0 0 1 .923 0L11 16"/><path d="M3.304 13h6.392"/>',
      "highlighter": '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
      "eraser": '<path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21"/><path d="m5.082 11.09 8.828 8.828"/>',
      "scissors": '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
      "paperclip": '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>',
      "link": '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
      "list": '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
      "list-checks": '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
      "list-todo": '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><rect x="3" y="4" width="6" height="6" rx="1"/>',
      "list-ordered": '<path d="M11 5h10"/><path d="M11 12h10"/><path d="M11 19h10"/><path d="M4 4h1v5"/><path d="M4 9h2"/><path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"/>',
      "list-tree": '<path d="M8 5h13"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="M3 10a2 2 0 0 0 2 2h3"/><path d="M3 5v12a2 2 0 0 0 2 2h3"/>',
      "clipboard-list": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
      "clipboard-check": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
      "clipboard": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
      "table": '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
      "table-2": '<path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18"/>',
      "layout-grid": '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
      "layout-list": '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/><path d="M14 4h7"/><path d="M14 9h7"/><path d="M14 15h7"/><path d="M14 20h7"/>',
      "kanban": '<path d="M5 3v14"/><path d="M12 3v8"/><path d="M19 3v18"/>',
      "columns-3": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/>',
      "rows-3": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M21 9H3"/><path d="M21 15H3"/>',
      "network": '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
      "git-branch": '<path d="M15 6a9 9 0 0 0-9 9V3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>',
      "workflow": '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
      "route": '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
      "milestone": '<path d="M12 13v8"/><path d="M12 3v3"/><path d="M18.172 6a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"/>',
      "hourglass": '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
      "calendar": '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
      "calendar-days": '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/><path d="M16 18h.01"/>',
      "calendar-check": '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/>',
      "calendar-clock": '<path d="M16 14v2.2l1.6 1"/><path d="M16 2v4"/><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M3 10h5"/><path d="M8 2v4"/><circle cx="16" cy="16" r="6"/>',
      "calendar-range": '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M3 10h18"/><path d="M8 2v4"/><path d="M17 14h-6"/><path d="M13 18H7"/><path d="M7 14h.01"/><path d="M17 18h.01"/>',
      "calendar-heart": '<path d="M12.127 22H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5.125"/><path d="M14.62 18.8A2.25 2.25 0 1 1 18 15.836a2.25 2.25 0 1 1 3.38 2.966l-2.626 2.856a.998.998 0 0 1-1.507 0z"/><path d="M16 2v4"/><path d="M3 10h18"/><path d="M8 2v4"/>',
      "clock": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
      "clock-3": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6h4"/>',
      "alarm-clock": '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/><path d="M6.38 18.7 4 21"/><path d="M17.64 18.67 20 21"/>',
      "timer": '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
      "history": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
      "watch": '<path d="M12 10v2.2l1.6 1"/><path d="m16.13 7.66-.81-4.05a2 2 0 0 0-2-1.61h-2.68a2 2 0 0 0-2 1.61l-.78 4.05"/><path d="m7.88 16.36.8 4a2 2 0 0 0 2 1.61h2.72a2 2 0 0 0 2-1.61l.81-4.05"/><circle cx="12" cy="12" r="6"/>',
      "sunrise": '<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
      "sunset": '<path d="M12 10V2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m16 6-4 4-4-4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
      "chart-gantt": '<path d="M10 6h8"/><path d="M12 16h6"/><path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 11h7"/>',
      "lightbulb": '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
      "brain": '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5"/><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77"/><path d="M18 18a4 4 0 0 0 2-7.464"/><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.464"/><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77"/>',
      "sparkles": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
      "sparkle": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
      "wand-sparkles": '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
      "puzzle": '<path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"/>',
      "search": '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
      "scan-search": '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/><path d="m16 16-1.9-1.9"/>',
      "telescope": '<path d="m10.065 12.493-6.18 1.318a.934.934 0 0 1-1.108-.702l-.537-2.15a1.07 1.07 0 0 1 .691-1.265l13.504-4.44"/><path d="m13.56 11.747 4.332-.924"/><path d="m16 21-3.105-6.21"/><path d="M16.485 5.94a2 2 0 0 1 1.455-2.425l1.09-.272a1 1 0 0 1 1.212.727l1.515 6.06a1 1 0 0 1-.727 1.213l-1.09.272a2 2 0 0 1-2.425-1.455z"/><path d="m6.158 8.633 1.114 4.456"/><path d="m8 21 3.105-6.21"/><circle cx="12" cy="13" r="2"/>',
      "microscope": '<path d="M6 18h8"/><path d="M3 22h18"/><path d="M14 22a7 7 0 1 0 0-14h-1"/><path d="M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z"/><path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/>',
      "flask-conical": '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
      "test-tube": '<path d="M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5c-1.4 0-2.5-1.1-2.5-2.5V2"/><path d="M8.5 2h7"/><path d="M14.5 16h-5"/>',
      "atom": '<circle cx="12" cy="12" r="1"/><path d="M20.2 20.2c2.04-2.03.02-7.36-4.5-11.9-4.54-4.52-9.87-6.54-11.9-4.5-2.04 2.03-.02 7.36 4.5 11.9 4.54 4.52 9.87 6.54 11.9 4.5Z"/><path d="M15.7 15.7c4.52-4.54 6.54-9.87 4.5-11.9-2.03-2.04-7.36-.02-11.9 4.5-4.52 4.54-6.54 9.87-4.5 11.9 2.03 2.04 7.36.02 11.9-4.5Z"/>',
      "dna": '<path d="m10 16 1.5 1.5"/><path d="m14 8-1.5-1.5"/><path d="M15 2c-1.798 1.998-2.518 3.995-2.807 5.993"/><path d="m16.5 10.5 1 1"/><path d="m17 6-2.891-2.891"/><path d="M2 15c6.667-6 13.333 0 20-6"/><path d="m20 9 .891.891"/><path d="M3.109 14.109 4 15"/><path d="m6.5 12.5 1 1"/><path d="m7 18 2.891 2.891"/><path d="M9 22c1.798-1.998 2.518-3.995 2.807-5.993"/>',
      "calculator": '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M16 10h.01"/><path d="M12 10h.01"/><path d="M8 10h.01"/><path d="M12 14h.01"/><path d="M8 14h.01"/><path d="M12 18h.01"/><path d="M8 18h.01"/>',
      "sigma": '<path d="M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2"/>',
      "pi": '<line x1="9" x2="9" y1="4" y2="20"/><path d="M4 7c0-1.7 1.3-3 3-3h13"/><path d="M18 20c-1.7 0-3-1.3-3-3V4"/>',
      "binary": '<rect x="14" y="14" width="4" height="6" rx="2"/><rect x="6" y="4" width="4" height="6" rx="2"/><path d="M6 20h4"/><path d="M14 10h4"/><path d="M6 14h2v6"/><path d="M14 4h2v6"/>',
      "compass": '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/>',
      "map": '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
      "map-pin": '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
      "target": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
      "crosshair": '<circle cx="12" cy="12" r="10"/><line x1="22" x2="18" y1="12" y2="12"/><line x1="6" x2="2" y1="12" y2="12"/><line x1="12" x2="12" y1="6" y2="2"/><line x1="12" x2="12" y1="22" y2="18"/>',
      "key": '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
      "lock": '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
      "lock-open": '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
      "eye": '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
      "glasses": '<circle cx="6" cy="15" r="4"/><circle cx="18" cy="15" r="4"/><path d="M14 15a2 2 0 0 0-2-2 2 2 0 0 0-2 2"/><path d="M2.5 13 5 7c.7-1.3 1.4-2 3-2"/><path d="M21.5 13 19 7c-.7-1.3-1.5-2-3-2"/>',
      "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
      "square-check": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>',
      "check": '<path d="M20 6 9 17l-5-5"/>',
      "check-check": '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
      "circle-x": '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
      "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
      "circle-alert": '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
      "triangle-alert": '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
      "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
      "ban": '<circle cx="12" cy="12" r="10"/><path d="M4.929 4.929 19.07 19.071"/>',
      "octagon-x": '<path d="m15 9-6 6"/><path d="M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z"/><path d="m9 9 6 6"/>',
      "construction": '<rect x="2" y="6" width="20" height="8" rx="1"/><path d="M17 14v7"/><path d="M7 14v7"/><path d="M17 3v3"/><path d="M7 3v3"/><path d="M10 14 2.3 6.3"/><path d="m14 6 7.7 7.7"/><path d="m8 6 8 8"/>',
      "flame": '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
      "zap": '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
      "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
      "heart": '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>',
      "thumbs-up": '<path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/><path d="M7 10v12"/>',
      "thumbs-down": '<path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/><path d="M17 14V2"/>',
      "flag": '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>',
      "flag-triangle-right": '<path d="M6 22V2.8a.8.8 0 0 1 1.17-.71l11.38 5.69a.8.8 0 0 1 0 1.44L6 15.5"/>',
      "pin": '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
      "bell": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
      "bell-off": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/>',
      "megaphone": '<path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14"/><path d="M8 6v8"/>',
      "siren": '<path d="M7 18v-6a5 5 0 1 1 10 0v6"/><path d="M5 21a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2z"/><path d="M21 12h1"/><path d="M18.5 4.5 18 5"/><path d="M2 12h1"/><path d="M12 2v1"/><path d="m4.929 4.929.707.707"/><path d="M12 12v6"/>',
      "party-popper": '<path d="M5.8 11.3 2 22l10.7-3.79"/><path d="M4 3h.01"/><path d="M22 8h.01"/><path d="M15 2h.01"/><path d="M22 20h.01"/><path d="m22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10"/><path d="m22 13-.82-.33c-.86-.34-1.82.2-1.98 1.11c-.11.7-.72 1.22-1.43 1.22H17"/><path d="m11 2 .33.82c.34.86-.2 1.82-1.11 1.98C9.52 4.9 9 5.52 9 6.23V7"/><path d="M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z"/>',
      "trophy": '<path d="M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978"/><path d="M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978"/><path d="M18 9h1.5a1 1 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6 9H4.5a1 1 0 0 1 0-5H6"/>',
      "award": '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
      "medal": '<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12 5.12 2.2"/><path d="m13 12 5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/><path d="M12 18v-2h-.5"/>',
      "crown": '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
      "gem": '<path d="M10.5 3 8 9l4 13 4-13-2.5-6"/><path d="M17 3a2 2 0 0 1 1.6.8l3 4a2 2 0 0 1 .013 2.382l-7.99 10.986a2 2 0 0 1-3.247 0l-7.99-10.986A2 2 0 0 1 2.4 7.8l2.998-3.997A2 2 0 0 1 7 3z"/><path d="M2 9h20"/>',
      "badge-check": '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
      "shield": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
      "shield-check": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
      "rocket": '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09"/><path d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05"/>',
      "gauge": '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
      "signal": '<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>',
      "battery-full": '<path d="M10 10v4"/><path d="M14 10v4"/><path d="M22 14v-4"/><path d="M6 10v4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
      "battery-low": '<path d="M22 14v-4"/><path d="M6 14v-4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
      "briefcase": '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
      "building": '<path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M12 6h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M16 6h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/><path d="M8 6h.01"/><path d="M9 22v-3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/><rect x="4" y="2" width="16" height="20" rx="2"/>',
      "building-2": '<path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/>',
      "landmark": '<path d="M10 18v-7"/><path d="M11.12 2.198a2 2 0 0 1 1.76.006l7.866 3.847c.476.233.31.949-.22.949H3.474c-.53 0-.695-.716-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
      "store": '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
      "wallet": '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
      "banknote": '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
      "piggy-bank": '<path d="M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z"/><path d="M16 10h.01"/><path d="M2 8v1a2 2 0 0 0 2 2h1"/>',
      "credit-card": '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
      "receipt": '<path d="M12 17V7"/><path d="M16 8h-6a2 2 0 0 0 0 4h4a2 2 0 0 1 0 4H8"/><path d="M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z"/>',
      "chart-column": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
      "chart-line": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
      "chart-pie": '<path d="M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1z"/><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/>',
      "trending-up": '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
      "trending-down": '<path d="M16 17h6v-6"/><path d="m22 17-8.5-8.5-5 5L2 7"/>',
      "presentation": '<path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/>',
      "monitor": '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
      "laptop": '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/>',
      "smartphone": '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
      "keyboard": '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
      "mouse-pointer": '<path d="M12.586 12.586 19 19"/><path d="M3.688 3.037a.497.497 0 0 0-.651.651l6.5 15.999a.501.501 0 0 0 .947-.062l1.569-6.083a2 2 0 0 1 1.448-1.479l6.124-1.579a.5.5 0 0 0 .063-.947z"/>',
      "printer": '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
      "server": '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
      "database": '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
      "cloud": '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      "hard-drive": '<path d="M10 16h.01"/><path d="M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><path d="M21.946 12.013H2.054"/><path d="M6 16h.01"/>',
      "code": '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
      "code-xml": '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
      "terminal": '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
      "bot": '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
      "cpu": '<path d="M12 20v2"/><path d="M12 2v2"/><path d="M17 20v2"/><path d="M17 2v2"/><path d="M2 12h2"/><path d="M2 17h2"/><path d="M2 7h2"/><path d="M20 12h2"/><path d="M20 17h2"/><path d="M20 7h2"/><path d="M7 20v2"/><path d="M7 2v2"/><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
      "wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
      "hammer": '<path d="m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9"/><path d="m18 15 4-4"/><path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5"/>',
      "settings": '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
      "sliders-horizontal": '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
      "toolbox": '<path d="M16 12v4"/><path d="M16 6a2 2 0 0 1 1.414.586l4 4A2 2 0 0 1 22 12v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 .586-1.414l4-4A2 2 0 0 1 8 6z"/><path d="M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 14h20"/><path d="M8 12v4"/>',
      "package": '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>',
      "archive": '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
      "folder": '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
      "folder-open": '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
      "folder-heart": '<path d="M10.638 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v3.417"/><path d="M14.62 18.8A2.25 2.25 0 1 1 18 15.836a2.25 2.25 0 1 1 3.38 2.966l-2.626 2.856a.998.998 0 0 1-1.507 0z"/>',
      "files": '<path d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/><path d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z"/><path d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1"/>',
      "inbox": '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
      "send": '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
      "mail": '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/>',
      "mail-open": '<path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z"/><path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10"/>',
      "phone": '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
      "video": '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
      "user": '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
      "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
      "user-round": '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
      "users-round": '<path d="M18 21a8 8 0 0 0-16 0"/><circle cx="10" cy="8" r="5"/><path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3"/>',
      "contact": '<path d="M16 2v2"/><path d="M7 22v-2a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2"/><path d="M8 2v2"/><circle cx="12" cy="11" r="3"/><rect x="3" y="4" width="18" height="18" rx="2"/>',
      "id-card": '<path d="M16 10h2"/><path d="M16 14h2"/><path d="M6.17 15a3 3 0 0 1 5.66 0"/><circle cx="9" cy="11" r="2"/><rect x="2" y="5" width="20" height="14" rx="2"/>',
      "hand-heart": '<path d="M11 14h2a2 2 0 0 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 16"/><path d="m14.45 13.39 5.05-4.694C20.196 8 21 6.85 21 5.75a2.75 2.75 0 0 0-4.797-1.837.276.276 0 0 1-.406 0A2.75 2.75 0 0 0 11 5.75c0 1.2.802 2.248 1.5 2.946L16 11.95"/><path d="m2 15 6 6"/><path d="m7 20 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a1 1 0 0 0-2.75-2.91"/>',
      "handshake": '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>',
      "hand": '<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
      "hand-helping": '<path d="M11 12h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 14"/><path d="m7 18 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9"/><path d="m2 13 6 6"/>',
      "heart-handshake": '<path d="M19.414 14.414C21 12.828 22 11.5 22 9.5a5.5 5.5 0 0 0-9.591-3.676.6.6 0 0 1-.818.001A5.5 5.5 0 0 0 2 9.5c0 2.3 1.5 4 3 5.5l5.535 5.362a2 2 0 0 0 2.879.052 2.12 2.12 0 0 0-.004-3 2.124 2.124 0 1 0 3-3 2.124 2.124 0 0 0 3.004 0 2 2 0 0 0 0-2.828l-1.881-1.882a2.41 2.41 0 0 0-3.409 0l-1.71 1.71a2 2 0 0 1-2.828 0 2 2 0 0 1 0-2.828l2.823-2.762"/>',
      "smile": '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
      "laugh": '<circle cx="12" cy="12" r="10"/><path d="M18 13a6 6 0 0 1-6 5 6 6 0 0 1-6-5h12Z"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
      "frown": '<circle cx="12" cy="12" r="10"/><path d="M16 16s-1.5-2-4-2-4 2-4 2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
      "meh": '<circle cx="12" cy="12" r="10"/><line x1="8" x2="16" y1="15" y2="15"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
      "angry": '<circle cx="12" cy="12" r="10"/><path d="M16 16s-1.5-2-4-2-4 2-4 2"/><path d="M7.5 8 10 9"/><path d="m14 9 2.5-1"/><path d="M9 10h.01"/><path d="M15 10h.01"/>',
      "annoyed": '<circle cx="12" cy="12" r="10"/><path d="M8 15h8"/><path d="M8 9h2"/><path d="M14 9h2"/>',
      "baby": '<path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M15 12h.01"/><path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/><path d="M9 12h.01"/>',
      "person-standing": '<circle cx="12" cy="5" r="1"/><path d="m9 20 3-6 3 6"/><path d="m6 8 6 2 6-2"/><path d="M12 10v4"/>',
      "accessibility": '<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/>',
      "message-circle": '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
      "messages-square": '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"/>',
      "message-square": '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
      "speech": '<path d="M8.8 20v-4.1l1.9.2a2.3 2.3 0 0 0 2.164-2.1V8.3A5.37 5.37 0 0 0 2 8.25c0 2.8.656 3.054 1 4.55a5.77 5.77 0 0 1 .029 2.758L2 20"/><path d="M19.8 17.8a7.5 7.5 0 0 0 .003-10.603"/><path d="M17 15a3.5 3.5 0 0 0-.025-4.975"/>',
      "mic": '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
      "ear": '<path d="M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0"/><path d="M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4"/>',
      "graduation-cap": '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
      "school": '<path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M18 4.933V21"/><path d="m4 6 7.106-3.79a2 2 0 0 1 1.788 0L20 6"/><path d="m6 11-3.52 2.147a1 1 0 0 0-.48.854V19a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a1 1 0 0 0-.48-.853L18 11"/><path d="M6 4.933V21"/><circle cx="12" cy="9" r="2"/>',
      "backpack": '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M8 10h8"/><path d="M8 18h8"/><path d="M8 22v-6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
      "book-a": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
      "book-check": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m9 9.5 2 2 4-4"/>',
      "apple": '<path d="M12 6.528V3a1 1 0 0 1 1-1h0"/><path d="M18.237 21A15 15 0 0 0 22 11a6 6 0 0 0-10-4.472A6 6 0 0 0 2 11a15.1 15.1 0 0 0 3.763 10 3 3 0 0 0 3.648.648 5.5 5.5 0 0 1 5.178 0A3 3 0 0 0 18.237 21"/>',
      "ruler": '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/>',
      "pencil-ruler": '<path d="M13 7 8.7 2.7a2.41 2.41 0 0 0-3.4 0L2.7 5.3a2.41 2.41 0 0 0 0 3.4L7 13"/><path d="m8 6 2-2"/><path d="m18 16 2-2"/><path d="m17 11 4.3 4.3c.94.94.94 2.46 0 3.4l-2.6 2.6c-.94.94-2.46.94-3.4 0L11 17"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
      "shapes": '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
      "square-sigma": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M16 8.9V7H8l4 5-4 5h8v-1.9"/>',
      "scale": '<path d="M12 3v18"/><path d="m19 8 3 8a5 5 0 0 1-6 0zV7"/><path d="M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1"/><path d="m5 8 3 8a5 5 0 0 1-6 0zV7"/><path d="M7 21h10"/>',
      "gavel": '<path d="m14 13-8.381 8.38a1 1 0 0 1-3.001-3l8.384-8.381"/><path d="m16 16 6-6"/><path d="m21.5 10.5-8-8"/><path d="m8 8 6-6"/><path d="m8.5 7.5 8 8"/>',
      "vote": '<path d="m9 12 2 2 4-4"/><path d="M5 7c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v12H5V7Z"/><path d="M22 19H2"/>',
      "globe": '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
      "earth": '<path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3a2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2a2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/>',
      "leaf": '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
      "sprout": '<path d="M14 9.536V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4 4 4 0 0 0-4 4c0 2 1 3 1 5a5 5 0 0 1-1 3"/><path d="M4 9a5 5 0 0 1 8 4 5 5 0 0 1-8-4"/><path d="M5 21h14"/>',
      "tree-pine": '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/>',
      "tree-deciduous": '<path d="M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z"/><path d="M12 19v3"/>',
      "trees": '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
      "flower": '<circle cx="12" cy="12" r="3"/><path d="M12 16.5A4.5 4.5 0 1 1 7.5 12 4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 1 1 4.5 4.5 4.5 4.5 0 1 1-4.5 4.5"/><path d="M12 7.5V9"/><path d="M7.5 12H9"/><path d="M16.5 12H15"/><path d="M12 16.5V15"/><path d="m8 8 1.88 1.88"/><path d="M14.12 9.88 16 8"/><path d="m8 16 1.88-1.88"/><path d="M14.12 14.12 16 16"/>',
      "flower-2": '<path d="M12 5a3 3 0 1 1 3 3m-3-3a3 3 0 1 0-3 3m3-3v1M9 8a3 3 0 1 0 3 3M9 8h1m5 0a3 3 0 1 1-3 3m3-3h-1m-2 3v-1"/><circle cx="12" cy="8" r="2"/><path d="M12 10v12"/><path d="M12 22c4.2 0 7-1.667 7-5-4.2 0-7 1.667-7 5Z"/><path d="M12 22c-4.2 0-7-1.667-7-5 4.2 0 7 1.667 7 5Z"/>',
      "clover": '<path d="M16.17 7.83 2 22"/><path d="M4.02 12a2.827 2.827 0 1 1 3.81-4.17A2.827 2.827 0 1 1 12 4.02a2.827 2.827 0 1 1 4.17 3.81A2.827 2.827 0 1 1 19.98 12a2.827 2.827 0 1 1-3.81 4.17A2.827 2.827 0 1 1 12 19.98a2.827 2.827 0 1 1-4.17-3.81A1 1 0 1 1 4 12"/><path d="m7.83 7.83 8.34 8.34"/>',
      "shrub": '<path d="M12 22v-5.172a2 2 0 0 0-.586-1.414L9.5 13.5"/><path d="M14.5 14.5 12 17"/><path d="M17 8.8A6 6 0 0 1 13.8 20H10A6.5 6.5 0 0 1 7 8a5 5 0 0 1 10 0z"/>',
      "sun": '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
      "moon": '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
      "cloud-sun": '<path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/>',
      "cloud-rain": '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>',
      "cloud-lightning": '<path d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973"/><path d="m13 12-3 5h4l-3 5"/>',
      "snowflake": '<path d="m10 20-1.25-2.5L6 18"/><path d="M10 4 8.75 6.5 6 6"/><path d="m14 20 1.25-2.5L18 18"/><path d="m14 4 1.25 2.5L18 6"/><path d="m17 21-3-6h-4"/><path d="m17 3-3 6 1.5 3"/><path d="M2 12h6.5L10 9"/><path d="m20 10-1.5 2 1.5 2"/><path d="M22 12h-6.5L14 15"/><path d="m4 10 1.5 2L4 14"/><path d="m7 21 3-6-1.5-3"/><path d="m7 3 3 6h4"/>',
      "wind": '<path d="M12.8 19.6A2 2 0 1 0 14 16H2"/><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2"/><path d="M9.8 4.4A2 2 0 1 1 11 8H2"/>',
      "droplet": '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
      "waves": '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
      "mountain": '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
      "mountain-snow": '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/><path d="M4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19"/>',
      "rainbow": '<path d="M22 17a10 10 0 0 0-20 0"/><path d="M6 17a6 6 0 0 1 12 0"/><path d="M10 17a2 2 0 0 1 4 0"/>',
      "thermometer": '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
      "umbrella": '<path d="M12 13v7a2 2 0 0 0 4 0"/><path d="M12 2v2"/><path d="M20.992 13a1 1 0 0 0 .97-1.274 10.284 10.284 0 0 0-19.923 0A1 1 0 0 0 3 13z"/>',
      "house": '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      "castle": '<path d="M10 5V3"/><path d="M14 5V3"/><path d="M15 21v-3a3 3 0 0 0-6 0v3"/><path d="M18 3v8"/><path d="M18 5H6"/><path d="M22 11H2"/><path d="M22 9v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9"/><path d="M6 3v8"/>',
      "church": '<path d="M10 9h4"/><path d="M12 7v5"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="m18 9 3.52 2.147a1 1 0 0 1 .48.854V19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6.999a1 1 0 0 1 .48-.854L6 9"/><path d="M6 21V7a1 1 0 0 1 .376-.782l5-3.999a1 1 0 0 1 1.249.001l5 4A1 1 0 0 1 18 7v14"/>',
      "hospital": '<path d="M12 7v4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M14 9h-4"/><path d="M18 11h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 21V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16"/>',
      "hotel": '<path d="M10 22v-6.57"/><path d="M12 11h.01"/><path d="M12 7h.01"/><path d="M14 15.43V22"/><path d="M15 16a5 5 0 0 0-6 0"/><path d="M16 11h.01"/><path d="M16 7h.01"/><path d="M8 11h.01"/><path d="M8 7h.01"/><rect x="4" y="2" width="16" height="20" rx="2"/>',
      "tent": '<path d="M3.5 21 14 3"/><path d="M20.5 21 10 3"/><path d="M15.5 21 12 15l-3.5 6"/><path d="M2 21h20"/>',
      "plane": '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
      "car": '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
      "bus": '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
      "train-front": '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
      "bike": '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
      "ship": '<path d="M12 10.189V14"/><path d="M12 2v3"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-8.188-3.639a2 2 0 0 0-1.624 0L3 14a11.6 11.6 0 0 0 2.81 7.76"/><path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1s1.2 1 2.5 1c2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
      "sailboat": '<path d="M10 2v15"/><path d="M7 22a4 4 0 0 1-4-4 1 1 0 0 1 1-1h16a1 1 0 0 1 1 1 4 4 0 0 1-4 4z"/><path d="M9.159 2.46a1 1 0 0 1 1.521-.193l9.977 8.98A1 1 0 0 1 20 13H4a1 1 0 0 1-.824-1.567z"/>',
      "luggage": '<path d="M6 20a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2"/><path d="M8 18V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14"/><path d="M10 20h4"/><circle cx="16" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
      "map-pinned": '<path d="M18 8c0 3.613-3.869 7.429-5.393 8.795a1 1 0 0 1-1.214 0C9.87 15.429 6 11.613 6 8a6 6 0 0 1 12 0"/><circle cx="12" cy="8" r="2"/><path d="M8.714 14h-3.71a1 1 0 0 0-.948.683l-2.004 6A1 1 0 0 0 3 22h18a1 1 0 0 0 .948-1.316l-2-6a1 1 0 0 0-.949-.684h-3.712"/>',
      "navigation": '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
      "signpost": '<path d="M12 13v8"/><path d="M12 3v3"/><path d="M2.354 10.354a1.207 1.207 0 0 1 0-1.708l2.06-2.06A2 2 0 0 1 5.828 6h12.344a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H5.828a2 2 0 0 1-1.414-.586z"/>',
      "door-open": '<path d="M11 20H2"/><path d="M11 4.562v16.157a1 1 0 0 0 1.242.97L19 20V5.562a2 2 0 0 0-1.515-1.94l-4-1A2 2 0 0 0 11 4.561z"/><path d="M11 4H8a2 2 0 0 0-2 2v14"/><path d="M14 12h.01"/><path d="M22 20h-3"/>',
      "palette": '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
      "paintbrush": '<path d="m14.622 17.897-10.68-2.913"/><path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z"/><path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15"/>',
      "brush": '<path d="m11 10 3 3"/><path d="M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.708 1.792A1 1 0 0 0 3 21z"/><path d="M9.969 17.031 21.378 5.624a1 1 0 0 0-3.002-3.002L6.967 14.031"/>',
      "image": '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
      "images": '<path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><path d="M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2"/><circle cx="13" cy="7" r="1" fill="currentColor"/><rect x="8" y="2" width="14" height="14" rx="2"/>',
      "camera": '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
      "film": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
      "clapperboard": '<path d="m12.296 3.464 3.02 3.956"/><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m6.18 5.276 3.1 3.899"/>',
      "drama": '<path d="M10 11h.01"/><path d="M14 6h.01"/><path d="M18 6h.01"/><path d="M6.5 13.1h.01"/><path d="M22 5c0 9-4 12-6 12s-6-3-6-12c0-2 2-3 6-3s6 1 6 3"/><path d="M17.4 9.9c-.8.8-2 .8-2.8 0"/><path d="M10.1 7.1C9 7.2 7.7 7.7 6 8.6c-3.5 2-4.7 3.9-3.7 5.6 4.5 7.8 9.5 8.4 11.2 7.4.9-.5 1.9-2.1 1.9-4.7"/><path d="M9.1 16.5c.3-1.1 1.4-1.7 2.4-1.4"/>',
      "music": '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
      "music-2": '<circle cx="8" cy="18" r="4"/><path d="M12 18V2l7 4"/>',
      "piano": '<path d="M18.5 8c-1.4 0-2.6-.8-3.2-2A6.87 6.87 0 0 0 2 9v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8.5C22 9.6 20.4 8 18.5 8"/><path d="M2 14h20"/><path d="M6 14v4"/><path d="M10 14v4"/><path d="M14 14v4"/><path d="M18 14v4"/>',
      "guitar": '<path d="m11.9 12.1 4.514-4.514"/><path d="M20.1 2.3a1 1 0 0 0-1.4 0l-1.114 1.114A2 2 0 0 0 17 4.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 17.828 7h1.344a2 2 0 0 0 1.414-.586L21.7 5.3a1 1 0 0 0 0-1.4z"/><path d="m6 16 2 2"/><path d="M8.23 9.85A3 3 0 0 1 11 8a5 5 0 0 1 5 5 3 3 0 0 1-1.85 2.77l-.92.38A2 2 0 0 0 12 18a4 4 0 0 1-4 4 6 6 0 0 1-6-6 4 4 0 0 1 4-4 2 2 0 0 0 1.85-1.23z"/>',
      "drum": '<path d="m2 2 8 8"/><path d="m22 2-8 8"/><ellipse cx="12" cy="9" rx="10" ry="5"/><path d="M7 13.4v7.9"/><path d="M12 14v8"/><path d="M17 13.4v7.9"/><path d="M2 9v8a10 5 0 0 0 20 0V9"/>',
      "headphones": '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
      "radio": '<path d="M16.247 7.761a6 6 0 0 1 0 8.478"/><path d="M19.075 4.933a10 10 0 0 1 0 14.134"/><path d="M4.925 19.067a10 10 0 0 1 0-14.134"/><path d="M7.753 16.239a6 6 0 0 1 0-8.478"/><circle cx="12" cy="12" r="2"/>',
      "tv": '<path d="m17 2-5 5-5-5"/><rect width="20" height="15" x="2" y="7" rx="2"/>',
      "gamepad-2": '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
      "dices": '<rect width="12" height="12" x="2" y="10" rx="2" ry="2"/><path d="m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6"/><path d="M6 18h.01"/><path d="M10 14h.01"/><path d="M15 6h.01"/><path d="M18 9h.01"/>',
      "dumbbell": '<path d="M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z"/><path d="m2.5 21.5 1.4-1.4"/><path d="m20.1 3.9 1.4-1.4"/><path d="M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z"/><path d="m9.6 14.4 4.8-4.8"/>',
      "volleyball": '<path d="M11.1 7.1a16.55 16.55 0 0 1 10.9 4"/><path d="M12 12a12.6 12.6 0 0 1-8.7 5"/><path d="M16.8 13.6a16.55 16.55 0 0 1-9 7.5"/><path d="M20.7 17a12.8 12.8 0 0 0-8.7-5 13.3 13.3 0 0 1 0-10"/><path d="M6.3 3.8a16.55 16.55 0 0 0 1.9 11.5"/><circle cx="12" cy="12" r="10"/>',
      "footprints": '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/>',
      "gift": '<path d="M12 7v14"/><path d="M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5"/><rect x="3" y="7" width="18" height="4" rx="1"/>',
      "cake": '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>',
      "cake-slice": '<path d="M16 13H3"/><path d="M16 17H3"/><path d="m7.2 7.9-3.388 2.5A2 2 0 0 0 3 12.01V20a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-8.654c0-2-2.44-6.026-6.44-8.026a1 1 0 0 0-1.082.057L10.4 5.6"/><circle cx="9" cy="7" r="2"/>',
      "cookie": '<path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"/><path d="M8.5 8.5v.01"/><path d="M16 15.5v.01"/><path d="M12 12v.01"/><path d="M11 17v.01"/><path d="M7 14v.01"/>',
      "coffee": '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
      "cup-soda": '<path d="m6 8 1.75 12.28a2 2 0 0 0 2 1.72h4.54a2 2 0 0 0 2-1.72L18 8"/><path d="M5 8h14"/><path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/><path d="m12 8 1-6h2"/>',
      "utensils": '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
      "pizza": '<path d="m12 14-1 1"/><path d="m13.75 18.25-1.25 1.42"/><path d="M17.775 5.654a15.68 15.68 0 0 0-12.121 12.12"/><path d="M18.8 9.3a1 1 0 0 0 2.1 7.7"/><path d="M21.964 20.732a1 1 0 0 1-1.232 1.232l-18-5a1 1 0 0 1-.695-1.232A19.68 19.68 0 0 1 15.732 2.037a1 1 0 0 1 1.232.695z"/>',
      "heart-pulse": '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
      "activity": '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
      "stethoscope": '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
      "pill": '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
      "syringe": '<path d="m18 2 4 4"/><path d="m17 7 3-3"/><path d="M19 9 8.7 19.3c-1 1-2.5 1-3.4 0l-.6-.6c-1-1-1-2.5 0-3.4L15 5"/><path d="m9 11 4 4"/><path d="m5 19-3 3"/><path d="m14 4 6 6"/>',
      "bandage": '<path d="M10 10.01h.01"/><path d="M10 14.01h.01"/><path d="M14 10.01h.01"/><path d="M14 14.01h.01"/><path d="M18 6v12"/><path d="M6 6v12"/><rect x="2" y="6" width="20" height="12" rx="2"/>',
      "brain-circuit": '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M9 13a4.5 4.5 0 0 0 3-4"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M12 13h4"/><path d="M12 18h6a2 2 0 0 1 2 2v1"/><path d="M12 8h8"/><path d="M16 8V5a2 2 0 0 1 2-2"/><circle cx="16" cy="13" r=".5"/><circle cx="18" cy="3" r=".5"/><circle cx="20" cy="21" r=".5"/><circle cx="20" cy="8" r=".5"/>',
      "bone": '<path d="M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z"/>',
      "hand-metal": '<path d="M18 12.5V10a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1.4"/><path d="M14 11V9a2 2 0 1 0-4 0v2"/><path d="M10 10.5V5a2 2 0 1 0-4 0v9"/><path d="m7 15-1.76-1.76a2 2 0 0 0-2.83 2.82l3.6 3.6C7.5 21.14 9.2 22 12 22h2a8 8 0 0 0 8-8V7a2 2 0 1 0-4 0v5"/>',
      "bed": '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
      "circle": '<circle cx="12" cy="12" r="10"/>',
      "square": '<rect width="18" height="18" x="3" y="3" rx="2"/>',
      "triangle": '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>',
      "diamond": '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41l-7.59-7.59a2.41 2.41 0 0 0-3.41 0Z"/>',
      "hexagon": '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>',
      "octagon": '<path d="M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z"/>',
      "infinity": '<path d="M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8"/>',
      "hash": '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
      "at-sign": '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
      "asterisk": '<path d="M12 6v12"/><path d="M17.196 9 6.804 15"/><path d="m6.804 9 10.392 6"/>',
      "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
      "minus": '<path d="M5 12h14"/>',
      "equal": '<line x1="5" x2="19" y1="9" y2="9"/><line x1="5" x2="19" y1="15" y2="15"/>',
      "percent": '<line x1="19" x2="5" y1="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
      "dollar-sign": '<line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
      "anchor": '<path d="M12 6v16"/><path d="m19 13 2-1a9 9 0 0 1-18 0l2 1"/><path d="M9 11h6"/><circle cx="12" cy="4" r="2"/>',
      "swords": '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" x2="9" y1="14" y2="18"/><line x1="7" x2="4" y1="17" y2="20"/><line x1="3" x2="5" y1="19" y2="21"/>',
      "sword": '<path d="m11 19-6-6"/><path d="m5 21-2-2"/><path d="m8 16-4 4"/><path d="M9.5 17.5 21 6V3h-3L6.5 14.5"/>',
      "shield-half": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 22V2"/>',
      "bomb": '<circle cx="11" cy="13" r="9"/><path d="M14.35 4.65 16.3 2.7a2.41 2.41 0 0 1 3.4 0l1.6 1.6a2.4 2.4 0 0 1 0 3.4l-1.95 1.95"/><path d="m22 2-1.5 1.5"/>',
      "skull": '<path d="m12.5 17-.5-1-.5 1h1z"/><path d="M15 22a1 1 0 0 0 1-1v-1a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20v1a1 1 0 0 0 1 1z"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="12" r="1"/>',
      "ghost": '<path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>',
      "tag": '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
      "tags": '<path d="M13.172 2a2 2 0 0 1 1.414.586l6.71 6.71a2.4 2.4 0 0 1 0 3.408l-4.592 4.592a2.4 2.4 0 0 1-3.408 0l-6.71-6.71A2 2 0 0 1 6 9.172V3a1 1 0 0 1 1-1z"/><path d="M2 7v6.172a2 2 0 0 0 .586 1.414l6.71 6.71a2.4 2.4 0 0 0 3.191.193"/><circle cx="10.5" cy="6.5" r=".5" fill="currentColor"/>',
      "sticker": '<path d="M21 9a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2z"/><path d="M15 3v5a1 1 0 0 0 1 1h5"/><path d="M8 13h.01"/><path d="M16 13h.01"/><path d="M10 16s.8 1 2 1c1.3 0 2-1 2-1"/>',
      "qr-code": '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
      "barcode": '<path d="M3 5v14"/><path d="M8 5v14"/><path d="M12 5v14"/><path d="M17 5v14"/><path d="M21 5v14"/>',
      "recycle": '<path d="M7 19H4.815a1.83 1.83 0 0 1-1.57-.881 1.785 1.785 0 0 1-.004-1.784L7.196 9.5"/><path d="M11 19h8.203a1.83 1.83 0 0 0 1.556-.89 1.784 1.784 0 0 0 0-1.775l-1.226-2.12"/><path d="m14 16-3 3 3 3"/><path d="M8.293 13.596 7.196 9.5 3.1 10.598"/><path d="m9.344 5.811 1.093-1.892A1.83 1.83 0 0 1 11.985 3a1.784 1.784 0 0 1 1.546.888l3.943 6.843"/><path d="m13.378 9.633 4.096 1.098 1.097-4.096"/>',
      "repeat": '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
      "refresh-cw": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
      "undo-2": '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
      "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
      "arrow-up-right": '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
      "cat": '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75Z"/>',
      "dog": '<path d="M11.25 16.25h1.5L12 17z"/><path d="M16 14v.5"/><path d="M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444a11.702 11.702 0 0 0-.493-3.309"/><path d="M8 14v.5"/><path d="M8.5 8.5c-.384 1.05-1.083 2.028-2.344 2.5-1.931.722-3.576-.297-3.656-1-.113-.994 1.177-6.53 4-7 1.923-.321 3.651.845 3.651 2.235A7.497 7.497 0 0 1 14 5.277c0-1.39 1.844-2.598 3.767-2.277 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5"/>',
      "bird": '<path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/>',
      "fish": '<path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-3.44 6-7 6s-7.56-2.53-8.5-6Z"/><path d="M18 12v.5"/><path d="M16 17.93a9.77 9.77 0 0 1 0-11.86"/><path d="M7 10.67C7 8 5.58 5.97 2.73 5.5c-1 1.5-1 5 .23 6.5-1.24 1.5-1.24 5-.23 6.5C5.58 18.03 7 16 7 13.33"/><path d="M10.46 7.26C10.2 5.88 9.17 4.24 8 3h5.8a2 2 0 0 1 1.98 1.67l.23 1.4"/><path d="m16.01 17.93-.23 1.4A2 2 0 0 1 13.8 21H9.5a5.96 5.96 0 0 0 1.49-3.98"/>',
      "rabbit": '<path d="M13 16a3 3 0 0 1 2.24 5"/><path d="M18 12h.01"/><path d="M18 21h-8a4 4 0 0 1-4-4 7 7 0 0 1 7-7h.2L9.6 6.4a1 1 0 1 1 2.8-2.8L15.8 7h.2c3.3 0 6 2.7 6 6v1a2 2 0 0 1-2 2h-1a3 3 0 0 0-3 3"/><path d="M20 8.54V4a2 2 0 1 0-4 0v3"/><path d="M7.612 12.524a3 3 0 1 0-1.6 4.3"/>',
      "turtle": '<path d="m12 10 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a8 8 0 1 0-16 0v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3l2-4h4Z"/><path d="M4.82 7.9 8 10"/><path d="M15.18 7.9 12 10"/><path d="M16.93 10H20a2 2 0 0 1 0 4H2"/>',
      "squirrel": '<path d="M15.236 22a3 3 0 0 0-2.2-5"/><path d="M16 20a3 3 0 0 1 3-3h1a2 2 0 0 0 2-2v-2a4 4 0 0 0-4-4V4"/><path d="M18 13h.01"/><path d="M18 6a4 4 0 0 0-4 4 7 7 0 0 0-7 7c0-5 4-5 4-10.5a4.5 4.5 0 1 0-9 0 2.5 2.5 0 0 0 5 0C7 10 3 11 3 17c0 2.8 2.2 5 5 5h10"/>',
      "snail": '<path d="M2 13a6 6 0 1 0 12 0 4 4 0 1 0-8 0 2 2 0 0 0 4 0"/><circle cx="10" cy="13" r="8"/><path d="M2 21h12c4.4 0 8-3.6 8-8V7a2 2 0 1 0-4 0v6"/><path d="M18 3 19.1 5.2"/><path d="M22 3 20.9 5.2"/>',
      "bug": '<path d="M12 20v-9"/><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/><path d="M14.12 3.88 16 2"/><path d="M21 21a4 4 0 0 0-3.81-4"/><path d="M21 5a4 4 0 0 1-3.55 3.97"/><path d="M22 13h-4"/><path d="M3 21a4 4 0 0 1 3.81-4"/><path d="M3 5a4 4 0 0 0 3.55 3.97"/><path d="M6 13H2"/><path d="m8 2 1.88 1.88"/><path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>',
      "paw-print": '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
      "egg": '<path d="M12 2C8 2 4 8 4 14a8 8 0 0 0 16 0c0-6-4-12-8-12"/>',
      "origami": '<path d="M12 12V4a1 1 0 0 1 1-1h6.297a1 1 0 0 1 .651 1.759l-4.696 4.025"/><path d="m12 21-7.414-7.414A2 2 0 0 1 4 12.172V6.415a1.002 1.002 0 0 1 1.707-.707L20 20.009"/><path d="m12.214 3.381 8.414 14.966a1 1 0 0 1-.167 1.199l-1.168 1.163a1 1 0 0 1-.706.291H6.351a1 1 0 0 1-.625-.219L3.25 18.8a1 1 0 0 1 .631-1.781l4.165.027"/>',
    };
    const TAB_ICON_TAGS = {
      __proto__: null,
      "file-text": "page document doc paper draft sheet",
      "file-pen": "draft edit document revise",
      "notebook-pen": "journal notes write diary",
      "notebook": "notes journal composition",
      "notebook-text": "notes journal",
      "pen-line": "write draft edit essay",
      "pen-tool": "write draw design",
      "pencil": "write draft edit sketch",
      "pencil-line": "write draft",
      "feather": "write author quill literature poetry pen bird light",
      "signature": "sign name",
      "sticky-note": "memo reminder",
      "scroll-text": "history manuscript document charter record archive old",
      "book-open": "reading read chapter literature story novel",
      "book-open-text": "reading chapter",
      "book": "reading textbook",
      "book-marked": "bookmark reading",
      "book-text": "reading novel",
      "library": "books research sources bibliography references reading",
      "library-big": "books research",
      "bookmark": "save saved reference marker",
      "type": "text font typography writing",
      "heading": "title text",
      "pilcrow": "paragraph text writing prose",
      "quote": "quotation citation epigraph",
      "text-quote": "citation passage excerpt",
      "languages": "language translation foreign spanish french",
      "spell-check": "spelling grammar proofread",
      "whole-word": "vocabulary",
      "a-large-small": "typography text size",
      "highlighter": "highlight annotate mark study",
      "eraser": "erase remove delete",
      "scissors": "cut trim edit",
      "paperclip": "attachment attach clip appendix files",
      "link": "url reference connection source",
      "list": "items bullets outline",
      "list-checks": "checklist tasks todo done outline steps",
      "list-todo": "tasks checklist",
      "list-ordered": "numbered steps sequence outline",
      "list-tree": "outline hierarchy structure nested",
      "clipboard-list": "checklist tasks plan form outline",
      "clipboard-check": "checklist done approved",
      "clipboard": "paste notes",
      "table": "grid data spreadsheet",
      "table-2": "grid",
      "layout-grid": "dashboard tiles",
      "layout-list": "",
      "kanban": "board tasks columns workflow",
      "columns-3": "layout",
      "rows-3": "layout",
      "network": "structure tree map diagram connections",
      "git-branch": "fork version",
      "workflow": "process flow steps pipeline",
      "route": "path journey plan roadmap",
      "milestone": "goal step progress",
      "hourglass": "time timeline history chronology deadline waiting countdown dates past era sequence",
      "calendar": "date dates schedule plan day event deadline agenda",
      "calendar-days": "dates schedule month",
      "calendar-check": "done booked scheduled appointment meeting",
      "calendar-clock": "time deadline schedule appointment",
      "calendar-range": "dates span timeline period",
      "calendar-heart": "date anniversary",
      "clock": "time hour schedule",
      "clock-3": "time",
      "alarm-clock": "deadline reminder wake due",
      "timer": "countdown timed test practice stopwatch",
      "history": "past previous timeline undo versions chronology",
      "watch": "time",
      "sunrise": "morning start dawn",
      "sunset": "evening end dusk",
      "chart-gantt": "timeline schedule project",
      "lightbulb": "idea ideas insight brainstorm inspiration concept eureka",
      "brain": "mind thinking psychology intelligence memory study",
      "sparkles": "new magic shine polish special ai",
      "sparkle": "shine new",
      "wand-sparkles": "magic transform",
      "puzzle": "problem solve logic fit game",
      "search": "find research investigate look",
      "scan-search": "inspect research",
      "telescope": "astronomy explore vision future",
      "microscope": "science research biology lab",
      "flask-conical": "chemistry science experiment lab",
      "test-tube": "experiment science lab",
      "atom": "physics science chemistry",
      "dna": "genetics biology science",
      "calculator": "math numbers arithmetic",
      "sigma": "math sum statistics",
      "pi": "math",
      "binary": "code computer",
      "compass": "direction navigate guide strategy orientation",
      "map": "plan roadmap geography journey strategy",
      "map-pin": "location place",
      "target": "goal goals aim objective focus bullseye",
      "crosshair": "aim focus precise",
      "key": "access unlock password secret important",
      "lock": "private secure secret closed",
      "lock-open": "unlock public",
      "eye": "see look watch review visible",
      "glasses": "read reading review smart",
      "circle-check": "done complete yes approved finished",
      "square-check": "done checked complete",
      "check": "done ok correct",
      "check-check": "done read complete double",
      "circle-x": "cancel no wrong rejected delete",
      "x": "close cancel no",
      "circle-alert": "warning attention important",
      "triangle-alert": "warning caution risk danger",
      "info": "information about help",
      "ban": "banned blocked forbidden stop",
      "octagon-x": "stop halt blocked",
      "construction": "wip work in progress building draft",
      "flame": "fire hot urgent trending important burn",
      "zap": "lightning fast energy power quick urgent",
      "star": "favorite important starred best",
      "heart": "love favorite care",
      "thumbs-up": "yes approve good like",
      "thumbs-down": "no dislike",
      "flag": "milestone mark priority",
      "flag-triangle-right": "pennant milestone",
      "pin": "pinned important board",
      "bell": "notification reminder alert",
      "bell-off": "muted silent",
      "megaphone": "announcement announce marketing public",
      "siren": "emergency urgent alarm",
      "party-popper": "celebrate celebration done congrats",
      "trophy": "win award achievement victory competition prize",
      "award": "medal achievement honor",
      "medal": "award first place",
      "crown": "best king queen winner top royal",
      "gem": "diamond precious valuable",
      "badge-check": "verified approved certified",
      "shield": "protect security defense safe",
      "shield-check": "safe verified secure",
      "rocket": "launch start fast go project ship",
      "gauge": "speed performance meter",
      "signal": "strength level",
      "battery-full": "energy charged",
      "battery-low": "energy tired",
      "briefcase": "work job career business office internship",
      "building": "office company work corporate",
      "building-2": "office city",
      "landmark": "bank government museum civics institution",
      "store": "shop business",
      "wallet": "money finance budget",
      "banknote": "money cash cost price",
      "piggy-bank": "savings money budget finance",
      "credit-card": "payment money",
      "receipt": "expense ledger record",
      "chart-column": "bar graph data stats statistics scores",
      "chart-line": "graph trend data",
      "chart-pie": "data share",
      "trending-up": "growth progress improvement",
      "trending-down": "decline",
      "presentation": "slides talk pitch",
      "monitor": "computer screen desktop",
      "laptop": "computer code tech work",
      "smartphone": "phone mobile app",
      "keyboard": "type typing",
      "mouse-pointer": "cursor click",
      "printer": "print",
      "server": "data backend",
      "database": "data storage records",
      "cloud": "storage online sync",
      "hard-drive": "storage disk",
      "code": "programming developer",
      "code-xml": "html markup web",
      "terminal": "command line shell code",
      "bot": "ai robot automation",
      "cpu": "chip computer processor",
      "wrench": "fix tool settings repair",
      "hammer": "build tool construct",
      "settings": "gear config preferences",
      "sliders-horizontal": "settings adjust controls",
      "toolbox": "tools kit resources",
      "package": "box delivery ship archive",
      "archive": "storage old records box",
      "folder": "files directory organize",
      "folder-open": "files",
      "folder-heart": "favorite",
      "files": "documents pages",
      "inbox": "incoming received queue todo",
      "send": "outgoing submit",
      "mail": "email letter message correspondence",
      "mail-open": "read letter",
      "phone": "call contact telephone",
      "video": "call meeting camera zoom",
      "user": "person profile individual student",
      "users": "people team group members family",
      "user-round": "person",
      "users-round": "people group",
      "contact": "person address book",
      "id-card": "identity student",
      "hand-heart": "care support kindness volunteer service",
      "handshake": "deal agreement partnership collaboration meeting",
      "hand": "stop wave",
      "hand-helping": "help support volunteer",
      "heart-handshake": "care partnership support",
      "smile": "happy joy",
      "laugh": "funny humor",
      "frown": "sad unhappy",
      "meh": "neutral okay",
      "angry": "mad",
      "annoyed": "frustrated",
      "baby": "child",
      "person-standing": "figure",
      "accessibility": "inclusion disability",
      "message-circle": "chat comment talk discussion conversation feedback",
      "messages-square": "chat conversation discussion dialogue",
      "message-square": "comment note feedback",
      "speech": "talk debate speaking voice presentation",
      "mic": "microphone podcast record voice interview speech",
      "ear": "listen hearing",
      "graduation-cap": "college university degree academic admissions grad",
      "school": "building education classroom high",
      "backpack": "school student bag",
      "book-a": "dictionary vocabulary",
      "book-check": "done read",
      "apple": "teacher school fruit",
      "ruler": "measure math",
      "pencil-ruler": "design tools geometry",
      "shapes": "geometry",
      "square-sigma": "math formula",
      "scale": "law justice fairness ethics debate weigh",
      "gavel": "law judge court legal decision",
      "vote": "election ballot politics democracy",
      "globe": "world international geography languages",
      "earth": "world global environment",
      "leaf": "nature plant green growth",
      "sprout": "growth new beginning start seedling",
      "tree-pine": "forest nature",
      "tree-deciduous": "nature growth roots",
      "trees": "forest nature",
      "flower": "spring bloom",
      "flower-2": "bloom",
      "clover": "luck lucky",
      "shrub": "plant garden",
      "sun": "sunny day bright summer morning",
      "moon": "night sleep evening",
      "cloud-sun": "weather partly cloudy",
      "cloud-rain": "weather",
      "cloud-lightning": "storm thunder weather",
      "snowflake": "snow winter cold",
      "wind": "weather air",
      "droplet": "water drop",
      "waves": "ocean sea water surf",
      "mountain": "climb challenge peak",
      "mountain-snow": "summit peak",
      "rainbow": "pride hope colorful",
      "thermometer": "temperature heat weather",
      "umbrella": "rain protect",
      "house": "home living",
      "castle": "medieval history kingdom fantasy",
      "church": "religion",
      "hospital": "medical health",
      "hotel": "travel stay",
      "tent": "camping outdoors trip",
      "plane": "travel trip flight",
      "car": "drive commute travel",
      "bus": "transit travel",
      "train-front": "travel transit",
      "bike": "bicycle ride cycling",
      "ship": "boat sea voyage",
      "sailboat": "sail boat sea",
      "luggage": "travel trip packing",
      "map-pinned": "location place",
      "navigation": "direction arrow",
      "signpost": "direction choice path decision",
      "door-open": "entrance exit",
      "palette": "art design color painting creative",
      "paintbrush": "paint art brush",
      "brush": "art paint",
      "image": "picture photo art gallery",
      "images": "gallery photos",
      "camera": "photo photography picture",
      "film": "movie cinema video",
      "clapperboard": "film movie scene director",
      "drama": "theater acting comedy tragedy masks",
      "music": "song notes",
      "music-2": "note song",
      "piano": "music keys",
      "guitar": "music",
      "drum": "music beat rhythm",
      "headphones": "listen music audio podcast",
      "radio": "broadcast audio",
      "tv": "television video show",
      "gamepad-2": "game gaming controller play",
      "dices": "dice game chance random luck",
      "dumbbell": "gym workout fitness strength",
      "volleyball": "sports",
      "footprints": "steps walk path journey",
      "gift": "present surprise birthday",
      "cake": "birthday celebrate",
      "cake-slice": "dessert birthday",
      "cookie": "snack treat",
      "coffee": "drink cafe morning caffeine",
      "cup-soda": "drink",
      "utensils": "food restaurant meal eat",
      "pizza": "food",
      "heart-pulse": "health heartbeat medical cardio",
      "activity": "health pulse vitals fitness",
      "stethoscope": "doctor medical health medicine premed",
      "pill": "medicine pharmacy health",
      "syringe": "vaccine shot medical",
      "bandage": "injury first aid",
      "brain-circuit": "neuroscience ai",
      "bone": "anatomy skeleton",
      "hand-metal": "rock",
      "bed": "sleep rest",
      "circle": "round dot",
      "square": "box block",
      "triangle": "shape",
      "diamond": "shape",
      "hexagon": "shape",
      "octagon": "shape",
      "infinity": "forever endless",
      "hash": "number tag",
      "at-sign": "email mention",
      "asterisk": "star note footnote",
      "plus": "add new",
      "minus": "remove less",
      "equal": "equals same",
      "percent": "percentage math",
      "dollar-sign": "money cost price",
      "anchor": "stable ground sea",
      "swords": "battle fight conflict debate competition war",
      "sword": "fight",
      "shield-half": "",
      "bomb": "explosive danger",
      "skull": "death danger spooky",
      "ghost": "spooky halloween",
      "tag": "label category",
      "tags": "labels categories",
      "sticker": "label",
      "qr-code": "scan",
      "barcode": "scan",
      "recycle": "reuse cycle sustainability environment",
      "repeat": "loop recurring cycle revise",
      "refresh-cw": "cycle update sync",
      "undo-2": "back",
      "arrow-right": "next forward",
      "arrow-up-right": "external outward",
      "cat": "kitten pet",
      "dog": "puppy pet",
      "bird": "",
      "fish": "ocean",
      "rabbit": "bunny",
      "turtle": "slow patient steady",
      "squirrel": "",
      "snail": "slow",
      "bug": "insect issue debug",
      "paw-print": "pet animal tracks",
      "egg": "",
      "origami": "crane paper bird",
    };
    const TAB_ICON_GROUPS = [
      ["Writing","file-text file-pen notebook-pen notebook notebook-text pen-line pen-tool pencil pencil-line feather signature sticky-note scroll-text book-open book-open-text book book-marked book-text library library-big bookmark type heading pilcrow quote text-quote languages spell-check whole-word a-large-small highlighter eraser scissors paperclip link"],
      ["Lists & structure","list list-checks list-todo list-ordered list-tree clipboard-list clipboard-check clipboard table table-2 layout-grid layout-list kanban columns-3 rows-3 network git-branch workflow route milestone"],
      ["Time & planning","hourglass calendar calendar-days calendar-check calendar-clock calendar-range calendar-heart clock clock-3 alarm-clock timer history watch sunrise sunset chart-gantt"],
      ["Ideas & thinking","lightbulb brain sparkles sparkle wand-sparkles puzzle search scan-search telescope microscope flask-conical test-tube atom dna calculator sigma pi binary compass map map-pin target crosshair key lock lock-open eye glasses"],
      ["Status & priority","circle-check square-check check check-check circle-x x circle-alert triangle-alert info ban octagon-x construction flame zap star heart thumbs-up thumbs-down flag flag-triangle-right pin bell bell-off megaphone siren party-popper trophy award medal crown gem badge-check shield shield-check rocket gauge signal battery-full battery-low"],
      ["Work & tools","briefcase building building-2 landmark store wallet banknote piggy-bank credit-card receipt chart-column chart-line chart-pie trending-up trending-down presentation monitor laptop smartphone keyboard mouse-pointer printer server database cloud hard-drive code code-xml terminal bot cpu wrench hammer settings sliders-horizontal toolbox package archive folder folder-open folder-heart files inbox send mail mail-open phone video"],
      ["People & feelings","user users user-round users-round contact id-card hand-heart handshake hand hand-helping heart-handshake smile laugh frown meh angry annoyed baby person-standing accessibility message-circle messages-square message-square speech mic ear"],
      ["School & college","graduation-cap school backpack book-a book-check apple ruler pencil-ruler shapes square-sigma scale gavel vote globe earth"],
      ["Nature & weather","leaf sprout tree-pine tree-deciduous trees flower flower-2 clover shrub sun moon cloud-sun cloud-rain cloud-lightning snowflake wind droplet waves mountain mountain-snow rainbow thermometer umbrella"],
      ["Places & travel","house castle church hospital hotel tent plane car bus train-front bike ship sailboat luggage map-pinned navigation signpost door-open"],
      ["Arts & activities","palette paintbrush brush image images camera film clapperboard drama music music-2 piano guitar drum headphones radio tv gamepad-2 dices dumbbell volleyball footprints gift cake cake-slice cookie coffee cup-soda utensils pizza"],
      ["Health & body","heart-pulse activity stethoscope pill syringe bandage brain-circuit bone hand-metal bed"],
      ["Symbols & shapes","circle square triangle diamond hexagon octagon infinity hash at-sign asterisk plus minus equal percent dollar-sign anchor swords sword shield-half bomb skull ghost tag tags sticker qr-code barcode recycle repeat refresh-cw undo-2 arrow-right arrow-up-right"],
      ["Animals","cat dog bird fish rabbit turtle squirrel snail bug paw-print egg origami"],
    ];
    function tabGlyphSvg(v) {
      const s = String(v || "");
      if (!s.startsWith(TAB_ICON_PREFIX)) return null;
      const inner = TAB_ICONS[s.slice(TAB_ICON_PREFIX.length)];
      return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (inner || "") + "</svg>";
    }
    // flat search index: the name's own words first (they are its label), then the concept tags
    const TAB_ICONS_FLAT = [];
    TAB_ICON_GROUPS.forEach(([g, names]) => names.split(" ").forEach(n => {
      const own = n.split("-").filter(w => !/^\d+$/.test(w));
      TAB_ICONS_FLAT.push({ n, g, own: own.length, words: own.concat((TAB_ICON_TAGS[n] || "").split(" ").filter(Boolean)), label: own.join(" ") });
    }));
    // Search: every query word must hit some word. A hit is graded exact > prefix > substring >
    // one typo (two for long words) > letters in order, so "hourgls", "timelin" and "clndr" all
    // land; a hit on the icon's own name outranks a concept tag.
    function iconTypoNear(q, w) {
      const lim = q.length >= 7 ? 2 : 1, t = w.slice(0, Math.max(q.length, Math.min(w.length, q.length + lim)));
      const d = [];
      for (let i = 0; i <= q.length; i++) { d[i] = [i]; }
      for (let j = 1; j <= t.length; j++) d[0][j] = j;
      for (let i = 1; i <= q.length; i++) for (let j = 1; j <= t.length; j++) {
        const c = q[i - 1] === t[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && q[i - 1] === t[j - 2] && q[i - 2] === t[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
      let best = Infinity; for (let j = Math.max(0, q.length - lim); j <= t.length; j++) best = Math.min(best, d[q.length][j]);
      return best <= lim;
    }
    function iconWordScore(q, it) {
      let best = 0;
      for (let k = 0; k < it.words.length; k++) {
        const w = it.words[k]; let sc = 0;
        if (w === q) sc = 100;
        else if (w.startsWith(q)) sc = 80 - Math.min(20, w.length - q.length);
        else if (q.length >= 3 && w.includes(q)) sc = 45;
        else if (q.length >= 5 && iconTypoNear(q, w)) sc = 35;
        else if (q.length >= 4) { let i = 0; for (const ch of w) if (ch === q[i]) i++; if (i === q.length && w[0] === q[0]) sc = 15; }
        if (sc && k < it.own) sc += 25;
        if (sc > best) best = sc;
      }
      return best;
    }
    function searchTabIcons(query) {
      const qs = query.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
      if (!qs.length) return [];
      const hits = [];
      TAB_ICONS_FLAT.forEach((it, idx) => {
        let total = 0;
        for (const q of qs) { const sc = iconWordScore(q, it); if (!sc) return; total += sc; }
        hits.push({ it, total, idx });
      });
      hits.sort((a, b) => b.total - a.total || a.idx - b.idx);
      return hits.map(h => h.it);
    }
    function loadCollapsed() { try { return localStorage.getItem("mde-tabs-collapsed") === "1"; } catch (_) { return false; } }
    let collapsed = loadCollapsed();
    // on a narrow surface the rail is an overlay drawer (see the @container rule) — start
    // it closed so the editor is full-width; matchMedia here just avoids a first-paint flash.
    try { if (window.matchMedia && window.matchMedia("(max-width: 600px)").matches) collapsed = true; } catch (_) {}

    container.classList.add("mde-tabs");
    container.innerHTML = "";
    // ---- left rail: a header (collapse + title + add) over a vertical tab list ----
    const rail = document.createElement("div"); rail.className = "mde-tabrail";
    const railHead = document.createElement("div"); railHead.className = "mde-tabrail-head";
    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button"; collapseBtn.className = "mde-tab-collapse"; collapseBtn.title = "Collapse";
    collapseBtn.setAttribute("aria-label", "Collapse tabs"); collapseBtn.innerHTML = TABS_PANEL_ICON;
    collapseBtn.addEventListener("click", () => setCollapsed(true));
    const railTitle = document.createElement("span"); railTitle.className = "mde-tabrail-title"; railTitle.textContent = opts.railTitle || "Tabs";
    railHead.appendChild(collapseBtn); railHead.appendChild(railTitle);

    const sortBtn = document.createElement("button");
    sortBtn.type = "button"; sortBtn.className = "mde-tab-headbtn mde-tab-sortbtn"; sortBtn.title = "Sort and filter";
    sortBtn.setAttribute("aria-label", "Sort and filter tabs"); sortBtn.setAttribute("aria-haspopup", "menu");
    sortBtn.innerHTML = TABS_SORT_ICON;
    sortBtn.addEventListener("click", e => { e.stopPropagation(); openSortMenu(); });
    railHead.appendChild(sortBtn);
    const searchBtn = document.createElement("button");
    searchBtn.type = "button"; searchBtn.className = "mde-tab-headbtn mde-tab-searchbtn";
    searchBtn.title = "Search tabs (" + (/Mac|iPhone|iPad|iPod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "") ? "⌘O" : "Ctrl+O") + ")";
    searchBtn.setAttribute("aria-label", "Search tabs"); searchBtn.innerHTML = TABS_SEARCH_ICON;
    searchBtn.addEventListener("click", () => openSearch());
    railHead.appendChild(searchBtn);
    const sField = document.createElement("div"); sField.className = "mde-tab-search"; sField.setAttribute("role", "search");
    const sIco = document.createElement("span"); sIco.className = "mde-tab-search-ico"; sIco.innerHTML = TABS_SEARCH_ICON;
    const sInput = document.createElement("input");
    sInput.type = "text"; sInput.className = "mde-tab-search-q"; sInput.placeholder = "Search tabs";
    sInput.setAttribute("aria-label", "Search tabs by name or text"); sInput.setAttribute("spellcheck", "false");
    sInput.setAttribute("autocomplete", "off"); sInput.setAttribute("autocapitalize", "off"); sInput.setAttribute("autocorrect", "off");
    sInput.setAttribute("enterkeyhint", "go"); sInput.tabIndex = -1;
    const sClose = document.createElement("button");
    sClose.type = "button"; sClose.className = "mde-tab-search-x"; sClose.title = "Close search (Esc)";
    sClose.setAttribute("aria-label", "Close search"); sClose.innerHTML = TABS_X_ICON; sClose.tabIndex = -1;
    sClose.addEventListener("mousedown", e => e.preventDefault());
    sClose.addEventListener("click", () => closeSearch(true));
    sField.appendChild(sIco); sField.appendChild(sInput); sField.appendChild(sClose);
    railHead.appendChild(sField);
    if (opts.onAddTab) {
      const add = document.createElement("button");
      add.type = "button"; add.className = "mde-tab-add"; add.title = "New tab";
      add.setAttribute("aria-label", "Add tab"); add.innerHTML = TABS_PLUS_ICON;
      add.addEventListener("click", addViaHost);
      railHead.appendChild(add);
    }
    const railList = document.createElement("div"); railList.className = "mde-tab-list";
    rail.appendChild(railHead); rail.appendChild(railList);

    // a reveal handle, shown only when the rail is collapsed
    const reveal = document.createElement("button");
    reveal.type = "button"; reveal.className = "mde-tab-reveal" + (opts.toolbar ? " mde-tab-reveal-below" : ""); reveal.title = "Show tabs";
    reveal.setAttribute("aria-label", "Show tabs"); reveal.innerHTML = TABS_PANEL_ICON;
    reveal.addEventListener("click", () => setCollapsed(false));

    const stage = document.createElement("div"); stage.className = "editor-stage mde-tab-stage";
    const surface = document.createElement("div"); surface.className = "md-surface";
    // makeEditor doesn't make its surface editable — the host owns that. The tabs
    // wrapper creates the surface, so it sets it here. opts.readOnly makes the whole
    // view render-only (non-editable surface + the editor's readOnly affordance gating).
    surface.setAttribute("contenteditable", opts.readOnly ? "false" : "true");
    surface.setAttribute("spellcheck", "true");
    stage.appendChild(surface);
    // mobile overlay-drawer backdrop — inert/hidden on desktop, shown via the @container rule
    const scrim = document.createElement("div"); scrim.className = "mde-tab-scrim";
    scrim.addEventListener("click", () => setCollapsed(true));

    const usesTopbar = !!opts.toolbar;
    const rowHost = usesTopbar ? document.createElement("div") : container;
    if (usesTopbar) { rowHost.className = "mde-tab-row"; container.classList.add("mde-has-topbar"); }
    rowHost.appendChild(rail);
    rowHost.appendChild(reveal);
    rowHost.appendChild(stage);
    rowHost.appendChild(scrim);
    if (usesTopbar) container.appendChild(rowHost);
    container.classList.toggle("railcollapsed", collapsed);

    const ed = makeEditor(surface, {
      people: opts.people || [],
      atCommands: opts.atCommands,           // forward host @ commands (easter-egg entries)
      // With the merged outline on (default), the right-docked TOC panel is off — headings live in
      // the LEFT rail instead. outline:false restores the host-passed TOC forwarding (legacy).
      toc: outlineEnabled ? false : opts.toc,
      tocButton: outlineEnabled ? false : opts.tocButton,
      toolbar: opts.toolbar,                 // forward the Docs-style formatting bar
      themes: opts.themes == null ? true : opts.themes, onThemeChange: opts.onThemeChange,   // 2.0.0: a tab shell is a full editor
      onHistory: opts.onHistory,             // forward the host's version-history trigger
      fontList: opts.fontList,
      onExportPdf: opts.onExportPdf,

      paletteCommands: () => {
        let host = [];
        if (typeof opts.paletteCommands === "function") { try { host = opts.paletteCommands() || []; } catch (_) { host = []; } }
        return tabPaletteCommands().concat(Array.isArray(host) ? host : []);
      },

      docRef: opts.docRef == null ? null : () => (typeof opts.docRef === "function" ? opts.docRef(activeId) : opts.docRef),
      // file chips: the host decides what a "file" is (a path on disk, a sibling tab, a doc id)
      fileSearch: opts.fileSearch,
      fileLabel: opts.fileLabel,
      onOpenFile: opts.onOpenFile,
      // "@" Headings / Tabs: the rail's tabs, read live, so a chip follows a rename (2026-12-12)
      docTabs: {
        list: () => tabsState,
        active: () => activeId,
        text: id => {
          let v = null; if (typeof opts.tabText === "function") { try { v = opts.tabText(id); } catch (_) {} }
          return typeof v === "string" ? v : (seenText[id] != null ? seenText[id] : null);
        },
        open: (id, slug) => slug ? api.openHeading(id, slug) : selectTab(id),
        // 1.28.0, Find across tabs: the rail's display order, and a switch that leaves focus alone
        order: () => displayOrder().map(t => t.id),
        select: id => selectTab(id, { quiet: true }).then(() => activeId === id && selectPending == null),
        icon: v => tabGlyphSvg(v),
      },
      onOpenLink: opts.onOpenLink,           // forward a host's own link-opening policy (else window.open)
      // portable-markdown download name: the host's, else the ACTIVE tab's title (read lazily, at click time)
      exportName: opts.exportName || (() => { const t = tabsState.find(x => x.id === activeId); return t ? t.title : ""; }),
      imageUpload: opts.imageUpload,         // forward the image hooks
      resolveImageSrc: opts.resolveImageSrc,
      userPrefs: opts.userPrefs,             // forward the reader's Appearance seed (a host's per-account copy)
      onUserPrefsChange: opts.onUserPrefsChange,
      acceptMarkdown: opts.acceptMarkdown,   // forward the markdown-demotion toggle (else the editor reads its persisted per-user pref)
      readOnly: opts.readOnly,               // render-only viewer: no caret-reveal, no mutating affordances
      comments: opts.comments,               // forward side comments + reactions
      user: opts.user,                       // authoring identity for comments/reactions
      suggestions: opts.suggestions,         // suggested edits on/off (default: with comments)
      suggesting: opts.suggesting,           // the host's default for suggesting mode (a person's own flip wins)
      resolveAvatar: opts.resolveAvatar,
      scrollParent: stage,
      // 1.23.4: no active tab (an empty rail) → no host input or save; the toolbar and the palette can
      // still edit a locked surface, and a null id would go nowhere (the host would mark "null" dirty
      // forever).
      onInput: function () { if (!loading && activeId != null && opts.onTabInput) opts.onTabInput(activeId); },
      onSave:  function () { if (activeId != null && opts.onTabSave) opts.onTabSave(activeId); },
    });

    // Hoist the just-built formatting bar to span the full container width, ABOVE the rail+stage row.
    if (usesTopbar) { const bar = stage.querySelector(":scope > .mde-toolbar"); if (bar) container.insertBefore(bar, rowHost); }

    // Merged-rail wiring: outline redraws only its own sub-DOM (not the whole rail), scroll-spy is
    // a class toggle, and the active tab's comment badge tracks the live editor.
    if (outlineEnabled) { ed.onOutlineChange(renderOutline); ed.onActiveHeadingChange(markActiveHeading); }
    if (opts.comments) ed.onCommentsChange(updateActiveBadge);

    // collapsing/expanding changes the stage width — nudge any body-mounted
    // overlays (the TOC panel tracks the stage rect) to reposition.
    function setCollapsed(v) {
      collapsed = v;
      container.classList.toggle("railcollapsed", v);
      // In narrow (drawer) mode, fade the floating TOC button while the drawer is open
      // so it doesn't glow over the scrim; restore it once the drawer closes.
      if (ed && ed.setTocButtonHidden) ed.setTocButtonHidden(container.classList.contains("mde-narrow") && !v);
      // on a narrow surface the drawer is transient — don't overwrite the desktop preference
      if (!container.classList.contains("mde-narrow")) { try { localStorage.setItem("mde-tabs-collapsed", v ? "1" : "0"); } catch (_) {} }
      window.dispatchEvent(new Event("resize"));
    }
    rail.addEventListener("transitionend", e => { if (e.propertyName === "flex-basis" || e.propertyName === "width" || e.propertyName === "transform") window.dispatchEvent(new Event("resize")); });
    // Track when the editor is narrow enough to switch the rail to an overlay drawer.
    // Keyed off the editor's OWN width (matches the @container rule), so it's correct even
    // when embedded in a narrow column on a wide screen.
    let wasNarrow = null;
    function syncNarrow() {
      const narrow = container.getBoundingClientRect().width <= 600;
      if (narrow === wasNarrow) return;
      wasNarrow = narrow;
      container.classList.toggle("mde-narrow", narrow);
      setCollapsed(narrow ? true : loadCollapsed());   // mobile → closed drawer; desktop → restore saved pref
    }
    if (typeof ResizeObserver !== "undefined") { const ro = new ResizeObserver(syncNarrow); ro.observe(container); }
    requestAnimationFrame(syncNarrow);

    function railPref(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } }
    function setRailPref(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
    let sortMode = railPref("mde-tab-sort", "manual") === "az" ? "az" : "manual";
    let doneLast = railPref("mde-tab-done-last", "0") === "1";
    let doneFolded = railPref("mde-tab-done-folded", "0") === "1";
    const titleCollator = (function () { try { return new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }); } catch (_) { return null; } })();
    // "complete" = the tab wears the check or the scissors icon (the 1.24.0 palette quick icons);
    // a host can say otherwise with opts.isTabDone(tab)
    function isDone(t) {
      if (typeof opts.isTabDone === "function") { try { return !!opts.isTabDone(t); } catch (_) { return false; } }
      return t.emoji === TAB_ICON_PREFIX + "check" || t.emoji === TAB_ICON_PREFIX + "scissors";
    }
    function railGroups() {
      const list = tabsState.slice();
      if (sortMode === "az") {
        const key = t => t.title || "Untitled";
        list.sort((a, b) => titleCollator ? titleCollator.compare(key(a), key(b)) : key(a).toLowerCase() < key(b).toLowerCase() ? -1 : 1);
      }
      if (!doneLast) return { main: list, done: [] };
      return { main: list.filter(t => !isDone(t)), done: list.filter(isDone) };
    }
    function displayOrder() { const g = railGroups(); return g.main.concat(g.done); }
    function inDoneGroup(t) { return doneLast && isDone(t); }
    function canDrag() { return !!opts.onReorder && sortMode === "manual" && !searching; }

    function renderRail() {
      // the sort menu stays open while its choices re-render the rail; a tab's ⋮ menu does not
      if (tabMenu.dataset.for !== "__sort") closeTabMenu();
      closeEmojiPop();
      railList.innerHTML = "";
      if (searching) {
        renderResults(); syncEmptyLock(false);
        try { if (selectPending == null) ed.refreshChips(); } catch (_) {}
        return;
      }
      const groups = railGroups();
      for (const t of groups.main) buildRow(t);
      if (groups.done.length) {
        const g = document.createElement("button");
        g.type = "button"; g.className = "mde-tab-group" + (doneFolded ? "" : " open");
        g.setAttribute("aria-expanded", doneFolded ? "false" : "true");
        g.title = doneFolded ? "Show completed tabs" : "Hide completed tabs";
        g.innerHTML = '<span class="mde-tab-group-tw">' + OUTLINE_TWIST + '</span><span class="mde-tab-group-label">Completed</span><span class="mde-tab-group-n">' + groups.done.length + '</span><span class="mde-tab-group-rule"></span>';
        // folded, a hidden tab's open comments are still counted: summed on the divider
        if (doneFolded) {
          const hidden = groups.done.reduce((n, t) => n + (t.id === activeId ? 0 : (t.comments || 0)), 0);
          if (hidden > 0) { const b = document.createElement("span"); b.className = "mde-tab-badge"; b.textContent = hidden; b.title = hidden + " open comment" + (hidden === 1 ? "" : "s"); g.appendChild(b); }
        }
        g.addEventListener("click", () => { doneFolded = !doneFolded; setRailPref("mde-tab-done-folded", doneFolded ? "1" : "0"); renderRail(); });
        railList.appendChild(g);
        // folded: the open tab still shows, so marking it complete never makes it vanish
        for (const t of groups.done) if (!doneFolded || t.id === activeId) buildRow(t);
      }
      if (!tabsState.length) {
        const empty = document.createElement("div");
        empty.className = "mde-tab-empty";
        empty.textContent = opts.emptyLabel || "No documents yet";
        railList.appendChild(empty);
      }
      syncEmptyLock(false);
      // "@" tab chips follow a rename / icon / delete; not mid-switch, when the surface still holds
      // the previous tab's text (setText redraws them once it lands)
      try { if (selectPending == null) ed.refreshChips(); } catch (_) {}
    }
    function buildRow(t) {
      {
        const el = document.createElement("div");
        el.className = "mde-tab" + (t.id === activeId ? " active" : "") + (t.dim ? " dim" : "");
        el.dataset.id = t.id; el.title = t.title || "Untitled";
        el.setAttribute("role", "button"); el.tabIndex = 0;
        if (canDrag()) el.draggable = true;

        if (outlineEnabled) {
          // a live twisty button only on the active row, shown (.on) only once that tab has ≥1
          // heading — renderOutline flips the class. CSS orders it to the right, before the ⋮.
          const isActive = t.id === activeId;
          const tw = document.createElement(isActive ? "button" : "span");
          tw.className = "mde-tab-twist" + (isActive && !outlineCollapsed ? " open" : "");
          if (isActive) {
            tw.type = "button"; tw.tabIndex = -1; tw.innerHTML = OUTLINE_TWIST;
            tw.title = outlineCollapsed ? "Show headings" : "Hide headings"; tw.setAttribute("aria-label", tw.title);
            tw.addEventListener("mousedown", e => e.stopPropagation());
            tw.addEventListener("click", e => { e.stopPropagation(); setOutlineCollapsed(!outlineCollapsed); });
          }
          el.appendChild(tw);
        }

        const emo = document.createElement("span");
        emo.className = "mde-tab-emoji";
        // the slot is kept on every row, empty or not, so every label starts on the same column
        const svg = tabGlyphSvg(t.emoji);
        if (svg) emo.innerHTML = svg;
        else if (t.emoji) emo.textContent = t.emoji;
        else emo.classList.add("empty");
        el.appendChild(emo);

        const label = document.createElement("span");
        label.className = "mde-tab-label";
        label.textContent = t.title || "Untitled";
        el.appendChild(label);

        // open-comment count badge (hidden at 0). The active tab self-updates live via
        // ed.onCommentsChange; inactive tabs are the host's job (tabs.setCommentCount).
        const badge = document.createElement("span");
        badge.className = "mde-tab-badge";
        const n = (t.id === activeId && outlineEnabled) ? activeCommentCount() : (t.comments || 0);
        if (n > 0) badge.textContent = n; else badge.style.display = "none";
        el.appendChild(badge);

        if (tabMenuEnabled) {
          const kebab = document.createElement("button");
          kebab.type = "button"; kebab.className = "mde-tab-kebab";
          kebab.title = "Tab options"; kebab.setAttribute("aria-label", "Tab options");
          kebab.innerHTML = TAB_KEBAB_ICON;
          kebab.addEventListener("mousedown", e => e.stopPropagation());
          kebab.addEventListener("click", e => { e.stopPropagation(); openTabMenu(t, kebab); });
          el.appendChild(kebab);
        }

        el.addEventListener("click", function () { if (!renaming) selectTab(t.id); });
        el.addEventListener("keydown", function (e) {
          if ((e.key === "Enter" || e.key === " ") && !renaming) { e.preventDefault(); selectTab(t.id); }
          // tree-view convention: ← folds / → unfolds the active tab's headings
          else if (outlineEnabled && t.id === activeId && !renaming && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            const fold = e.key === "ArrowLeft";
            if (fold !== outlineCollapsed) { e.preventDefault(); setOutlineCollapsed(fold); const row = rowFor(t.id); if (row) row.focus(); }
          }
        });
        if (opts.onRename)
          el.addEventListener("dblclick", function (e) { e.preventDefault(); beginRename(t, label); });
        if (opts.onReorder) wireDrag(el, t);
        if (inDoneGroup(t)) el.classList.add("done");
        railList.appendChild(el);

        // the active tab's outline nests directly beneath its row (separately-owned sub-DOM,
        // so heading/scroll updates never trigger a full renderRail — which would close menus).
        // Folded ⇒ no box at all; renderOutline still runs to flip the twisty's .on state.
        if (outlineEnabled && t.id === activeId) {
          if (!outlineCollapsed) { const outline = document.createElement("div"); outline.className = "mde-tab-outline"; railList.appendChild(outline); }
          renderOutline();
        }
      }
    }
    // 1.23.4: with no tab there is nowhere for typing to go, so the surface is locked until a tab
    // exists. Written only when the empty/non-empty state changes, so a rail re-render never undoes
    // another lock (the suggestion preview's); `force` re-applies it after ed.setText(""), which
    // ends a preview and restores the surface's saved state. Read-only views keep their own lock.
    let emptyLocked = null;
    function syncEmptyLock(force) {
      if (opts.readOnly) return;
      const e = !tabsState.length;
      if (!force && e === emptyLocked) return;
      emptyLocked = e;
      surface.setAttribute("contenteditable", e ? "false" : "true");
    }
    function activeCommentCount() { try { return MarkdownEditor.countComments(ed.getText()); } catch (_) { return 0; } }
    // fill the active tab's .mde-tab-outline from the editor's live outline (H2 nested under H1)
    function renderOutline() {
      if (!outlineEnabled) return;
      const hs = ed.getOutline();
      // the active row's twisty is only offered when there is something to fold
      const tw = railList.querySelector(".mde-tab.active .mde-tab-twist"); if (tw) tw.classList.toggle("on", hs.length > 0);
      const box = railList.querySelector(".mde-tab-outline"); if (!box) return;
      box.innerHTML = "";
      let curKids = null;
      hs.forEach((h, i) => {
        const link = document.createElement("button");
        link.type = "button"; link.className = "mde-tab-hlink lvl" + h.level; link.dataset.idx = i;
        link.textContent = h.title;
        link.addEventListener("click", e => { e.preventDefault(); placeWant = null; ed.gotoHeading(i); });
        if (h.level === 1) { box.appendChild(link); curKids = null; }
        else box.appendChild(link);
      });
      markActiveHeading(lastActiveHeading);
    }
    let lastActiveHeading = -1;
    function markActiveHeading(idx) {
      lastActiveHeading = idx;
      const box = railList.querySelector(".mde-tab-outline"); if (!box) return;
      box.querySelectorAll(".mde-tab-hlink").forEach(el => el.classList.toggle("active", +el.dataset.idx === idx));
    }
    function updateActiveBadge() {
      const n = activeCommentCount();
      const t = tabsState.find(x => x.id === activeId); if (t) t.comments = n;   // keep the model fresh so a switch-away preserves the count
      const row = railList.querySelector(".mde-tab.active .mde-tab-badge"); if (!row) return;
      if (n > 0) { row.textContent = n; row.style.display = ""; } else row.style.display = "none";
    }

    const placeOn = opts.rememberPlace !== false;
    const placeKey = "mde-tab-place:" + (typeof opts.rememberPlace === "string" ? opts.rememberPlace
      : (() => { try { const u = new URL(location.href); u.searchParams.delete("tab"); return u.pathname + u.search; } catch (_) { return ""; } })() + (container.id ? "#" + container.id : ""));
    const places = new Map();   // tab id -> { top, a, b }
    if (placeOn) { try { const o = JSON.parse(sessionStorage.getItem(placeKey) || "{}"); for (const k in o) places.set(k, o[k]); } catch (_) {} }
    let placeWant = null, placeTimer = 0;   // a restore still owed: { id, top, a, b, until, selDone }
    function savePlace() {
      // only while the editor settled on the active tab: mid-switch it may hold another tab's text
      if (!placeOn || activeId == null || loading || selectPending != null) return;
      const s = ed.getSelection();
      places.set(activeId, { top: Math.round(mdeScroller(surface).scrollTop), a: s[0], b: s[1] });
      try { const o = JSON.parse(sessionStorage.getItem(placeKey) || "{}"); o[activeId] = places.get(activeId); sessionStorage.setItem(placeKey, JSON.stringify(o)); } catch (_) {}
    }
    function applyPlace() {
      clearTimeout(placeTimer);
      const p = placeWant;
      if (!p || p.id !== activeId || performance.now() > p.until) { placeWant = null; return; }
      const n = ed.getText().length, sc = mdeScroller(surface);
      // 1.28.0: a search hit — select it and scroll it into view, again after any reseed
      if (p.reveal) { if (!p.selDone) { ed.setSelection(Math.min(p.a, n), Math.min(p.b, n)); ed.revealAt(p.a); p.selDone = true; } return; }
      // the selection is put back once per text (a reseed asks again); re-setting it on every poll
      // would pull focus back into the surface from whatever the reader moved on to
      if (!p.selDone) { ed.setSelection(Math.min(p.a, n), Math.min(p.b, n)); p.selDone = true; }
      mdeSetScroll(sc, p.top);

      if (Math.abs(sc.scrollTop - p.top) >= 2) placeTimer = setTimeout(applyPlace, 120);
    }
    if (placeOn) {
      window.addEventListener("pagehide", savePlace);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") savePlace(); });
      // the reader taking over (or a jump, which clears it itself) ends any restore still owed
      ["mousedown", "keydown", "wheel", "touchstart"].forEach(t => document.addEventListener(t, () => { placeWant = null; }, { capture: true, passive: true }));
      // a host's newer copy (tabs.setText) or a collab bind's setText puts the caret back at 0
      ed.onReseed(() => { if (placeWant) { placeWant.selDone = false; if (placeWant.reveal) { const r = ed.firstMatch(placeWant.q); if (r) { placeWant.a = r[0]; placeWant.b = r[1]; } } applyPlace(); } });
    }

    let selectSeq = 0, selectPending = null;   // selectPending: the id an in-flight call is heading to
    // o.quiet (1.28.0, Find stepping into another tab): leave focus where it is and skip the
    // remembered-place restore, which would scroll away from the match being shown
    async function selectTab(id, o) {
      const quiet = !!(o && o.quiet);
      // "already there" means the tab the rail will END on: the in-flight target if a switch is
      // under way, otherwise the active one. Re-clicking a tab that is still loading is a no-op.
      if (id === (selectPending != null ? selectPending : activeId)) { if (!quiet) ed.focus(); return; }
      const seq = ++selectSeq;
      if (id === activeId) {
        // back to the CURRENT tab while a switch away is still in onSelect (activeId has not moved
        // yet — it moves right after onSelect): cancelling that switch is the whole job, since the
        // editor still holds this tab's text. Without this the old early return let it complete.
        selectPending = null; if (!quiet) ed.focus(); return;
      }
      savePlace();   // before selectPending is set: the editor still shows the tab being left
      selectPending = id;
      const prev = activeId;
      if (prev != null && !loading) seenText[prev] = ed.getText();
      if (opts.onSelect) { try { await opts.onSelect(prev, id); } catch (e) {} }
      if (seq !== selectSeq) return;
      activeId = id;
      renderRail();
      loading = true;
      let md = "";
      try { md = await loadTab(id); } catch (e) {}
      if (seq !== selectSeq) return;
      selectPending = null;
      placeWant = null;
      ed.setText(md == null ? "" : md);
      loading = false;
      syncEmptyLock(true); // setText ends a suggestion preview, which restores its saved lock state
      const activeEl = rail.querySelector(".mde-tab.active");
      if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: "nearest", inline: "nearest" });
      // after the row's scrollIntoView, which also scrolls the WINDOW when the window is the scroller
      if (placeOn && !quiet) { placeWant = Object.assign({ top: 0, a: 0, b: 0 }, places.get(id), { id, until: performance.now() + 5000 }); applyPlace(); }
      if (container.classList.contains("mde-narrow")) setCollapsed(true);   // mobile: close the drawer after picking
      if (!quiet) ed.focus();
    }

    function beginRename(t, labelEl) {
      renaming = t.id;
      const row = labelEl.closest(".mde-tab");
      if (row) row.draggable = false;   // don't let a text-selection drag the tab
      closeTabMenu(); closeEmojiPop();
      labelEl.contentEditable = "true";
      labelEl.spellcheck = false;
      labelEl.focus();
      const r = document.createRange(); r.selectNodeContents(labelEl);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      let done = false;
      function commit(save) {
        if (done) return;   // once: by its blur, or directly (⌘O opening the search mid-rename)
        done = true; renameCommit = null;
        labelEl.contentEditable = "false";
        if (row && canDrag()) row.draggable = true;
        renaming = null;
        const next = labelEl.textContent.trim();
        if (save && next && next !== t.title) {
          t.title = next; labelEl.textContent = next;
          try { ed.refreshChips(); } catch (_) {}
          if (opts.onRename) opts.onRename(t.id, next);
          // A–Z (or a search) places rows by title: a rename moves the row (1.28.0)
          if (sortMode === "az" || searching) { renderRail(); const r2 = rowFor(t.id); if (r2) r2.focus({ preventScroll: true }); }
        } else { labelEl.textContent = t.title; }
      }
      labelEl.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); labelEl.blur(); }
        else if (e.key === "Escape") { e.preventDefault(); labelEl.textContent = t.title; labelEl.blur(); }
      });
      labelEl.addEventListener("blur", function () { commit(true); }, { once: true });
      renameCommit = () => commit(true);
    }

    async function addViaHost() {
      if (!opts.onAddTab) return;
      let res;
      try { res = await opts.onAddTab(); } catch (e) { return; }
      if (!res || !res.id) return;
      tabsState.push({ id: res.id, title: res.title || "Untitled", emoji: res.emoji || "", dim: false, deletable: res.deletable !== false });
      renderRail();
      selectTab(res.id);
    }

    /* ---- per-tab ⋮ menu, emoji picker, drag-reorder, copy-link ---------------
       All owned by this widget; identity stays with the host's opaque ids. The
       menu + picker are body-mounted (like the palette) — --mde-* tokens live on
       :root so they still theme. Toast lives in the stage. ----------------------*/
    const tabMenu  = document.createElement("div"); tabMenu.className  = "mde-tab-menu";  document.body.appendChild(tabMenu);
    const emojiPop = document.createElement("div"); emojiPop.className = "mde-emoji-pop"; document.body.appendChild(emojiPop);
    const toast    = document.createElement("div"); toast.className    = "mde-tab-toast"; container.appendChild(toast);
    let toastTimer = null, dragId = null;

    function rowFor(id) { return Array.prototype.find.call(railList.children, el => el.dataset && el.dataset.id === id); }
    function closeTabMenu() { tabMenu.classList.remove("open"); const k = railList.querySelector(".mde-tab-kebab.open"); if (k) k.classList.remove("open"); sortBtn.classList.remove("open"); sortBtn.setAttribute("aria-expanded", "false"); }
    function closeEmojiPop() { emojiPop.classList.remove("open"); }
    function anyPopOpen() { return tabMenu.classList.contains("open") || emojiPop.classList.contains("open"); }
    function positionPop(pop, anchor) {
      pop.style.visibility = "hidden"; pop.style.left = "0"; pop.style.top = "0";
      const r = anchor.getBoundingClientRect(), pr = pop.getBoundingClientRect(), M = 8;
      let left = r.right - pr.width, top = r.bottom + 4;
      if (left + pr.width > window.innerWidth - M) left = window.innerWidth - M - pr.width;
      if (left < M) left = M;
      if (top + pr.height > window.innerHeight - M) top = r.top - pr.height - 4;
      if (top < M) top = M;
      pop.style.left = left + "px"; pop.style.top = top + "px"; pop.style.visibility = "";
    }
    function menuItem(text, icon, onClick, danger) {
      const it = document.createElement("button");
      it.type = "button"; it.className = "mde-tab-menu-item" + (danger ? " danger" : "");
      const wrap = document.createElement("span"); wrap.innerHTML = icon; it.appendChild(wrap.firstChild);
      const sp = document.createElement("span"); sp.textContent = text; it.appendChild(sp);
      it.addEventListener("click", e => { e.stopPropagation(); onClick(); });
      return it;
    }
    function openTabMenu(t, anchor) {
      const reopen = tabMenu.classList.contains("open") && tabMenu.dataset.for === t.id;
      closeEmojiPop(); closeTabMenu();
      if (reopen) return;
      tabMenu.innerHTML = ""; tabMenu.dataset.for = t.id;
      if (opts.onRename)    tabMenu.appendChild(menuItem("Rename", MENU_ICONS.rename, () => { closeTabMenu(); startRename(t); }));
      if (opts.onSetEmoji)  tabMenu.appendChild(menuItem("Choose icon", MENU_ICONS.emoji, () => openEmojiPop(t, anchor)));
      if (opts.onDuplicate) tabMenu.appendChild(menuItem("Duplicate", MENU_ICONS.duplicate, () => { closeTabMenu(); duplicateTab(t); }));
      tabMenu.appendChild(menuItem("Copy link", MENU_ICONS.link, () => { closeTabMenu(); copyLink(t); }));
      // Delete shows only when the host supplies onDelete AND this tab opts in
      // (t.deletable !== false) — so a host can hide it per-tab. Default: shown.
      if (opts.onDelete && t.deletable !== false) {
        const sep = document.createElement("div"); sep.className = "mde-tab-menu-sep"; tabMenu.appendChild(sep);
        tabMenu.appendChild(menuItem("Delete", MENU_ICONS.trash, () => { closeTabMenu(); deleteTab(t); }, true));
      }
      tabMenu.classList.add("open"); anchor.classList.add("open");
      positionPop(tabMenu, anchor);
    }
    function openEmojiPop(t, anchor) {
      closeTabMenu();
      emojiPop.innerHTML = "";
      const search = document.createElement("input");
      search.type = "search"; search.className = "mde-emoji-search"; search.placeholder = "Search icons, e.g. timeline";
      search.setAttribute("aria-label", "Search icons"); search.autocomplete = "off"; search.spellcheck = false;
      emojiPop.appendChild(search);
      const list = document.createElement("div"); list.className = "mde-emoji-list"; emojiPop.appendChild(list);
      const pick = e => { setEmoji(t, e); closeEmojiPop(); };
      const cell = (e, name) => {
        // e is a stored value: "lucide:<name>" draws the glyph, anything else (a pasted emoji) is text
        const c = document.createElement("button"); c.type = "button"; c.className = "mde-emoji-cell";
        const svg = tabGlyphSvg(e); if (svg) c.innerHTML = svg; else c.textContent = e;
        if (name) { c.title = name; c.setAttribute("aria-label", name); }
        if (t.emoji === e) c.classList.add("on");
        c.addEventListener("click", ev => { ev.stopPropagation(); pick(e); });
        return c;
      };
      let first = null;
      const paint = () => {
        const q = search.value.trim(); list.innerHTML = ""; first = null;
        // a pasted/typed emoji is usable as-is, whether or not it is in the catalog
        const typed = (q.match(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/u) || [])[0];
        if (!q) {
          TAB_ICON_GROUPS.forEach(([g]) => {
            const h = document.createElement("div"); h.className = "mde-emoji-h"; h.textContent = g; list.appendChild(h);
            const grid = document.createElement("div"); grid.className = "mde-emoji-grid";
            TAB_ICONS_FLAT.filter(it => it.g === g).forEach(it => grid.appendChild(cell(TAB_ICON_PREFIX + it.n, it.label)));
            list.appendChild(grid);
          });
          return;
        }
        const res = searchTabIcons(q);
        const grid = document.createElement("div"); grid.className = "mde-emoji-grid";
        if (typed) { grid.appendChild(cell(typed, "Use " + typed)); first = typed; }
        res.slice(0, 140).forEach(it => grid.appendChild(cell(TAB_ICON_PREFIX + it.n, it.label)));
        if (!first && res.length) first = TAB_ICON_PREFIX + res[0].n;
        if (grid.children.length) list.appendChild(grid);
        else { const m = document.createElement("div"); m.className = "mde-emoji-empty"; m.textContent = "No icons match \u201C" + q + "\u201D. Paste any emoji to use it."; list.appendChild(m); }
      };
      search.addEventListener("input", paint);
      // arrow keys walk the visible cells (8 per row); ↑ off the top row returns to the field
      list.addEventListener("keydown", ev => {
        const cells = Array.from(list.querySelectorAll(".mde-emoji-cell")), k = cells.indexOf(document.activeElement);
        if (k < 0) return;
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[ev.key];
        if (ev.key === "Escape") { ev.preventDefault(); closeEmojiPop(); return; }
        if (!step) return;
        ev.preventDefault(); ev.stopPropagation();
        const n = k + step;
        if (n < 0) search.focus(); else if (cells[Math.min(n, cells.length - 1)]) cells[Math.min(n, cells.length - 1)].focus();
      });
      search.addEventListener("keydown", ev => {
        ev.stopPropagation();
        if (ev.key === "Enter") { ev.preventDefault(); if (first) pick(first); }
        else if (ev.key === "Escape") { ev.preventDefault(); closeEmojiPop(); }
        else if (ev.key === "ArrowDown") { ev.preventDefault(); const c = list.querySelector(".mde-emoji-cell"); if (c) c.focus(); }
      });
      paint();
      if (t.emoji) {
        const none = document.createElement("button"); none.type = "button"; none.className = "mde-emoji-none"; none.textContent = "Remove icon";
        none.addEventListener("click", ev => { ev.stopPropagation(); setEmoji(t, ""); closeEmojiPop(); });
        emojiPop.appendChild(none);
      }
      emojiPop.classList.add("open");
      positionPop(emojiPop, anchor);
      setTimeout(() => { try { search.focus({ preventScroll: true }); } catch (_) { search.focus(); } }, 0);
    }
    function setEmoji(t, emoji) {
      t.emoji = emoji || ""; renderRail();
      if (opts.onSetEmoji) try { opts.onSetEmoji(t.id, t.emoji); } catch (_) {}
    }

    function tabPaletteCommands() {
      return tabQuickIconRows(opts, tabsState, activeId, (id, v, q) => {
        const cur = tabsState.find(x => x.id === id);
        if (!cur) return;
        const replaced = v && cur.emoji && cur.emoji !== v;
        setEmoji(cur, v);
        const Name = q.name.charAt(0).toUpperCase() + q.name.slice(1);
        flashToast(!v ? Name + " icon removed" : replaced ? "Tab icon changed to " + q.name : Name + " icon added");
      }).map(c => Object.assign(c, { ico: '<span class="mde-cmd-ico">' + (tabGlyphSvg(c.value) || "") + "</span>" }));
    }
    function startRename(t) { const row = rowFor(t.id); const label = row && row.querySelector(".mde-tab-label"); if (label) beginRename(t, label); }
    async function duplicateTab(t) {
      if (!opts.onDuplicate) return;
      let res; try { res = await opts.onDuplicate(t.id); } catch (_) { return; }
      if (!res || !res.id) return;
      const idx = tabsState.findIndex(x => x.id === t.id);
      const nt = { id: res.id, title: res.title || ((t.title || "Untitled") + " copy"),
                   emoji: res.emoji != null ? res.emoji : (t.emoji || ""), dim: false,
                   deletable: res.deletable !== false };
      tabsState.splice(idx < 0 ? tabsState.length : idx + 1, 0, nt);
      renderRail(); selectTab(nt.id);
    }
    async function deleteTab(t) {
      if (!opts.onDelete) return;
      if (!(await confirmTabDelete(opts, t, (m) => window.confirm(m)))) return;
      try { if ((await opts.onDelete(t.id)) === false) return; } catch (_) { return; }
      const idx = tabsState.findIndex(x => x.id === t.id);
      if (idx < 0) return;
      // 1.28.0: the tab that takes its place is its neighbour as the rail SHOWS it (A–Z, completed last)
      const shown = displayOrder(), di = shown.findIndex(x => x.id === t.id);
      tabsState.splice(idx, 1);
      if (activeId === t.id) {
        activeId = null;
        const next = shown[di + 1] || shown[di - 1];
        renderRail();
        if (next) selectTab(next.id); else { loading = true; ed.setText(""); loading = false; syncEmptyLock(true); }
      } else renderRail();
    }
    async function copyLink(t) {
      let url = null;
      if (opts.linkForTab) { try { url = await opts.linkForTab(t.id); } catch (_) {} }
      if (!url) { try { const u = new URL(window.location.href); u.searchParams.set("tab", t.id); url = u.toString(); } catch (_) { url = t.id; } }
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; }
      catch (_) {
        try {
          const ta = document.createElement("textarea"); ta.value = url; ta.style.position = "fixed"; ta.style.opacity = "0";
          document.body.appendChild(ta); ta.focus(); ta.select(); ok = document.execCommand("copy"); document.body.removeChild(ta);
        } catch (_2) {}
      }
      flashToast(ok ? "Link copied" : "Couldn’t copy link");
    }
    function flashToast(msg) {
      toast.textContent = msg; toast.classList.add("show");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove("show"), 1500);
    }

    /* ---- 1.28.0: sort + filter menu (the rail head's list-filter button). Choices apply live and
       the menu stays open, so the rail can be watched rearranging itself. ---- */
    function setSort(m) { sortMode = m === "az" ? "az" : "manual"; setRailPref("mde-tab-sort", sortMode); renderRail(); }
    function setDoneLast(v) { doneLast = !!v; setRailPref("mde-tab-done-last", doneLast ? "1" : "0"); renderRail(); }
    function sortMenuItem(text, on, run, subHtml) {
      const it = document.createElement("button");
      it.type = "button"; it.className = "mde-tab-menu-item mde-sort-item" + (on ? " on" : "");
      it.setAttribute("role", "menuitemcheckbox"); it.setAttribute("aria-checked", on ? "true" : "false");
      const ck = document.createElement("span"); ck.className = "mde-sort-ck"; ck.innerHTML = TABS_CHECK_ICON; it.appendChild(ck);
      const col = document.createElement("span"); col.className = "mde-sort-txt";
      const main = document.createElement("span"); main.textContent = text; col.appendChild(main);
      if (subHtml) { const sub = document.createElement("span"); sub.className = "mde-sort-sub"; sub.innerHTML = subHtml; col.appendChild(sub); }
      it.appendChild(col);
      it.addEventListener("click", e => { e.stopPropagation(); run(); fillSortMenu(); });
      return it;
    }
    function fillSortMenu() {
      tabMenu.innerHTML = "";
      const head = txt => { const h = document.createElement("div"); h.className = "mde-tab-menu-head"; h.textContent = txt; return h; };
      tabMenu.appendChild(head("Sort"));
      tabMenu.appendChild(sortMenuItem("Your order", sortMode === "manual", () => setSort("manual"), opts.onReorder ? "Drag tabs to rearrange" : ""));
      tabMenu.appendChild(sortMenuItem("Name, A to Z", sortMode === "az", () => setSort("az")));
      const sep = document.createElement("div"); sep.className = "mde-tab-menu-sep"; tabMenu.appendChild(sep);
      tabMenu.appendChild(head("Filter"));
      const g = v => '<span class="mde-sort-glyph">' + (tabGlyphSvg(TAB_ICON_PREFIX + v) || "") + "</span>";
      tabMenu.appendChild(sortMenuItem("Completed tabs last", doneLast, () => setDoneLast(!doneLast), "Tabs marked " + g("check") + " or " + g("scissors")));
    }
    function openSortMenu() {
      const reopen = tabMenu.classList.contains("open") && tabMenu.dataset.for === "__sort";
      closeEmojiPop(); closeTabMenu();
      if (reopen) return;
      tabMenu.dataset.for = "__sort"; tabMenu.setAttribute("role", "menu");
      fillSortMenu();
      tabMenu.classList.add("open"); sortBtn.classList.add("open"); sortBtn.setAttribute("aria-expanded", "true");
      positionPop(tabMenu, sortBtn);
    }

    let searching = false, sQuery = "", sSel = 0, sResults = [];
    const sTextCache = new Map();   // tab id -> { src, plain }
    const RAIL_MAC = /Mac|iPhone|iPad|iPod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "");
    function tabSrcFor(id) {
      if (id === activeId && selectPending == null && !loading) return ed.getText();
      let v = null; if (typeof opts.tabText === "function") { try { v = opts.tabText(id); } catch (_) {} }
      return typeof v === "string" ? v : (seenText[id] != null ? seenText[id] : null);
    }
    function tabPlainFor(id) {
      const src = tabSrcFor(id); if (src == null) return null;
      const c = sTextCache.get(id); if (c && c.src === src) return c.plain;
      let plain = ""; try { plain = ed.plainOf(src); } catch (_) {}
      sTextCache.set(id, { src, plain });
      return plain;
    }
    const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    function runSearch() {
      const order = displayOrder(), terms = sQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) { sResults = order.map(t => ({ t })); return; }
      const named = [], texted = [];
      for (const t of order) {
        const lt = (t.title || "Untitled").toLowerCase();
        if (terms.every(w => lt.includes(w))) { named.push({ t, lead: lt.startsWith(terms[0]) ? 0 : 1 }); continue; }
        const plain = tabPlainFor(t.id); if (!plain) continue;
        const low = plain.toLowerCase();
        if (!terms.every(w => low.includes(w))) continue;
        // the snippet centres on the earliest word found
        let at = -1, hitTerm = terms[0];
        for (const w of terms) { const m = new RegExp(escRe(w), "iu").exec(plain); if (m && (at < 0 || m.index < at)) { at = m.index; hitTerm = w; } }
        texted.push({ t, at, q: hitTerm, plain });
      }
      named.sort((a, b) => a.lead - b.lead);   // stable: display order within each
      sResults = named.concat(texted);
    }
    // text with every search word wrapped in <mark>, built as nodes (never innerHTML)
    function markInto(el, str, terms) {
      if (!terms.length) { el.textContent = str; return; }
      const re = new RegExp(terms.map(escRe).sort((a, b) => b.length - a.length).join("|"), "giu");
      let last = 0, m;
      while ((m = re.exec(str))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        if (m.index > last) el.appendChild(document.createTextNode(str.slice(last, m.index)));
        const mk = document.createElement("mark"); mk.textContent = m[0]; el.appendChild(mk);
        last = m.index + m[0].length;
      }
      if (last < str.length) el.appendChild(document.createTextNode(str.slice(last)));
    }
    function snippetOf(r) {
      const p = r.plain, a = Math.max(0, r.at - 28), b = Math.min(p.length, r.at + 90);
      let sn = p.slice(a, b).replace(/\uFFFC/g, " ").replace(/\s+/g, " ").trim();
      if (a > 0) {   // start on a whole word, unless that would cut into the hit itself
        const ws = sn.search(/\s/);
        sn = "…" + (ws >= 0 && ws < r.at - a ? sn.slice(ws + 1) : sn);
      }
      if (b < p.length) sn = sn.replace(/\s\S*$/, "") + "…";
      return sn;
    }
    function renderResults() {
      runSearch();
      if (sSel >= sResults.length) sSel = Math.max(0, sResults.length - 1);
      const terms = sQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!sResults.length) {
        const none = !tabsState.length;
        const empty = document.createElement("div"); empty.className = "mde-tab-empty" + (none ? "" : " mde-tab-nohit");
        empty.textContent = none ? (opts.emptyLabel || "No documents yet") : "No tabs match";
        railList.appendChild(empty); return;
      }
      sResults.forEach((r, i) => {
        const t = r.t, el = document.createElement("div");
        el.className = "mde-tab mde-tab-hit" + (t.id === activeId ? " active" : "") + (i === sSel ? " kbd" : "") + (r.plain ? " texthit" : "");
        el.dataset.id = t.id; el.title = t.title || "Untitled"; el.setAttribute("role", "option");
        const emo = document.createElement("span"); emo.className = "mde-tab-emoji";
        const svg = tabGlyphSvg(t.emoji); if (svg) emo.innerHTML = svg; else if (t.emoji) emo.textContent = t.emoji; else emo.classList.add("empty");
        el.appendChild(emo);
        const col = document.createElement("span"); col.className = "mde-tab-hitcol";
        const label = document.createElement("span"); label.className = "mde-tab-label";
        markInto(label, t.title || "Untitled", r.plain ? [] : terms);
        col.appendChild(label);
        if (r.plain) { const sn = document.createElement("span"); sn.className = "mde-tab-snip"; markInto(sn, snippetOf(r), terms); col.appendChild(sn); }
        el.appendChild(col);
        el.addEventListener("mousedown", e => e.preventDefault());   // the field keeps focus until a tab opens
        el.addEventListener("click", () => openResult(i));
        railList.appendChild(el);
      });
    }
    function markSel() {
      const rows = railList.querySelectorAll(".mde-tab-hit");
      rows.forEach((r, i) => r.classList.toggle("kbd", i === sSel));
      const r = rows[sSel]; if (r && r.scrollIntoView) r.scrollIntoView({ block: "nearest" });
    }
    async function openResult(i) {
      const r = sResults[i]; if (!r) return;
      sSel = i; markSel();
      await selectTab(r.t.id);
      if (activeId !== r.t.id || selectPending != null) return;
      if (r.plain) {
        // through placeWant, so a host's newer copy or a collab seed landing next cannot undo it;
        // a host with rememberPlace:false gets the plain selection
        const m = ed.firstMatch(r.q);
        if (placeOn) { placeWant = { id: r.t.id, a: m ? m[0] : 0, b: m ? m[1] : 0, q: r.q, reveal: true, selDone: !m, until: performance.now() + 5000 }; if (m) applyPlace(); }
        else if (m) { ed.setSelection(m[0], m[1]); ed.revealAt(m[0]); }
      }
      if (searching) renderRail();
    }
    function openSearch() {
      // a rename in progress commits first (its blur does), or the re-render would drop it mid-edit
      if (renaming && renameCommit) renameCommit();
      if (renaming) return;
      if (collapsed) setCollapsed(false);
      closeTabMenu(); closeEmojiPop();
      if (!searching) {
        searching = true; sSel = 0; sQuery = ""; sInput.value = "";
        // the field grows out of the magnifier to fill the row: start at the button's box
        const hr = railHead.getBoundingClientRect(), br = searchBtn.getBoundingClientRect();
        sField.style.left = Math.round(br.left - hr.left) + "px"; sField.style.right = Math.round(hr.right - br.right) + "px";
        railHead.classList.add("searching");
        void sField.offsetWidth;
        sField.style.left = ""; sField.style.right = "";
        sInput.tabIndex = 0; sClose.tabIndex = 0;
        renderRail();
      }
      sInput.focus({ preventScroll: true }); sInput.select();
    }
    function closeSearch(focusDoc) {
      if (!searching) return;
      searching = false; sQuery = ""; sInput.value = ""; sResults = [];
      railHead.classList.remove("searching");
      sInput.tabIndex = -1; sClose.tabIndex = -1;
      renderRail();
      if (focusDoc) ed.focus();
    }
    sInput.addEventListener("input", () => { sQuery = sInput.value; sSel = 0; renderRail(); });
    sInput.addEventListener("keydown", e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSearch(true); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (sResults.length) { sSel = (sSel + (e.key === "ArrowDown" ? 1 : -1) + sResults.length) % sResults.length; markSel(); }
        return;
      }
      if (e.key === "Enter") { e.preventDefault(); openResult(sSel); }
    });
    // ⌘O / Ctrl+O, when the key is aimed at this editor (or at nothing in particular). Bubble phase
    // and defaultPrevented, like the Find bar's own listener, so a field that handled it wins.
    document.addEventListener("keydown", e => {
      if (e.defaultPrevented || e.altKey || e.shiftKey) return;
      if (!(RAIL_MAC ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey))) return;
      if (!(e.code === "KeyO" || e.key === "o" || e.key === "O")) return;
      if (!container.isConnected) return;   // this rail's page was left (a client-side navigation)
      const tg = e.target;
      if (!(tg === document.body || tg === document.documentElement || container.contains(tg))) return;
      e.preventDefault(); openSearch();
    });

    // ---- drag-to-reorder (HTML5 DnD); only order changes, ids are preserved ----
    function clearDropMarkers() { railList.querySelectorAll(".drop-before,.drop-after").forEach(el => el.classList.remove("drop-before", "drop-after")); }
    function dropBefore(e, el) { const r = el.getBoundingClientRect(); return (e.clientY - r.top) < r.height / 2; }
    function wireDrag(el, t) {
      el.addEventListener("dragstart", e => {
        if (renaming || !canDrag()) { e.preventDefault(); return; }
        dragId = t.id; el.classList.add("dragging"); closeTabMenu(); closeEmojiPop();
        try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); } catch (_) {}
      });
      el.addEventListener("dragend", () => { el.classList.remove("dragging"); clearDropMarkers(); dragId = null; });
    }

    function dropSlot(e) {
      // 1.28.0: with completed tabs last, a drop stays inside the dragged row's own group
      const src = tabsState.find(x => x.id === dragId), srcDone = !!src && inDoneGroup(src);
      const rows = [...railList.querySelectorAll(".mde-tab")].filter(r => {
        if (r.dataset.id === dragId) return false;
        const t = tabsState.find(x => x.id === r.dataset.id);
        return !!t && inDoneGroup(t) === srcDone;
      });
      for (const r of rows) { const b = r.getBoundingClientRect(); if (e.clientY < b.top + b.height / 2) return { el: r, before: true }; }
      return rows.length ? { el: rows[rows.length - 1], before: false } : null;
    }
    railList.addEventListener("dragover", e => {
      if (dragId == null) return;
      e.preventDefault(); try { e.dataTransfer.dropEffect = "move"; } catch (_) {}
      const slot = dropSlot(e); clearDropMarkers();
      if (slot) slot.el.classList.add(slot.before ? "drop-before" : "drop-after");
    });
    railList.addEventListener("dragleave", e => { if (!railList.contains(e.relatedTarget)) clearDropMarkers(); });
    railList.addEventListener("drop", e => {
      if (dragId == null) return;
      e.preventDefault();
      const slot = dropSlot(e); clearDropMarkers();
      if (slot) moveTab(dragId, slot.el.dataset.id, slot.before);
    });
    function moveTab(srcId, targetId, before) {
      const from = tabsState.findIndex(x => x.id === srcId); if (from < 0) return;
      const [item] = tabsState.splice(from, 1);
      let to = tabsState.findIndex(x => x.id === targetId);
      if (to < 0) { tabsState.splice(from, 0, item); return; }
      if (!before) to += 1;
      tabsState.splice(to, 0, item);
      renderRail();
      if (opts.onReorder) try { opts.onReorder(tabsState.map(x => x.id)); } catch (_) {}
    }

    // close popups on outside click / Escape / scroll / resize
    document.addEventListener("mousedown", e => {
      if (!anyPopOpen()) return;
      if (tabMenu.contains(e.target) || emojiPop.contains(e.target)) return;
      if (e.target.closest && e.target.closest(".mde-tab-kebab, .mde-tab-sortbtn")) return;
      closeTabMenu(); closeEmojiPop();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && anyPopOpen()) { closeTabMenu(); closeEmojiPop(); } });
    window.addEventListener("resize", () => { closeTabMenu(); closeEmojiPop(); });
    window.addEventListener("scroll", () => { closeTabMenu(); closeEmojiPop(); }, true);

    const api = {
      setTabs(list, selectId) {
        savePlace();   // a host re-listing the tabs comes back to the same place in the same tab
        tabsState.length = 0;
        for (const t of (list || [])) tabsState.push({ id: t.id, title: t.title || "Untitled", emoji: t.emoji || "", dim: !!t.dim, deletable: t.deletable !== false, comments: t.comments || 0 });
        activeId = null;
        renderRail();
        const first = selectId || (tabsState[0] && tabsState[0].id);
        if (first) selectTab(first); else { loading = true; ed.setText(""); loading = false; syncEmptyLock(true); }
      },
      addTab(t, select) {
        tabsState.push({ id: t.id, title: t.title || "Untitled", emoji: t.emoji || "", dim: !!t.dim, deletable: t.deletable !== false, comments: t.comments || 0 });
        renderRail();
        if (select !== false) selectTab(t.id);
      },
      // per-tab open-comment count badge (host-driven for INACTIVE tabs; the active tab self-updates)
      setCommentCount(id, n) { const t = tabsState.find(x => x.id === id); if (!t) return; t.comments = n | 0; if (id === activeId) updateActiveBadge(); else if (!rowFor(id) && !searching && inDoneGroup(t) && doneFolded) renderRail(); else { const row = rowFor(id); const b = row && row.querySelector(".mde-tab-badge"); if (b) { if (t.comments > 0) { b.textContent = t.comments; b.style.display = ""; } else b.style.display = "none"; } } },
      renameTab(id, title) { const t = tabsState.find(x => x.id === id); if (t) { t.title = title; renderRail(); } },
      setEmoji(id, emoji) { const t = tabsState.find(x => x.id === id); if (t) { t.emoji = emoji || ""; renderRail(); } },
      getTabs() { return tabsState.map(t => ({ id: t.id, title: t.title, emoji: t.emoji, dim: t.dim, deletable: t.deletable })); },
      // 1.28.0: the rail's own search, sort and completed-last filter (the head's buttons and ⌘O)
      openSearch() { openSearch(); },
      closeSearch() { closeSearch(false); },
      getSort() { return sortMode; },
      setSort(m) { setSort(m); },
      getCompletedLast() { return doneLast; },
      setCompletedLast(v) { setDoneLast(v); },
      getDisplayOrder() { return displayOrder().map(t => t.id); },
      // fold / unfold the active tab's headings in the rail (same preference the twisty toggles)
      setOutlineCollapsed(v) { setOutlineCollapsed(!!v); },
      getOutlineCollapsed() { return outlineCollapsed; },
      selectTab,
      // Jump to a heading, switching tabs first if it lives in another one (1.11.0).
      async openHeading(id, slug) {
        if (id && id !== activeId) await selectTab(id);
        if (id && id !== activeId) return false;   // the switch was superseded
        placeWant = null;   // an explicit jump beats the tab's remembered place
        return new Promise(res => requestAnimationFrame(() => res(ed.gotoHeadingSlug(slug))));
      },
      gotoHeadingSlug(slug) { placeWant = null; return ed.gotoHeadingSlug(slug); },
      getActiveId() { return activeId; },
      getText() { return ed.getText(); },
      setText(v) { loading = true; ed.setText(v); loading = false; },
      getPortable(o) { return ed.getPortable(o); },
      getEditor() { return ed; },
      focus() { ed.focus(); },
      // markdown-demotion toggle — delegated to the inner editor so a host settings UI can drive it
      getAcceptMarkdown() { return ed.getAcceptMarkdown(); },
      setAcceptMarkdown(v) { return ed.setAcceptMarkdown(v); },
      toggleAcceptMarkdown() { return ed.toggleAcceptMarkdown(); },

      onChange(cb) { return ed.onChange(cb); },
      onCaret(cb) { return ed.onCaret(cb); },
      onReseed(cb) { return ed.onReseed(cb); },
      applyRemote(i, del, ins) { return ed.applyRemote(i, del, ins); },
      setRemoteCarets(list) { return ed.setRemoteCarets(list); },
      setUndoHandler(u, r) { return ed.setUndoHandler(u, r); },
      getSelection() { return ed.getSelection(); },
      // Appearance — the reader's defaults (one store per page, so any editor's view is the same)
      openAppearance(el) { return ed.openAppearance(el); },
      destroy() { return ed.destroy(); },
      closeAppearance() { return ed.closeAppearance(); },
      getUserPrefs() { return ed.getUserPrefs(); },
      setUserPrefs(p) { return ed.setUserPrefs(p); },
      replaceUserPrefs(p) { return ed.replaceUserPrefs(p); },
    };
    renderRail();
    if (opts.tabs) api.setTabs(opts.tabs, opts.activeId);
    return api;
  }

  /* Static helpers for hosts (e.g. per-tab comment badges without mounting an editor). */
  makeEditor.countComments = function (src) { return countOpenComments(src); };   // open comments with a live anchor
  makeEditor.stripComments = function (src) { return stripCmtSyntax(src); };       // remove all comment/reaction syntax

  makeEditor.layoutCmtCards = layoutCmtCards;   // 1.23.2: the rail's stacking rule, for tests
  makeEditor.normalizeCols = normalizeCols;     // 1.23.3: column-width rounding, for tests
  makeEditor.fitColWidths = fitColWidths;       // 1.23.3: the press-time column fit, for tests
  makeEditor.unescOl = unescOl;                 // 1.23.3: "1\." → "1." for plain views, for tests
  makeEditor.confirmTabDelete = confirmTabDelete; // 1.23.4: the tab Delete confirm (opts.confirmDelete), for tests
  makeEditor.tabQuickIconRows = tabQuickIconRows;         // 1.24.0: the rail's gate for them, for tests
  makeEditor.tabQuickIconCommands = tabQuickIconCommands; // 1.24.0: the palette's quick tab icons, for tests
  makeEditor.paletteFuzzy = paletteFuzzy;                 // 1.24.0: the palette's search scorer, for tests
  makeEditor.linkChipKind = linkChipKind;                 // 1.25.0: which URLs become chips, for tests
  makeEditor.linkChipToken = linkChipToken;               // 1.25.0: "@{link:URL TITLE}", for tests
  makeEditor.parseLinkChip = parseLinkChip;               // 1.25.0: its inverse, for tests
  makeEditor.wcParseLimit = wcParseLimit;                 // 1.26.0: smart word count, a prompt's limit, for tests
  makeEditor.wcH1Index = wcH1Index;                       // 1.26.0: its heading index (H1s + all, 1.27.3), for tests
  makeEditor.wcSectionAt = wcSectionAt;                   // 1.26.0: the caret's section (H1, or a prompted ## option, 1.27.3), for tests
  makeEditor.wcSectionSource = wcSectionSource;           // 1.26.0: its heading / `>` line filter, for tests
  makeEditor.styleMarks = styleMarks;
  makeEditor.styleKeep = styleKeep;                       // 1.25.2: the markers a ranged edit keeps, for tests
  makeEditor.styleSplice = styleSplice;                   // 1.25.2: edit()'s splice for a user edit, for tests
  makeEditor.styleStripOrphans = styleStripOrphans;       // 1.25.2: pasted text loses stray markers, for tests
  makeEditor.styleSweep = styleSweep;                     // 1.25.2: the post-delete sweep, for tests
  makeEditor.countSuggestions = function (src) { return scanSugModel(src).ids.length; };
  makeEditor.suggestions = {
    list: sugList, scan: scanSugModel, plan: sugPlan, apply: sugApply,
    resolve: sugResolve, resolveRange: sugResolveRange, strip: stripSugSyntax,
    fromEdits: sugFromEdits, marker: sugMarker, sidecar: mdsLine,
  };
  makeEditor.headingsOf = headingsOf;     // [{level,title,slug}] — feed "@" heading items from tab bodies the host holds
  makeEditor.headingSlug = headingSlug;   // the slug an "@" heading chip targets
  makeEditor.drefToken = drefToken;       // 2026-12-12: "@{file:TAB#SLUG LABEL}", for tests
  makeEditor.parseDref = parseDref;       // 2026-12-12: its inverse, for tests
  makeEditor.headTargets = headTargets;   // 2026-12-12: a doc's headings with "-2" ordinals, for tests
  makeEditor.drefRank = drefRank;         // 2026-12-12: the menu's prefix / word / substring rank, for tests

  makeEditor.getUserPrefs = getUserPrefs;
  makeEditor.setUserPrefs = p => setUserPrefs(p, "user");
  makeEditor.replaceUserPrefs = p => replaceUserPrefs(p, "host");

  if (typeof window !== "undefined") {
    window.MarkdownEditor = makeEditor;
    window.MarkdownTabs = makeTabs;
    window.MDE_VERSION = MDE_VERSION;   // same stamp the "@ver" easter egg reads; handy for a host footer/console check
  }
