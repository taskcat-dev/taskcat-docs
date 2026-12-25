# TaskCat Docs

A markdown editor for the web that feels like a word processor. The person writing sees bold text, real tables and checkboxes. Your app gets plain markdown.

**[Try it in your browser](https://claude.ai/artifact/8ouU6nrsXVD9r7NRZBcLaW)**

![The editor, with a toolbar, three document tabs, a checklist, a note block and a table](docs/editor.png)

- One script and one stylesheet, with no dependencies, no build step and no server
- Toolbar, keyboard shortcuts and a searchable list of every command
- Tables you can edit and resize, checklists, images, callout blocks, colors, fonts and highlights
- Document tabs, an outline, find and replace, word count
- Light, dark and eight themes with some personality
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

Two working pages to copy from. Clone the repo and open them; they need no server.

- [`examples/single.html`](examples/single.html) is one document with a toolbar
- [`examples/tabs.html`](examples/tabs.html) is the full editor with document tabs

## Let an AI add it for you

Give Claude, or whichever coding assistant you use, this repo and tell it where the editor belongs. Something like:

> Add the editor from https://github.com/taskcat-dev/taskcat-docs to my app. Start from examples/tabs.html and read docs/reference.md. Load each document's text from my database and save it back when it changes. Match my app's colors and fonts.

## Make it look like your app

Every color and font is a CSS variable. Set them on `:root`, because the menus are attached to the page and not to the editor:

```css
:root {
  --mde-green: #1f6feb;        /* the accent */
  --mde-leaf: #eaf2ff;         /* its pale tint */
  --mde-paper: #ffffff;        /* the page */
  --mde-ink: #1b1f24;          /* the text */
  --mde-hfont: Georgia, serif; /* headings */
}
```

![The same document in eight themes](docs/themes.png)

The eight themes are on whenever the toolbar or the tabs are. Pass `themes: false` if your app already has a look and you only want light and dark.

## What ends up in the file

Headings, bold, lists, tables, links, checkboxes and quotes are ordinary markdown. A few things markdown has no way to write are kept as small tags in the same text, hidden while you edit:

| In the editor | In the text |
| --- | --- |
| Colored text | `@{s:c=#c0392b}red@{/s}` |
| A date | `@{date:2027-01-15}` |
| A person | `@{person:Mina Okafor}` |
| Column widths | `%%cols:34,30,36%%` above the table |
| A private note | `%%only visible when you click the line%%` |

`editor.getPortable()` returns the same document without any of them, for apps that expect plain CommonMark. There is also an **Export portable markdown** command.

## Privacy

There is no tracking and no account. The editor saves a few preferences, such as the theme and zoom, in the browser's `localStorage`.

It contacts one outside service. If somebody turns a YouTube address into a chip, it asks YouTube for the video's title, and shows the thumbnail when you point at the chip. `linkPreviews: false` turns off the title request.

## More

[docs/reference.md](docs/reference.md) covers the options, methods, tabs, themes, shortcuts and live co-editing.

## License

[MIT](LICENSE). The icons are from [Lucide](https://lucide.dev); see [THIRD_PARTY.md](THIRD_PARTY.md).
