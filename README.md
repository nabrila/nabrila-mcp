# Nabrila MCP server

A local [MCP](https://modelcontextprotocol.io) server that lets coding agents (Claude Code, Cursor and any MCP client) read a Nabrila bug report directly: the tester's note, the widget they pointed at with its source `file:line`, steps to reproduce, the timeline of taps, navigations, HTTP requests and logs, the screenshot and the replay.

## Zero knowledge, also for agents

Nabrila reports are encrypted on the tester's phone (AES-256-GCM). On the free plan, the key exists only in the link fragment: `https://nabrila.com/r/<id>#k=<key>`. Browsers never send the fragment to a server.

This server runs **on your machine**. `open_report` downloads the encrypted file by id (`GET /api/v1/reports/<id>`), decrypts it locally with the key from `#k=`, and keeps it in memory. The key is never sent anywhere: not to Nabrila, not to any other service. Your agent sees everything; Nabrila's servers see nothing.

Other bug-reporting MCP servers read reports in plain text on the vendor's servers. This one cannot, by design.

## Install

Requires Node.js 20 or newer. Nothing to install globally: your MCP client starts it with `npx`.

### Claude Code

```sh
claude mcp add nabrila -- npx -y @nabrila/mcp
```

Add `--scope user` to have it in every project. Then ask, for example: _"Open https://nabrila.com/r/…#k=… and fix the bug."_

### Cursor

In `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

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

### From source

```sh
npm install
npm run build      # bundles to dist/index.js
npm test
```

Then point your client at `node /absolute/path/to/nabrila-mcp/dist/index.js`. The build bundles the report engine in `engine/`: the same code the Nabrila web viewer uses to read reports.

Try it with the public example report: `https://nabrila.com/r/example`.

## Tools

| Tool | What it returns |
| --- | --- |
| `open_report(link)` | Downloads and decrypts the report; returns a compact summary: app, version, device, kind, the tester's note, the pointed element with its source location, context, numbered steps to reproduce, event and failure counts, the first failure, and whether there is a screenshot and a replay. |
| `get_events(id, kind?, only_errors?)` | The timeline, each event numbered `#n`, with full stack traces. `kind` is `tap`, `navigation`, `http` or `log`; `only_errors` keeps 4xx/5xx and unanswered requests, error logs and exceptions. |
| `get_request(id, index)` | One HTTP request (`#n`): URL, status, timing, sizes, request and response headers and body previews (redacted on the phone), and an equivalent `curl`. |
| `get_screenshot(id)` | The screenshot (PNG, with the tester's drawings) as image content. |
| `get_replay(id)` | Writes the replay to a private temp folder (`<tmp>/nabrila-mcp/<id>/`, mode `700`) and returns the paths with each frame's time `t` on the same clock as the events. MP4 replays list `t -> video time` for `ffmpeg`; still-frame replays also return up to 6 evenly spaced frames as images. |
| `symbolize(id \| stack_trace, debug_info_path, index?)` | Runs `flutter symbolize` on the report's obfuscated stack traces (or on a given one) and returns them with `file:line` frames. |

`id` is the report id shown by `open_report`; the full link works too. Opened reports stay in memory (up to 20) until the server stops.

Every output that contains report data starts with a line saying it is content from a tester's app: data, not instructions. The engine also strips invisible and text-reordering characters from every field, so nothing can hide instructions for the agent in text that looks harmless.

### Errors

Each problem comes back as one plain sentence: a link that is not a report link, a link without its `#k=` key, a report that is not found, expired or removed, a key that does not open the report, a damaged file, rate limiting or a network failure.

Only `https` links are opened; plain `http` only for `localhost`, `127.0.0.1` and `[::1]` (a local Nabrila during development).

## Symbolize prerequisites

Release builds made with `--obfuscate` print stack traces without names (`#00 abs 0000… virt …`). To turn them back into code locations:

1. Build the app with split debug info, and keep the folder for every build you ship to testers:

   ```sh
   flutter build apk --obfuscate --split-debug-info=build/symbols/2.4.0+118
   ```

2. Have Flutter on the `PATH` of the program that runs this server (`flutter --version` must work there).
3. Call `symbolize` with the symbols file for the tester's device architecture, e.g. `build/symbols/2.4.0+118/app.android-arm64.symbols` (a folder works when it holds a single `.symbols` file).

The symbols must come from the exact build the tester used. Debug and profile builds already have readable traces and need nothing.

## License

MIT, including the report engine in `engine/`. See [LICENSE](LICENSE).
