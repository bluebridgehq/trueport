# Comet with a second opinion

`guard.patch` is everything a Comet pool needs to have its trades checked: one new file, and a call at the end of each
of the two swap functions. It applies to the version of
[Comet](https://github.com/CometDEX/comet-contracts-v1/tree/ef4cbfad0a35202ad267c14d163d2f362995a8d3) that was in use in August 2026, before the fix.

```bash
guard/comet/build.sh
```

fetches that version, applies the patch and builds the pool into `guard/target/comet`.

Comet belongs to its authors and is under the GNU Affero General Public License v3.0. The patch changes their code, so it
is under the same licence. The rest of this repository is not.
