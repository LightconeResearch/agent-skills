# Bringing data into a project

Read this whenever the analysis needs a file it does not make: a catalog
on a website, a file on the cluster's shared disk, a table the user has
on their laptop, a result of another project. Every input is one file at a
path inside the project, declared in `astra.yaml` by that `path` and
tracked by git. What changes is **where its bytes live**, and that decides
whether the project can be published.

- [Pick the route](#pick-the-route)
- [A file on the web: register its URL](#a-file-on-the-web-register-its-url)
- [A file elsewhere on this machine: register its path](#a-file-elsewhere-on-this-machine-register-its-path)
- [A file in another project's annex](#a-file-in-another-projects-annex)
- [A small file that exists only here: keep it in git](#a-small-file-that-exists-only-here-keep-it-in-git)
- [Then: declare, commit, check](#then-declare-commit-check)
- [Reading a registered file](#reading-a-registered-file)
- [Replacing an input](#replacing-an-input)

## Pick the route

The project's store, the one `lc publish` sends bytes to, holds **results
only**. It does not hold inputs. A collaborator's clone reads each input from
where it came from: git, a URL, or an SSH address. So ask the user where the
file comes from, and pick from this table:

| The file is… | Do | Its bytes live | A clone reads it from |
|---|---|---|---|
| Downloadable over HTTPS: Zenodo, a release asset, a survey archive | `lc register <url> data/<name>` | at the URL; lc downloads it once to hash it | the URL |
| On this machine or a shared filesystem, outside the project | `lc register /abs/path data/<name>`, plus `--ssh HOST[:/PATH]` to share it | where it already is, untouched | SSH, with the reader's own login |
| An annexed file in another project's checkout | `lc register /path/to/checkout/<file> data/<name>` | that project's annex | that project, over SSH |
| Small, written by hand, and nowhere else (a config table, a short CSV) | keep it in git, [below](#a-small-file-that-exists-only-here-keep-it-in-git) | git | the clone itself |
| Made by a command: an API query, a simulation | an output built once, whose recipe makes it | the store, as a result | the store |

**Never just `git add` a data file under `data/`.** The project's own
config sends everything there to git-annex, and that commits fine,
validates fine and runs fine. But the bytes are then only in this clone,
with no read route, and `lc publish` refuses the project: `needs <key>: no
advertised read route. Register a reachable SSH archive or a versioned HTTPS
URL.` If a file has no route on this table (a large file that exists only on
the user's laptop, say), tell the user it cannot be shared like that. They
decide where it should live (a URL, or a shared disk reached by SSH), and
you register it from there.

`lc register SOURCE PROJECT_PATH` is the same verb for every source. It
stages a git-annex pointer at `PROJECT_PATH`, pinned to the exact bytes by
their SHA-256. It records where those bytes can be read, and prints one line:
`<path>  <key>  <route>`. It commits nothing. The rules that hold for every
source:

- `PROJECT_PATH` is a new file inside the project, under `data/` by
  convention. It cannot already be tracked: see
  [Replacing an input](#replacing-an-input).
- `SOURCE` is outside the project. A path inside it is refused.
- Running it again on the same `PROJECT_PATH` adds a read address to the
  same pin: a mirror URL, or an `--ssh` address. Never a different file.
- `another registration holds …/lc-registering`: one is running, or one
  was killed. If none is running, remove that empty directory.

## A file on the web: register its URL

```bash
lc register https://zenodo.org/records/1234567/files/catalog.fits data/catalog.fits
```

- **A direct file URL**, over `https`, with no login in it
  (`https://user:pass@…` is refused). It should be one that **always serves
  the same bytes**: a Zenodo record's file, a release asset, a URL with a
  version in it. Not `…/latest/…` or a branch's raw file. The pin is
  the content. If the server later serves something else, every fetch of it is
  rejected, and nothing that reads it can be made again from a clone.
- **The first registration downloads the whole file** to hash it, into
  this clone. Mind the size, and say so before a large one.
- **To skip the download**, pass a SHA-256 the publisher gives:
  `--sha256 <64 hex digits>`. Nothing is downloaded and `lc fetch <id>`
  brings it when wanted. Only SHA-256 works: an MD5 or a size is not a pin.
  Never make a digest up, or copy one from anywhere but the publisher.
- **A mirror**: register the second URL on the same path. It is recorded
  against the existing pin without a download, so a wrong mirror only shows
  when it is read: the bytes are checked against the pin then.

## A file elsewhere on this machine: register its path

```bash
lc register /global/cfs/survey/night17/raw.fits data/survey/night17/raw.fits
```

- **Nothing is copied.** The file stays where it is and lc pins its
  SHA-256. Its folder becomes a read-only *archive* of the project, named
  after the folder (`archive survey` on the printed line). Recipes on this
  machine, and on workers that see the same path, read it in place.
- **The folder that becomes the archive** is the source's own folder. When
  `PROJECT_PATH` is `data/<name>/…`, it is instead the source's ancestor
  folder called `<name>`. The example above makes `/global/cfs/survey` the
  archive, so every file registered from it is one source, at one
  address. Name the path under `data/` after the archive folder when
  registering several files from one tree.
- **Don't move, edit or delete the original.** Reads check the bytes
  against the pin, and a changed file is refused, not used.
- **To share it**, advertise the address readers reach it at over SSH:

  ```bash
  lc register /global/cfs/survey/night17/raw.fits data/survey/night17/raw.fits \
    --ssh perlmutter.nersc.gov            # same path over SSH
  # or --ssh login.example.org:/srv/survey   # the archive folder, as SSH sees it
  ```

  `PATH` names the archive folder, not the file, and defaults to its local
  path. Pass `--ssh` on the first registration, or repeat the registration
  with it later. A repeat changes no file and stages nothing: the address is
  kept in git-annex's own log, which `lc publish` sends. It applies to every
  file of that archive. Each reader uses their own SSH login and needs read
  access to the folder, and rsync on both ends. Without an `--ssh` address
  `lc publish` refuses any result that reads the file: a path on this machine
  is no address for anyone else.
- **A file only on the user's laptop** (`~/Downloads/…`) registers fine
  for working here, but no one else can reach it. If it is public, register
  its URL on the same path as well, and both routes serve one pin.
  Otherwise ask the user where it should live.

## A file in another project's annex

```bash
lc register ../upstream-project/results/baseline/catalog.parquet data/upstream/catalog.parquet
```

When `SOURCE` is an annexed file in a git-annex checkout, such as another
Lightcone project's result, lc pins the key that checkout **committed** at
its `HEAD`, not the working file. It declares that repository as a
read-only remote, and copies nothing. It needs the repository's one SSH
address that holds the key. Where it finds none, or several, it says
`needs one durable SSH holder`: pass `--ssh HOST:/PATH` naming the
producer's repository.

## A small file that exists only here: keep it in git

For a file small enough for git history, and that has no other home, such as a
hand-made lookup table: tell git-annex to leave it in git, then add it.

```bash
echo 'bands.csv annex.largefiles=nothing' >> data/.gitattributes
git add data/.gitattributes data/bands.csv
```

The line goes in **before** the first `git add`. It names the file
relative to `data/`. A clone then holds the bytes and nothing needs
publishing. Git keeps every version forever and GitHub refuses a file over
100 MB, so this is for small files: a few MB at most.

## Then: declare, commit, check

1. **Declare it**, by the same path:

   ```yaml
   inputs:
     catalog:
       path: data/catalog.fits
   ```

   An input has no `type` or `format`. Then `uvx astra-tools@0.3.0rc5 validate`.
2. **Commit** what `lc register` staged (`git status` shows the pointer,
   and sometimes a line added to a `.gitattributes`) together with the spec:
   `git add astra.yaml && git commit -m "Register the catalog"`.
3. **Check it, offline**: `lc status --files data/catalog.fits`
   (`--json` for the same as fields), with no path for every file the
   analysis reads or makes. Per file, it gives the pin (`key`), where it was
   registered from (`sources`), a mounted copy here (`mounts`), the
   advertised addresses (`routes`), and `availability` on this machine:
   `available locally`, `mounted file readable` (`verification pending`
   until a read checks it), or `unavailable here`. It contacts nothing.
4. **Before sharing**, `lc publish --check` says which inputs a clone could
   not read, and why (`references/publishing.md`). It is the only check
   that contacts the addresses.

## Reading a registered file

- **A recipe, or `lc run`, just reads `data/catalog.fits`.** lc gives the
  command the bytes, from this clone or read-only from a mounted archive,
  checked against the pin.
- **Outside `lc`, the project path may hold no bytes.** For a file
  registered from a local path, or by URL with `--sha256`, the working-tree
  file is a link to an object this clone does not have. `cat`, a notebook
  or a plain `python` fails on it with `No such file or directory`. That is
  not damage. Read it through `lc run`, or open the original path.
- **`lc fetch <id>`** makes an input available on this machine. A mounted
  file is checked where it is and reported under `in_place`, with no copy.
  Anything else is downloaded into the clone. A clone of the project needs
  it only to read the input itself: `lc materialize` fetches what its recipes
  read.

## Replacing an input

A pin is never changed in place. Registering a different file onto a
registered path is refused (`… has a different size`, or `… already pins
…`). The same goes for a path in the middle of a `git rm`. Register the new
version at a **new path**, point the spec at it, and remove the old one, all
in one commit:

```bash
lc register /global/cfs/survey/v2/catalog.fits data/survey/v2/catalog.fits
git rm data/survey/v1/catalog.fits
# edit astra.yaml: catalog.path -> data/survey/v2/catalog.fits
git add astra.yaml && git commit -m "Catalog v2"
```

What read the old file is `stale` from then on, and the next
`lc materialize` makes it again. The old pin stays in history. A result made
from it remains readable as long as its source is.
