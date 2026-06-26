# xml-editor — Quick Start

Get up and running in minutes.

---

## 1. Install

```bash
# Global install from npm
npm install -g xml-editor

# OR from source
git clone https://github.com/isocialPractice/xml-editor.git
cd xml-editor
npm install && npm run build && npm link
```

---

## 2. Verify install

```bash
xml-editor --version
# xml-editor v1.0.0

xml-editor --help
```

---

## 3. Set your default editor (first run)

If no editor is configured, xml-editor will prompt you automatically. To set it up in advance:

```bash
xml-editor --set-default
```

Example session:

```
Select editor to use as default for xml-editor:

  1. nano
  2. vim

> nano

The default terminal for this application has been set to `nano`. To change this run `xml-editor --set-default`.
```

---

## 4. Open an XML file

```bash
xml-editor file.xml
```

The pager opens. Example output for `tests/sample/test.xml`:

```
1 section -----
   1a title:
     JS Overview Basics

   1b listTitle:
     JavaScript Introduction

   1c paragraph:
     Open JS Full Reference page &lt;a href="/Reference/JS-Full.html" ...

   1d one:
     Can Change HTML Content: &lt;br&gt;&lt;hr&gt;&lt;pre&gt;&lt;div class=&quot;w3-code ...

2 section -----
   2a title:
     JS Overview Basics
   ...

------------------------------------------------------------------------------------------
*** INSTRUCTIONS ***
Navigate ordered list with arrow keys, scroll wheel, or PgUp or PgDown keys.
Input prepended digit character label to open in terminal editor.
q = Quit; [0-9]+[a-z]+ = Open tag (e.g. 2d); [0-9]+[a-z]+,{1,} = Open multiple; Enter = Execute
------------------------------------------------------------------------------------------
>
```

---

## 5. Edit a tag

At the prompt, type the label of the tag you want to edit, then press Enter.

**Example:** Edit the `one` element in the first section:

```
> 1d
```

Your terminal editor opens with the full raw content of tag `1d`:

```
Can Change HTML Content: &lt;br&gt;&lt;hr&gt;&lt;pre&gt;&lt;div class=&quot;w3-code notranslate jsHigh&quot;&gt; document.getElementById(&quot;demo&quot;).innerHTML = &quot;Hello JavaScript&quot;;&lt;/div&gt;&lt;/pre&gt;&lt;br&gt;...
```

Make your edit — for example, change `Can Change HTML Content` to `Can Edit HTML Content`.

Save and quit the editor (`Ctrl+O`, `Enter`, `Ctrl+X` in nano; `:wq` in vim).

The XML file is updated immediately. The pager reopens showing the updated content.

---

## 6. Edit multiple tags at once

Separate labels with commas. Each tag opens one at a time:

```
> 1d,2d
```

Tag `1d` opens first. After you save and quit, tag `2d` opens automatically.

---

## 7. Open a tag directly (skip the pager)

Use `-o` / `--open` to jump straight into an editor without navigating the pager:

```bash
xml-editor file.xml --open 1a
```

Use `-m` / `--open-multiple` to open several tags in sequence:

```bash
xml-editor file.xml --open-multiple 1a,1b
```

Each tag opens one at a time, exactly as when selecting from the pager prompt.

---

## 8. Quit

```
> q
```

Then press **Enter**.

---

## 9. Use a different editor for one session

```bash
xml-editor --editor vim file.xml
```

---

## Test files

The sample XML used in the examples lives at:

```
tests/sample/test.xml
```

To run the test suite:

```bash
npm test
```

This copies `tests/sample/test.xml` → `tests/test.xml` automatically before the tests run.

---

## Next steps

- See [README.md](./README.md) for the full option reference and architecture details.
- Report issues at https://github.com/isocialPractice/xml-editor/issues
