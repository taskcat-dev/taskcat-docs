# Reference

- [One document: `MarkdownEditor`](#one-document-markdowneditor)
- [Saving, and switching documents](#saving-and-switching-documents)
- [Document tabs: `MarkdownTabs`](#document-tabs-markdowntabs)
- [Themes and colors](#themes-and-colors)
- [Comments and suggested edits](#comments-and-suggested-edits)
- [Several people in one document](#several-people-in-one-document)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [What the text looks like](#what-the-text-looks-like)
- [Good to know](#good-to-know)

## One document: `MarkdownEditor`

```js
const editor = MarkdownEditor(surfaceElement, options);
```

`surfaceElement` is an empty `<div class="md-surface" contenteditable="true">` inside a scrolling `<div class="editor-stage">`. The `contenteditable` is yours to add; without it nobody can type.

### Options

Everything is optional.

| Option | What it does |
| --- | --- |
| `onInput()` | Runs after every change somebody makes, and not when you call `setText`. Wait for a pause before saving. |
| `onSave()` | Runs on Cmd or Ctrl + S. |
| `toolbar` | `true` shows the built-in toolbar. Off by default. It is placed inside `.editor-stage`, above the text, and scrolls sideways when there is no room for every button. |
| `readOnly` | `true` shows the document without letting anyone change it. Leave `contenteditable` off the surface as well; `MarkdownTabs` does that for you. It is set once, when the editor is made. |
| `people` | `[{ name, email, accent? }]`, offered when somebody types `@`. |
| `themes` | `false` leaves only light, dark and automatic. Automatic follows the person's system and is the default. |
| `onThemeChange(id, mode)` | Runs when a theme is picked. `mode` is `"light"` or `"dark"`. |
| `userPrefs`, `onUserPrefsChange(prefs)` | The reader's own settings: theme, text size, page color, width. They are kept in `localStorage` unless you pass these to store them with an account. |
| `imageUpload(file)` | Return the address to store for a pasted or dropped image. Without it, images go into the text as data URIs. |
| `resolveImageSrc(src)` | Turn a stored image address into one the browser can load. |
| `fileSearch(query)`, `fileLabel(target)`, `onOpenFile(target)` | Offer your app's own files or pages when somebody types `@`. `fileSearch` returns `[{ id, label, sub? }]`, or a promise of it. |
| `onOpenLink(href)` | Handle a clicked link yourself. Return `false` to open it in a new tab as usual. |
| `resolveLink(url, kind)`, `linkPreviews` | Supply a title for a link chip. `linkPreviews: false` stops the editor from asking YouTube for a title or a thumbnail. |
| `paletteCommands()` | Return `[{ id, title, run, group?, keywords? }]` to add your own rows to the command list. |
| `atCommands` | `[{ name, label?, sub?, run }]`, extra actions on the `@` menu. They appear once two letters of the name are typed. |
| `onHistory()` | Adds a Version history button that calls this. |
| `onExportPdf()` | Adds an Export to PDF command that calls this. |
| `exportName` | File name for exported markdown: a string, or a function that returns one. |
| `docRef` | `{ label, value }`, or a list of them: adds commands such as Copy link. |
| `fontList` | Extra font names for the font menu: a list, or a function that returns one. |
| `wordCount`, `toc`, `tocButton` | `false` hides the word count, the table of contents, or its button. |
| `comments`, `user`, `resolveAvatar` | See [Comments and suggested edits](#comments-and-suggested-edits). |

### Methods

| Method | What it does |
| --- | --- |
| `setText(markdown)`, `getText()` | Load and read the document. Text nobody has edited comes back exactly as you gave it, apart from Windows line endings, which become `\n`. `setText` clears the undo history. |
| `getPortable()` | The document as plain CommonMark with GitHub tables. Hidden notes become HTML comments. |
| `getClean({ html })` | The words alone, or as formatted HTML with `html: true`. Hidden notes are left out. |
| `focus()`, `destroy()` | Put the cursor in the editor; clean up when you remove it. |
| `cmd(name)` | Run a command from your own button: `bold`, `italic`, `underline`, `strike`, `code`, `h1`, `h2`, `h3`, `bullets`, `numbers`, `task`, `quote`, `link`, `image`, `rule`, `table`, `clearfmt`, `undo`, `redo`, `find`, `replace`. Call it on `mousedown` with `preventDefault()`, so the selection stays. |
| `getFormats()` | What is on at the cursor, to light up your own buttons. |
| `applyStyle({ c, bg, f, sz, u })`, `clearStyle()` | Text color, highlight, font, size and underline. |
| `insertImage(src, name)` | Add an image at the cursor. |
| `find(query, options)`, `replaceAll(text)`, `closeFind()` | Drive the find bar. |
| `wordCount()` | `{ words, chars, charsNoSpaces }`. |
| `getOutline()`, `gotoHeading(index)` | The headings, and a way to jump to one. |
| `setTheme(id)`, `setThemeMode(mode)`, `getTheme()`, `listThemes()`, `listPalettes()` | See [Themes and colors](#themes-and-colors). |
| `getUserPrefs()`, `setUserPrefs(patch)`, `replaceUserPrefs(all)` | The reader's settings. |
| `setZoom(z)`, `getZoom()` | From `0.5` to `2`. |
| `openPalette()`, `openAppearance()`, `openThemes()` | Open a menu from your own button. |

## Saving, and switching documents

The editor never saves anything by itself. `getText()` gives you the text and the rest is yours.

If your app shows several documents in one `MarkdownEditor`, save the old one before you load the next. Otherwise a save that is still waiting for a pause can store one document's text under another one's name. The order that works:

```js
async function open(id) {
  const text = await loadFromServer(id);
  save();                     // sends what was typed, under the document it was typed in
  current = id;
  editor.setText(text);
  saved = editor.getText();   // so the next save can tell whether anything changed
}
```

[`examples/your-own-list.html`](../examples/your-own-list.html) has the whole thing, including somebody clicking quickly between documents. `MarkdownTabs` is the other way: it keeps the list for you and asks for each document as it is opened.

When the page closes, an ordinary `fetch` may be cut off. Add `keepalive: true` to that last save. Browsers limit those to 64 KB, and pasted images count unless you pass `imageUpload`.

## Document tabs: `MarkdownTabs`

```js
const tabs = MarkdownTabs(container, {
  tabs: [{ id: "first", title: "First page" }],
  activeId: "first",
  toolbar: true,
  loadTab: (id) => fetchMarkdown(id),            // text, or a promise of it
  onTabInput: (id) => saveSoon(id, tabs.getText()),
});
```

Give `container` a height. In a narrow space the list of tabs becomes a drawer.

You own the ids and the storage. An action appears in a tab's menu only when you pass its function. All the options above work here too.

| Option | What it does |
| --- | --- |
| `loadTab(id)` | Required. Returns the tab's markdown, or a promise of it. |
| `onTabInput(id)`, `onTabSave(id)` | The tab changed; the person pressed Cmd or Ctrl + S. |
| `onSelect(from, to)` | The person moved to another tab. |
| `onAddTab()` | Create a document and return `{ id, title }`. |
| `onRename(id, title)`, `onReorder(ids)`, `onSetEmoji(id, icon)` | Save the new title, order or icon. Icons are stored as `lucide:name`. |
| `onDuplicate(id)` | Copy a document and return `{ id, title }` with a new id. |
| `onDelete(id)` | Delete a document. Return `false` to refuse. |
| `linkForTab(id)` | The address that Copy link puts on the clipboard. |
| `outline` | `false` hides the headings under the open tab. |
| `railTitle` | The heading above the tabs. |

Methods: `getText()`, `setText()`, `selectTab(id)`, `getActiveId()`, `getTabs()`, `setTabs(list, activeId)`, `addTab(tab, select)`, `renameTab(id, title)`, and `getEditor()` for everything in the first section.

## Themes and colors

| | Ids |
| --- | --- |
| Plain | `auto`, `light`, `dark`, `zen` |
| With character | `sakura`, `snapshot`, `expressive`, `cutout`, `zine`, `matrix`, `redline`, `blueprint` |

The theme belongs to the reader and is never written into a document. Decorations stay out of the text, hold still when the person's system asks for reduced motion, and can be stopped with the Motion switch at the bottom of the Themes window.

Every theme comes in light and dark, and can follow the person's system. A theme's own id means the version it was designed in first: dark for `zen`, `matrix`, `redline` and `blueprint`, light for the rest. Add `-light`, `-dark` or `-auto` for another, as in `sakura-dark`, `matrix-light` or `zen-auto`. `setThemeMode("dark")` switches between them and keeps the theme.

`expressive` also has ten color palettes. `listPalettes()` names them, and `setUserPrefs({ palette: "lagoon" })` picks one.

To restyle the plain themes, set these variables on `:root`, after `md-editor.css`:

| Variable | Colors or sets |
| --- | --- |
| `--mde-green` | The accent: buttons that are on, checkboxes, table headers |
| `--mde-green-deep` | Headings, unless you set `--mde-h-color` |
| `--mde-on-green` | Text on top of the accent |
| `--mde-leaf`, `--mde-leaf-line` | A pale tint of the accent, and its border |
| `--mde-paper`, `--mde-card` | The page, and menus and cards on top of it |
| `--mde-ink`, `--mde-ink-soft`, `--mde-ink-faint` | The text, and two quieter shades for labels |
| `--mde-hairline` | Thin lines |
| `--mde-sans` | The font of the text and the toolbar |
| `--mde-hfont` | The font of the headings |
| `--mde-mono` | The font of code |
| `--mde-link`, `--mde-caret`, `--mde-selection-bg` | Links, the cursor, selected text |

The dark look has its own set of colors, so yours need setting twice more: once for people who pick dark, and once for those whose system is dark.

```css
:root.mde-dark, :root.mde-dark body { --mde-green: #7fb0ff; --mde-paper: #10151c; }
@media (prefers-color-scheme: dark) {
  :root:not(.mde-light):not(.mde-dark), :root:not(.mde-light):not(.mde-dark) body { --mde-green: #7fb0ff; --mde-paper: #10151c; }
}
```

If your app is never dark, call `editor.setTheme("light")`.

A highlight somebody picks keeps the color they picked in every theme. When the text on it would be hard to read, the text turns dark or light instead.

On paper every theme prints dark text on white, without the toolbar and tabs. Two things are up to your page: hide its own menus for print, and if it cuts off what doesn't fit the window (`overflow: hidden` on a box of fixed height), let that box grow, or only the first screenful is printed.

```css
@media print {
  .my-sidebar { display: none; }
  .my-app { height: auto; overflow: visible; }
}
```

To color the rest of your page to match a theme, look for `html[data-mde-theme]` (and `data-mde-mode`, which is `light` or `dark`) and read `--mde-theme-paper`, `--mde-theme-card`, `--mde-theme-ink` and `--mde-theme-line`.

## Comments and suggested edits

`comments: true` with `user: { id, name }` turns on comments and emoji reactions. They are stored in the document's own text, so they need no extra tables. `MarkdownEditor.stripComments(text)` removes them.

Suggested edits work like the ones in Google Docs: in the command list, choose **Suggesting mode**. They are kept in the text as well, until somebody accepts or rejects them.

## Several people in one document

`md-editor-collab.js` connects the editor to [Yjs](https://github.com/yjs/yjs). You bring Yjs, its awareness object and a server or provider; this file handles the text, the cursors and undo.

```js
const binding = MarkdownCollab(editor, {
  ytext: doc.getText("t"),
  awareness,
  user: { id: "42", name: "Mina", color: "#1f6feb" },
});
binding.on("peers", (people) => { /* show who is here */ });
binding.destroy();
```

With tabs, destroy the binding and make a new one each time the person changes tab.

## Keyboard shortcuts

On Windows and Linux, use Ctrl for Cmd and Alt for Option.

| Keys | Action |
| --- | --- |
| Cmd + B, I, U | Bold, italic, underline |
| Cmd + Shift + X | Strikethrough |
| Cmd + E | Code |
| Cmd + K | Link |
| Cmd + \ | Clear formatting |
| Cmd + Option + 0 to 3 | Normal text, or heading 1 to 3 |
| Cmd + Shift + 7, 8, 9 | Numbered list, bullets, checklist |
| Cmd + [ and ] | Indent less, indent more |
| Cmd + F | Find |
| Cmd + Shift + C | Word count |
| Option + / | Every command, searchable |

Typing markdown works too: `# `, `- `, `1. `, `> ` and `**bold**` turn into the real thing.

## What the text looks like

Standard markdown: headings, bold, italic, strikethrough, code, links, images, lists, checklists, quotes, rules and GitHub tables. Callout blocks are written the way GitHub writes its alerts, with more labels and an optional title:

```
> [!note] A title
> The text of the note.
```

The additions, all hidden from the person writing:

| Written as | Means |
| --- | --- |
| `@{s:c=#c0392b;bg=#fff3a3;f=georgia;sz=1.2;u=1}text@{/s}` | Color, highlight, font, size, underline |
| `@{date:2027-01-15}`, `@{person:Name}`, `@{file:target}` | Chips |
| `%%cols:55,20,25%%` | Column widths for the table on the next line |
| `![alt](src)%%img:w=50;align=center%%` | Image size and position |
| `%%doc:key=value%%` | The document's own fonts and colors |
| `%%anything else%%`, `<!-- anything -->` | A note that shows only when the cursor is on its line |

## Good to know

- Treat a document from someone you don't know like any other user content, and keep your page's Content Security Policy on. On screen and in `getClean()`, the editor escapes text and refuses `javascript:` links. `getText()` and `getPortable()` return markdown as it was written, so clean the HTML if another tool turns that markdown into a page.
- Comments, and the names on them, are part of the document's text, so anyone who can edit a document can change them.
- If two people can open the same document without live co-editing, check for a newer copy before you overwrite it.
- Call `destroy()` when your app removes the editor from the page.
