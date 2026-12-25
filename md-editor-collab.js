/* ============================================================================
   TaskCat Docs, live co-editing (optional). Version 2.0.3
   https://github.com/taskcat-dev/taskcat-docs
   MIT License, copyright (c) 2026 TaskCat.

   Connects one editor to a Yjs document. This is the only file that knows about Yjs. You load
   Yjs and create the Y.Doc, a y-protocols Awareness and a provider, then call:

       const binding = MarkdownCollab(editor, {
         ytext,          // doc.getText("t")
         awareness,      // the Awareness for the same doc
         user: { id, name, color },
         undoManager,    // optional; one is made if you leave it out
       });

   The binding: undo(), redo(), getPeers(), isHolding(), on(event, fn), off(event, fn), destroy()
   Events:
     "peers"     the list of people in the document changed
     "engaged"   the editor had text before the shared document's first content arrived, and joining
                 the two changed the editor. onInput did not run for that change, so save here.

   Tabs: a binding belongs to one document. Destroy it and make a new one on every tab change.

   Your edits reach the shared text as one small change each. Other people's changes are applied
   without touching your undo history, so undo only takes back your own work.

   Cursors are sent as positions in the text and also as Yjs relative positions, which stay on the
   same letter while someone types above them. A relative position is only taken when the editor and
   the document agree; otherwise it is sent again after the pending edit is written.
   ============================================================================ */

