# TaskCat Docs

A markdown editor for the web that feels like a word processor. The person writing sees bold text, real tables and checkboxes. Your app gets plain markdown.

**[Try it in your browser](https://claude.ai/artifact/8ouU6nrsXVD9r7NRZBcLaW)**

![The editor, with a toolbar, three document tabs, a checklist, a note block and a table](docs/editor.png)

- One script and one stylesheet, with no dependencies, no build step and no server
- Toolbar, keyboard shortcuts and a searchable list of every command
- Tables you can edit and resize, checklists, images, callout blocks, colors, fonts and highlights
- Document tabs, an outline, find and replace, word count
- Eight themes with some personality on top of the plain look, all of them in light and dark
- Optional extras: comments, suggested edits, and several people typing in one document

## Quick start

Copy `md-editor.js` and `md-editor.css` next to your page. Then:

```html
<link rel="stylesheet" href="md-editor.css">

<div class="editor-stage" style="height: 100vh; overflow: auto">
  <div class="md-surface" id="page" contenteditable="true"></div>
</div>

<script src="md-editor.js"></script>
<script>
  const editor = MarkdownEditor(document.getElementById("page"), {
    toolbar: true,
    onInput: () => {
      // runs after every change; wait for a pause in the typing before you save
    },
  });

  editor.setText("# Hello\n\nStart typing.");   // load
  editor.getText();                               // the markdown to save
</script>
```

Three working pages to copy from. Clone the repo and open them; they need no server.

- [`examples/single.html`](examples/single.html): one document with a toolbar
- [`examples/tabs.html`](examples/tabs.html): the full editor, with its own list of documents as tabs
- [`examples/your-own-list.html`](examples/your-own-list.html): for an app that already has a list of documents and a server

## Let an AI add it for you

Give Claude, or whichever coding assistant you use, this repo and tell it where the editor belongs. Something like:

> Add the editor from https://github.com/taskcat-dev/taskcat-docs to my app. Read docs/reference.md and start from whichever page in examples/ is closest. Load each document's text from my database and save it back when it changes. Match my app's colors and fonts.

## Make it look like your app

Every color and font is a CSS variable. Set them on `:root`, after `md-editor.css`. The menus are attached to the page and not to the editor, so variables set on the editor alone would miss them.

```css
:root {
  --mde-green: #1f6feb;              /* the accent */
  --mde-green-deep: #14499c;         /* headings, and the accent when pointed at */
  --mde-leaf: #eaf2ff;               /* a pale tint of the accent */
  --mde-paper: #ffffff;              /* the page */
  --mde-ink: #1b1f24;                /* the text */
  --mde-sans: Verdana, sans-serif;   /* the text's font */
  --mde-hfont: Georgia, serif;       /* the headings' font */
}
```

Colors set this way apply to the light look. [The reference](docs/reference.md#themes-and-colors) shows how to set the dark ones.

![The same document in eight themes, each in light and dark](docs/themes.png)

The eight themes are on whenever the toolbar or the tabs are. If your app already has a look, pass `themes: false`, and `editor.setTheme("light")` if it is never dark.

## What ends up in the file

Headings, bold, lists, tables, links, checkboxes and quotes are ordinary markdown. A few things markdown has no way to write are kept as small tags in the same text, hidden while you edit:

| In the editor | In the text |
| --- | --- |
| Colored text | `@{s:c=#c0392b}red@{/s}` |
| A date | `@{date:2027-01-15}` |
| A person | `@{person:Mina Okafor}` |
| Column widths | `%%cols:34,30,36%%` above the table |
| A private note | `%%only visible when you click the line%%` |

`editor.getPortable()` returns the same document as plain CommonMark, for apps that expect it. Colors and column widths are dropped, dates and people become ordinary words, and private notes become HTML comments (`<!-- like this -->`), which a reader can find in the page source. Use `editor.getClean()` when the notes must not leave. There is also an **Export portable markdown** command.

## Privacy

There is no tracking and no account. The editor saves a few preferences, such as the theme and zoom, in the browser's `localStorage`.

The editor itself contacts one outside service, YouTube. When somebody pastes a YouTube address, it asks for the video's title, so it can offer to show the link as a chip. Pointing at that chip loads the video's thumbnail. `linkPreviews: false` turns off both.

As on any web page, an image in a document is loaded from wherever its address points.

## More

[docs/reference.md](docs/reference.md) covers the options, methods, tabs, themes, shortcuts and live co-editing.

## Changes and problems

This repo is exported from the project the editor is developed in, so pull requests can't be merged here directly. Good ones are applied by hand and arrive with the next version. For a security problem, please use **Report a vulnerability** on the Security tab instead of a public issue.

## License

[MIT](LICENSE). The icons are from [Lucide](https://lucide.dev); see [THIRD_PARTY.md](THIRD_PARTY.md).
