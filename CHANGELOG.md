## 0.3.4

- A link that says when it was sent (`&at=` after its key) and has no report yet is
  answered with "it has not arrived yet" instead of "not found". The Flutter
  SDK makes such links from version 0.8.5 and the React Native one from 0.5.5.

## 0.3.3

- `get_screenshot` also returns a screenshot that is a JPEG, with its own type. The type is
  read from the picture and not from what the report says, and the limits on its size are the
  same. Versions up to 0.3.2 say that such a report has no screenshot.

## 0.3.2

- Fixed: `get_screenshot` said that a report had no screenshot when its picture had 16
  bits per channel, as Flutter makes it on a screen with wide color. It is returned now,
  in reports already sent too. The limit on the memory a picture takes is the same.
- The first start is faster: the package is now one file with its libraries inside,
  so `npx` downloads 1 package instead of about 100. The tools and their answers are the
  same. The licenses of those libraries are in `dist/THIRD-PARTY-LICENSES.txt`, and
  a security fix in one of them comes as a new version of this package.

## 0.3.1

- `get_events` prints a stack trace that repeats once. The later events with the same
  trace name the event above that has it in full, so an error in a loop no longer
  fills the context of the agent. Nothing is left out, and a list with filters only
  names events it shows.

## 0.3.0

- `get_flow`: a draft Maestro flow with the steps of the tester, to reach the screen
  of the report. What the report hides or does not know is left as a `TODO`.
- The steps and `get_events` say when the tester went back with the phone's own
  back button or gesture.
- The pictures of a replay are kept in a folder of their own for each session, and
  one that is not safe to open is skipped without losing the rest or their times. As
  in the viewer, a replay with bytes it does not declare is dropped and its
  screenshot is kept.
- Fixed: `get_changes` said that a file had not changed when the server ran in a
  folder inside the repository. Its path now always counts from the root.
- Fixed: `symbolize` did not start Flutter on Windows.
- The server tells the agent that reports also come from React Native and from the
  browser extension.

## 0.2.1

- The entry of the MCP Registry has a description it accepts (100 characters at
  most). Nothing else changes from 0.2.0.

## 0.2.0

- `get_performance`: how the app ran on the tester's phone. Freezes and what
  the UI thread was doing, slow answers to a tap, rough scrolling, slow screens
  and requests, requests repeated in a burst or made one after another, memory
  and app start, each with its screen, its time and what came just before. What
  is bad for what it is comes first, and then what lasted the longest.
- `open_report` names the slowest things of the session, and `get_events` shows
  when the app froze among the events.
- `get_replay` and `get_events` say when the phone held the replay back (little
  memory, heat, battery saver or slow captures) and for how long, so a gap in
  the pictures is not read as the app standing still.
- A request that had no answer yet when the report was opened says so, and for
  how long it had been waiting. After 4 seconds it counts as a failure, unless
  the same address had already taken that long and answered well.
- A finger that dragged is told as a swipe, with the way it went, and no longer
  as a tap on whatever was under it. Several swipes the same way are one step to
  reproduce. Reports from earlier SDKs do not say which was which.
- Fixed: a tap named its marker on the screenshot in a report that has none, and
  a screen size could come with a dozen decimals.
- Fixed: the frames an SDK up to 0.6.2 took before the first event were all told
  at `t=0`. Each one now has its own time, below zero, as in the viewer.

## 0.1.6

- A report link is opened only from `https://nabrila.com`, from this machine
  (`http://localhost`, `http://127.0.0.1` or `http://[::1]`, any port) and from
  the one origin set in the `NABRILA_ORIGIN` environment variable. Before, any
  `https` origin was accepted, and the encrypted file was downloaded from it.
- Links under a language (`https://nabrila.com/en/r/example`) open too.
- `get_changes` and its hint name the React Native way to carry the commit (the
  `commit` option of `Nabrila.start`) next to Flutter's `--dart-define`.
- README: says plainly what stays on your machine (the key and the decrypted
  report never go to Nabrila; your agent sends what the tools return to its
  model provider), documents `NABRILA_ORIGIN`, and adds the example report to try.