(function () {
  "use strict";

  // Module-private origin tag for our own transactions. Shared by all bindings in
  // this module — fine, because origin is compared WITHIN each doc, and each editor
  // has its own doc. Our doc's observer skips it (no self-echo); a peer's doc sees a
  // different (relay) origin and applies it.
  var LOCAL_ORIGIN = { mde: "local" };

  // Single-range diff via common prefix/suffix. Returns {index, del, ins} or null.
  // Granularity doesn't matter for convergence — Yjs merges character-level either way.
  function diff(oldStr, newStr) {
    if (oldStr === newStr) return null;
    var oLen = oldStr.length, nLen = newStr.length;
    var min = oLen < nLen ? oLen : nLen;
    var start = 0;
    while (start < min && oldStr.charCodeAt(start) === newStr.charCodeAt(start)) start++;
    var oEnd = oLen, nEnd = nLen;
    while (oEnd > start && nEnd > start && oldStr.charCodeAt(oEnd - 1) === newStr.charCodeAt(nEnd - 1)) { oEnd--; nEnd--; }
    return { index: start, del: oEnd - start, ins: newStr.slice(start, nEnd) };
  }

  // Tiny event emitter for the binding ('peers').
  function emitter() {
    var map = Object.create(null);
    return {
      on: function (evt, cb) { (map[evt] || (map[evt] = [])).push(cb); },
      off: function (evt, cb) { var a = map[evt]; if (!a) return; var i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); },
      emit: function (evt, payload) { var a = map[evt]; if (!a) return; for (var i = 0; i < a.length; i++) { try { a[i](payload); } catch (_) {} } },
      clear: function () { map = Object.create(null); }
    };
  }

  function bindCollab(ed, opts) {
    opts = opts || {};
    var Y = window.Y;
    if (!Y) throw new Error("MarkdownCollab: window.Y (Yjs) is not loaded.");
    var ytext = opts.ytext;
    if (!ytext) throw new Error("MarkdownCollab: opts.ytext (a Y.Text) is required.");
    var ydoc = ytext.doc;
    if (!ydoc) throw new Error("MarkdownCollab: the Y.Text is not attached to a Y.Doc.");
    var awareness = opts.awareness || null;
    var user = opts.user || { id: String(ydoc.clientID), name: "Anon", color: "#386840" };
    var ev = emitter();

    var holding = (ytext.length === 0 && ed.getText() !== "");
    var base = ed.getText();   // while holding: the text the host showed at bind (edits are diffed against it)
    var holdTimer = null;
    var HOLD_MS = (opts.syncTimeout != null) ? +opts.syncTimeout : 3000;
    var last;
    if (holding) {
      last = base;
    } else {
      last = ytext.toString();
      ed.setText(last);
      last = ytext.toString();
    }

    // ---- Local → Y : diff the editor against `last`, write the single range ----
    var offChange = ed.onChange(function (info) {
      if (applyingRemote) return;   // belt & suspenders; applyRemote also gates onChange
      if (holding) return;          // held in the editor until engage() reconciles with the doc
      var cur = ed.getText();
      // A multi-point edit (Find & Replace All) hands us its splices, highest offset first, each
      // valid against the text before it. Written as ONE transaction: one update for every peer
      // (which renders once, see onYText) and one Y.UndoManager item. The single-range diff below
      // would instead delete and re-insert everything between the first and last match, erasing
      // a peer's concurrent typing anywhere in between. Only used when `last` is exactly the
      // text the splices were computed against; otherwise the diff path stays authoritative.
      if (info && info.splices && info.splices.length && info.before === last) {
        ydoc.transact(function () {
          for (var k = 0; k < info.splices.length; k++) {
            var sp = info.splices[k];
            if (sp.del) ytext.delete(sp.at, sp.del);
            if (sp.ins) ytext.insert(sp.at, sp.ins);
          }
        }, LOCAL_ORIGIN);
        last = ytext.toString();
        if (last === cur) { afterDocChange(); return; }
        // belt & suspenders: should never happen, but never let the doc and the editor disagree
      }
      var d = diff(last, cur);
      if (!d) return;
      ydoc.transact(function () {
        if (d.del) ytext.delete(d.index, d.del);
        if (d.ins) ytext.insert(d.index, d.ins);
      }, LOCAL_ORIGIN);
      last = ytext.toString();
      afterDocChange();
    });
    // the text under every caret just moved: publish ours if it was waiting on this write, and
    // re-resolve the peers' relative positions so their highlights move with their characters
    function afterDocChange() {
      if (!awareness || destroyed) return;
      if (pendingPublish) { var s0 = ed.getSelection ? ed.getSelection() : null; if (s0) publishCursor(s0[0], s0[1]); }
      computeFromAwareness(true);
    }

    // ---- Y → Local : translate the Yjs delta to ed.applyRemote ops (left→right) ----
    var applyingRemote = false;
    function onYText(evt) {
      if (evt.transaction.origin === LOCAL_ORIGIN) return;   // our own edit — already in the editor
      if (holding) { engage(); return; }                     // first content: reconcile the whole text, not this delta
      applyingRemote = true;
      try {
        var idx = 0, delta = evt.delta, ops = [];
        for (var i = 0; i < delta.length; i++) {
          var op = delta[i];
          if (op.retain != null) { idx += op.retain; }
          else if (op.insert != null) {
            var ins = (typeof op.insert === "string") ? op.insert : "";
            ops.push({ index: idx, deleteLen: 0, insert: ins }); idx += ins.length;
          } else if (op.delete != null) {
            ops.push({ index: idx, deleteLen: op.delete, insert: "" });
          }
        }
        // one render for the whole update (a peer's Replace All is one update of many ops);
        // an older engine without applyRemoteBatch gets the per-op path it always had
        if (typeof ed.applyRemoteBatch === "function") ed.applyRemoteBatch(ops);
        else for (var j = 0; j < ops.length; j++) ed.applyRemote(ops[j].index, ops[j].deleteLen, ops[j].insert);
      } finally {
        applyingRemote = false;
        last = ytext.toString();
      }
      afterDocChange();
    }
    ytext.observe(onYText);

    // ---- Undo : a Y.UndoManager scoped to OUR origin, wired to the editor's keys ----
    var ownUndo = false, undoManager = opts.undoManager || null;
    if (!undoManager) {
      undoManager = new Y.UndoManager(ytext, { trackedOrigins: new Set([LOCAL_ORIGIN]) });
      ownUndo = true;
    }
    function wireUndo() { ed.setUndoHandler(function () { undoManager.undo(); }, function () { undoManager.redo(); }); }
    // The engine fires onBeforeDiscreteOp before AND after a discrete op (a comment, a reaction, a
    // Replace All) so it becomes its own undo item. Nothing listened until 1.10.0, so within
    // Y.UndoManager's 500 ms capture window such an op merged with the typing around it, and one
    // ⌘Z undid both (the engine's comment at fireBeforeDiscreteOp always assumed this hook).
    var offDiscrete = (typeof ed.onBeforeDiscreteOp === "function")
      ? ed.onBeforeDiscreteOp(function () { try { undoManager.stopCapturing(); } catch (_) {} })
      : function () {};
    // while holding, edits live only in the editor, so the editor's own undo is the right one
    if (!holding) wireUndo();

    // ---- engage: the doc's first content has arrived (or HOLD_MS passed) — reconcile ----
    // S = the shared doc, L = the editor now, base = what the editor showed at bind.
    //   S === L    : the doc already holds exactly what is on screen (e.g. the provider seeded
    //                from the host's copy, which the host kept current as the user typed).
    //   otherwise  : the user's held edit is diff(base, L); the doc's divergence from base is
    //                diff(base, S). The held edit is re-based over the doc's change (a delete
    //                that overlaps the doc's change is dropped; the typed text always survives)
    //                and written to the doc as OUR op; the editor is moved to the result with
    //                applyRemote (no echo, caret rebased).
    function splice(str, d) { return str.slice(0, d.index) + d.ins + str.slice(d.index + d.del); }
    function engage() {
      if (!holding || destroyed) return;
      holding = false;
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      var S = ytext.toString(), L = ed.getText();
      var T = S, changedEditor = false;
      if (S !== L) {
        var mine = diff(base, L);
        if (mine) {
          var p = diff(base, S), m = { index: mine.index, del: mine.del, ins: mine.ins };
          if (p) {
            if (p.index + p.del <= m.index) m.index += p.ins.length - p.del;          // doc change wholly before ours
            else if (m.index + m.del <= p.index) { /* doc change wholly after ours: unchanged */ }
            else { m.index = p.index + p.ins.length; m.del = 0; }                    // overlap: keep our typed text only
          }
          m.index = Math.max(0, Math.min(m.index, S.length));
          m.del = Math.max(0, Math.min(m.del, S.length - m.index));
          T = splice(S, m);
          var toDoc = diff(S, T);
          if (toDoc) {
            ydoc.transact(function () {
              if (toDoc.del) ytext.delete(toDoc.index, toDoc.del);
              if (toDoc.ins) ytext.insert(toDoc.index, toDoc.ins);
            }, LOCAL_ORIGIN);
          }
          T = ytext.toString();
          // the reconcile write is one undo step of its own, never merged with the next keystrokes
          try { undoManager.stopCapturing(); } catch (_) {}
        }
        var toEd = diff(L, T);
        if (toEd) {
          changedEditor = true;
          applyingRemote = true;
          try { ed.applyRemote(toEd.index, toEd.del, toEd.ins); } finally { applyingRemote = false; }
        }
      }
      last = ytext.toString();
      wireUndo();
      // peers were shown our caret in `base` coordinates while we held; republish it against the doc
      if (awareness) {
        var sel2 = ed.getSelection ? ed.getSelection() : [0, 0];
        publishCursor(sel2[0], sel2[1]);
      }
      // Only when the reconcile CHANGED the editor (a peer's newer text merged in): applyRemote
      // fires no onInput, so a host that saves on input must save on this. When the doc simply
      // matched the screen (the usual solo seed) there is nothing new to save, and no event.
      if (changedEditor) ev.emit("engaged", { text: last });
    }
    // Fallback: engage without a Y event ONLY once the doc has actually received something (a
    // cleared doc still carries items/deletes, so its store is non-empty). A doc that has never
    // received anything means nothing arrived yet (a slow join, a lost reply, a ghost presence
    // entry stopping our own seed): engaging then would reconcile against "" and blank the tab,
    // which is this bug again. So keep holding (the editor and the host's solo save stay intact)
    // and check again.
    function holdTick() {
      holdTimer = null;
      if (!holding || destroyed) return;
      if (ydoc.store && ydoc.store.clients && ydoc.store.clients.size > 0) engage();
      else holdTimer = setTimeout(holdTick, HOLD_MS);
    }
    if (holding && HOLD_MS > 0) holdTimer = setTimeout(holdTick, HOLD_MS);

    var pendingPublish = false;
    function relJSON(index, assoc) {
      try { return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, index, assoc)); } catch (_) { return null; }
    }
    function publishCursor(a, b) {
      if (!awareness) return;
      if (b == null) b = a;
      var cur = { a: a, b: b };
      if (!holding && ed.getText() === ytext.toString()) {
        var lo = Math.min(a, b), hi = Math.max(a, b), len = ytext.length;
        lo = Math.max(0, Math.min(lo, len)); hi = Math.max(0, Math.min(hi, len));
        cur.ra = relJSON(lo, 0); cur.rb = lo === hi ? cur.ra : relJSON(hi, -1);
        if (a > b) { var t = cur.ra; cur.ra = cur.rb; cur.rb = t; }   // keep a/b orientation
        pendingPublish = false;
      } else {
        pendingPublish = true;   // the doc has not caught up with the editor yet; onChange re-publishes
      }
      try { awareness.setLocalStateField("cursor", cur); } catch (_) {}
    }
    function resolveRel(json) {
      if (!json) return null;
      try { var abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(json), ydoc); return abs && abs.type === ytext ? abs.index : null; } catch (_) { return null; }
    }
    // a colour another person sent, for a host to paint with: a plain colour or nothing, never something that loads (2.0.3)
    function plainColor(v) {
      v = String(v == null ? "" : v).slice(0, 81).trim();
      return v.length <= 80 && (/^#[0-9a-f]{3,8}$/i.test(v) || /^[a-z]{1,24}$/i.test(v) || /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([\w\s.,%/+-]*\)$/i.test(v) || /^var\(--[\w-]+\)$/.test(v)) ? v : "#7a7f87";
    }
    var offCaret = function () {};
    function computeFromAwareness(caretsOnly) {
      if (!awareness) return;
      var carets = [], peers = [];
      var states = awareness.getStates();
      states.forEach(function (state, clientId) {
        if (!state || !state.user) return;
        peers.push({ id: String(clientId), name: state.user.name, color: plainColor(state.user.color), self: clientId === awareness.clientID });
        if (clientId === awareness.clientID) return;   // never draw our own remote caret
        if (!state.cursor) return;                     // peer hasn't placed a caret yet
        var a = state.cursor.a, b = state.cursor.b;
        var ra = resolveRel(state.cursor.ra), rb = resolveRel(state.cursor.rb);
        if (ra != null) { a = ra; b = (rb != null ? rb : ra); }   // the peer's characters, wherever they are now
        if (a == null) return;
        carets.push({ id: String(clientId), name: state.user.name, color: plainColor(state.user.color), a: a, b: (b == null ? a : b) });
      });
      ed.setRemoteCarets(carets);
      if (!caretsOnly) ev.emit("peers", peers);   // presence did not change on a mere text edit
    }
    function onAwareness() { computeFromAwareness(); }
    if (awareness) {
      awareness.setLocalStateField("user", user);
      offCaret = ed.onCaret(function (a, b) { publishCursor(a, b); });
      awareness.on("change", onAwareness);
      // publish our current caret + render any peers already present
      var sel = ed.getSelection ? ed.getSelection() : [0, 0];
      publishCursor(sel[0], sel[1]);
      computeFromAwareness();
    }

    // ---- Re-baseline on a host setText() (e.g. a tab switch) WITHOUT emitting an op ----
    // setText replaces the editor's whole text but does NOT fire onChange. Without this, `last`
    // would stay at the pre-setText content and the next keystroke would diff against it and
    // clobber the shared Y.Text with the new tab's text (silent data loss for every peer). We
    // reset `last` so a subsequent local edit produces only that edit's op against THIS doc.
    // (This does NOT retarget the binding to a different Y.Text — for true multi-tab collab the
    // host must destroy() + bindCollab() to the new tab's Y.Text; see the file header.)
    var offReseed = (typeof ed.onReseed === "function") ? ed.onReseed(function () {
      if (applyingRemote) return;   // our own applyRemote never calls setText, but be safe
      last = ed.getText();
      if (holding) base = last;     // a host setText while holding replaces the baseline, it is not a user edit
      if (awareness) {
        var s = ed.getSelection ? ed.getSelection() : [0, 0];
        awareness.setLocalStateField("cursor", { a: s[0], b: s[1] });
      }
    }) : function () {};

    function getPeers() {
      if (!awareness) return [];
      var peers = [];
      awareness.getStates().forEach(function (state, clientId) {
        if (state && state.user) peers.push({ id: String(clientId), name: state.user.name, color: plainColor(state.user.color), self: clientId === awareness.clientID });
      });
      return peers;
    }

    var destroyed = false;
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      try { offChange(); } catch (_) {}
      try { offCaret(); } catch (_) {}
      try { offReseed(); } catch (_) {}
      try { offDiscrete(); } catch (_) {}
      try { ytext.unobserve(onYText); } catch (_) {}
      try { ed.setUndoHandler(null, null); } catch (_) {}
      if (awareness) {
        try { awareness.off("change", onAwareness); } catch (_) {}
        try { awareness.setLocalState(null); } catch (_) {}   // drop our presence + cursor from peers
      }
      try { ed.setRemoteCarets([]); } catch (_) {}
      if (ownUndo) { try { undoManager.destroy(); } catch (_) {} }
      ev.clear();
    }

    return {
      isHolding: function () { return holding; },
      undo: function () { undoManager.undo(); },
      redo: function () { undoManager.redo(); },
      getPeers: getPeers,
      undoManager: undoManager,
      on: ev.on,
      off: ev.off,
      destroy: destroy,
    };
  }

  if (typeof window !== "undefined") window.MarkdownCollab = bindCollab;
})();
