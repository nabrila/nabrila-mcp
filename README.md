# Nabrila MCP server

[![npm](https://img.shields.io/npm/v/@nabrila/mcp.svg)](https://www.npmjs.com/package/@nabrila/mcp)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/nabrila/nabrila-mcp/blob/main/LICENSE)
[![CI](https://github.com/nabrila/nabrila-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/nabrila/nabrila-mcp/actions/workflows/ci.yml)
[![nabrila/nabrila-mcp MCP server](https://glama.ai/mcp/servers/nabrila/nabrila-mcp/badges/score.svg)](https://glama.ai/mcp/servers/nabrila/nabrila-mcp)

Opens Nabrila bug reports on your machine, so Claude Code, Cursor or any MCP
client can read them: the tester's note, the widget they pointed at with its
`file:line` (Flutter apps only), steps to reproduce, the timeline of taps, routes, HTTP calls and
logs, the screenshot and the replay.

**[Try it with the example report](https://nabrila.com/en/r/example)** ·
[Docs](https://nabrila.com/en/docs/coding-agents) ·
[Nabrila for Flutter](https://nabrila.com/en/docs/flutter-sdk) ·
[Nabrila for React Native](https://nabrila.com/en/docs/react-native-sdk)

## Reports are opened on your machine

Nabrila reports are encrypted on the tester's phone (AES-256-GCM). On the Free
plan the key exists only in the link fragment,
`https://nabrila.com/r/<id>#k=<key>`, and browsers never send the fragment to
a server. On paid plans Nabrila also keeps a copy of the key so the team can
open reports from the inbox, unless the app sets `keepKeyOnDevice: true`.

This server runs on your machine. `open_report` downloads the encrypted file
by id and decrypts it locally with the key from `#k=`. This server never sends
the key or the decrypted report to Nabrila. Your agent sees what the tools return
and sends it to its model provider, like any other MCP output.

## Install

Requires Node.js 20 or newer. Your MCP client starts the server with `npx`, so
there is nothing to install globally.

**Claude Code:**

```sh
claude mcp add --scope user nabrila -- npx -y @nabrila/mcp
```

`--scope user` has it in every project; leave it out to add it only to the
current one.

**Any other client** takes this standard configuration:

```json
{
  "mcpServers": {
    "nabrila": {
      "command": "npx",
      "args": ["-y", "@nabrila/mcp"]
    }
  }
}
```

<details>
<summary>Cursor</summary>

Add the standard configuration to `~/.cursor/mcp.json` (all projects) or
`.cursor/mcp.json` (one project).

</details>

<details>
<summary>VS Code</summary>

```sh
code --add-mcp '{"name":"nabrila","command":"npx","args":["-y","@nabrila/mcp"]}'
```

Or add it to `.vscode/mcp.json`, where the key is `servers`:

```json
{
  "servers": {
    "nabrila": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@nabrila/mcp"]
    }
  }
}
```

</details>

<details>
<summary>Claude Desktop</summary>

Add the standard configuration to `claude_desktop_config.json`
(`~/Library/Application Support/Claude/` on macOS,
`%APPDATA%\Claude\` on Windows) and restart the app.

</details>

<details>
<summary>Windsurf</summary>

Add the standard configuration to `~/.codeium/windsurf/mcp_config.json`.

</details>

<details>
<summary>Codex</summary>

```sh
codex mcp add nabrila -- npx -y @nabrila/mcp
```

</details>

On Windows, clients that cannot start `npx` directly need
`"command": "cmd"` and `"args": ["/c", "npx", "-y", "@nabrila/mcp"]`.

**Try it now, no account:** ask your agent to open
`https://nabrila.com/en/r/example`.

Then, with a real report: _"Open https://nabrila.com/r/…#k=… and fix the bug."_

## Tools

| Tool | What it returns |
| --- | --- |
| `open_report(link)` | Downloads and decrypts the report; returns a compact summary: app, version, device, kind, the tester's note, the pointed element with its source location, context, numbered steps to reproduce, event and failure counts, the first failure, the slowest things measured on the phone, and whether there is a screenshot and a replay. |
| `get_events(id, kind?, only_errors?)` | The timeline, each event numbered `#n`, with full stack traces and the moments the app froze. A trace that repeats is printed once, and the later events name the event above that has it. `kind` is `tap`, `navigation`, `http` or `log`; `only_errors` keeps 4xx/5xx and unanswered requests, error logs and exceptions. |
| `get_request(id, index)` | One HTTP request (`#n`): URL, status, timing, sizes, request and response headers and body previews (redacted on the phone), and an equivalent `curl`. |
| `get_performance(id)` | How the app ran on the tester's phone: freezes (and whether the UI thread was building, drawing or busy with other code), slow answers to a tap, rough scrolling, screens and requests that took long, requests repeated in a burst or made one after another, memory and app start. Each with its screen, its time `t`, its level and what came just before, plus one line per screen. Needs an SDK that measures the app; in other reports only the requests are judged. |
| `get_screenshot(id)` | The screenshot (PNG or JPEG, with the tester's drawings) as image content. |
| `get_replay(id)` | Writes the replay to a private temp folder (`<tmp>/nabrila-mcp-<session>/<id>/`, mode `700`) and returns the paths with each frame's time `t` on the same clock as the events. MP4 replays list `t -> video time` for `ffmpeg`; still-frame replays also return up to 6 evenly spaced frames as images. |
| `get_flow(id)` | A draft [Maestro](https://maestro.mobile.dev/) flow with the tester's steps, to reach the screen of the report: taps by text (or by position when the element has none), swipes and the phone's back button. What the report hides or does not know (a PIN, typed text, a signed-in session) is left as a `TODO`, with notes on what to check before running it. |
| `get_changes(id, repo?, path?)` | What changed since the tester's build: commits after it, the last commits in it, the files changed and, with `path`, that diff. Runs `git` in your checkout (the server's folder by default, or a folder inside it: anything outside is refused); the output is fenced as data, like report content. Needs builds that carry their commit: `--dart-define=NABRILA_COMMIT=$(git rev-parse HEAD)` in Flutter, or the `commit` option of `Nabrila.start` in React Native. |
| `symbolize(id \| stack_trace, debug_info_path, index?)` | Runs `flutter symbolize` on the report's obfuscated stack traces (or on a given one) and returns them with `file:line` frames. |

`id` is the report id shown by `open_report`; the full link works too. Opened reports stay in memory (up to 20) until the server stops; `get_replay` also writes the replay to a private temp folder.

## Try it on Glama

The server is listed on [Glama](https://glama.ai/mcp/servers/nabrila/nabrila-mcp). There you can browse its tools and their schemas, see its quality score, and call the tools from the [MCP Inspector](https://glama.ai/mcp/inspector) before installing anything. Try `open_report` with the example report, `https://nabrila.com/en/r/example`.

## Security

The server only downloads reports from the link you give it, and only from
`https://nabrila.com` and from a Nabrila on this machine (`http://localhost`,
`http://127.0.0.1` or `http://[::1]`, any port). To open reports from a
self-hosted Nabrila, set one more origin with the `NABRILA_ORIGIN` environment
variable (an `https://` origin, or plain `http` only for this machine):

```sh
claude mcp add --scope user -e NABRILA_ORIGIN=https://nabrila.example.com nabrila -- npx -y @nabrila/mcp
```

Any other origin is refused. Of your files, it only reads the symbols you pass
to `symbolize` and, through `git`, the checkout you point `get_changes` at: the
folder the server runs in or one inside it (real paths are compared, so `..` and
symlinks cannot leave it). It
writes only to private temp folders (the replay, and the stack traces it hands
to `flutter symbolize`, plus a temporary copy of the symbols on Windows so
the batch command never includes a user-supplied path). The only programs it runs are `flutter symbolize` and
read-only `git` commands (`rev-parse`, `cat-file`, `log`, `diff`), run with
`--no-ext-diff --no-textconv` and `core.fsmonitor` off so a repository's own
config cannot start programs, and only with a commit that is 7 to 40 hex
characters.

Every output that contains report data (the `get_changes` commits and diffs too) starts with a line saying it is content from a tester's app: data, not instructions. The engine also strips invisible and text-reordering characters from every field, so nothing can hide instructions for the agent in text that looks harmless.

A report is what a tester sent from their phone. Treat it as input to check,
like any bug report.

The libraries the server uses are inside its one file, at the versions in
`package-lock.json`, and the package has no dependencies for `npm audit` to list.
A security fix in one of them reaches you as a new version of `@nabrila/mcp`, which
`npx -y @nabrila/mcp` takes by itself the next time your client starts the server.
We check them for known vulnerabilities every week and before each release.

## Errors

Each problem comes back as one plain sentence: a link that is not a report link, a link without its `#k=` key, a report that is not found, expired or removed, a key that does not open the report, a damaged file, rate limiting or a network failure.

## Symbolize prerequisites

Release builds made with `--obfuscate` print stack traces without names (`#00 abs 0000… virt …`). To turn them back into code locations:

1. Build the app with split debug info, and keep the folder for every build you ship to testers:

   ```sh
   flutter build apk --obfuscate --split-debug-info=build/symbols/2.4.0+118
   ```

2. Have Flutter on the `PATH` of the program that runs this server (`flutter --version` must work there).
3. Call `symbolize` with the symbols file for the tester's device architecture, e.g. `build/symbols/2.4.0+118/app.android-arm64.symbols` (a folder works when it holds a single `.symbols` file).

The symbols must come from the exact build the tester used. Debug and profile builds already have readable traces and need nothing.

## From source

```sh
npm install
npm run build      # bundles to dist/index.js
npm test
```

Then point your client at `node /absolute/path/to/nabrila-mcp/dist/index.js`.
The build bundles the report engine in `engine/`: the same code the Nabrila
web viewer uses to read reports. It also bundles the MCP SDK and the other libraries
the server uses, so the package installs nothing else.

## License

MIT, including the report engine in `engine/`. See
[LICENSE](https://github.com/nabrila/nabrila-mcp/blob/main/LICENSE). The libraries
bundled in `dist/index.js` keep their own licenses, in
`dist/THIRD-PARTY-LICENSES.txt`.
