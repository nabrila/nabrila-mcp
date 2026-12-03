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
