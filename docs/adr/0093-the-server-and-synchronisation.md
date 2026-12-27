# 0093 The server and synchronisation: technical choices

- Status: **set aside.** Whoever runs a server must not be able to read what is on it, which this does not give. It has to be written anew before anything is built
- Date: 2026-12-27
- Code: none yet. `packages/server` (the server, AGPL), `packages/sync` (the messages and the client, GPL), with changes in `packages/core/src/ydoc`, `packages/storage`, `packages/editor` and the desktop app named below. Who may do what is in [0092](0092-the-server-security-model.md)

## Context

Users want one library on several machines, to share presentations and to work on them together, through a server they run themselves. The document is a Yjs document with a merge identity ([0001](0001-document-model-and-file-format.md), section 9.3), so changes made apart can be merged. This note fixes how they travel, how the server keeps them, and what must change in the program first.

**What must not get worse.** Without a server nothing changes: `packages/sync` is loaded only once a user has connected to one, and until then the program makes no request it did not make before. With a server, the machine's own store ([0006](0006-storage.md)) stays the working copy: opening, editing, presenting and saving never wait for the network.

| Topic                  | Decision                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages               | A small protocol of our own over WebSocket (`ws`) and HTTP, with Yjs's update format 1 as the content                                       |
| Order and confirmation | The server stores a change, then confirms it, then passes it on. It never holds or sends anything with a gap                                |
| Store                  | One SQLite file through Node's own `node:sqlite`; assets as files named by their hash                                                       |
| Assets                 | Through the presentation that uses them; uploaded once, in pieces, resumed by asking how far it got                                         |
| Library                | Each account has one small Yjs document with folders, tags, templates and reusables, kept in step like any other                            |
| The desktop app        | Reaches the server from its Rust side, not from the page: a server at home can have its own certificate, and the page's policy is unchanged |
| The web edition        | Talks only to the server it came from                                                                                                       |
| Running it             | One folder with the program, one with the data, one command; Node 26; no other service                                                      |
| File format            | Unchanged                                                                                                                                   |

## The protocol: our own, or a library

| Candidate                                                                               | Licence, state (checked 2026-12-27) | Why not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Hocuspocus](https://github.com/ueberdosis/hocuspocus) 4.11.0                           | MIT, active                         | The closest. A connection can be read-only, and there are hooks before each message. But a change is confirmed when it is applied in memory, while it is stored two seconds later (`debounce: 2_000`, read in the source of 4.11.0), so "stored on the server" could not be said truthfully. Merge identity and version would have to travel in its login token, and the app would need its client to go through Rust (below). It has more ways in than we need: of its [two advisories](https://github.com/ueberdosis/hocuspocus/security/advisories) in September 2026, one is a message type that went past read-only, the other a queue without a bound before login |
| [y-websocket](https://github.com/yjs/y-websocket) 3.1.0 and `@y/websocket-server` 0.1.5 | MIT                                 | The server is an example to build on: no access control, no confirmation; depends on Yjs 14, not released                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| y-sweet 0.9.1                                                                           | MIT, last release September 2025    | A separate Rust server with accounts of its own to fit in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

What we need is small: compare, change, confirm, refuse, presence. A list of message types we know by heart is also what makes "each type is checked for each role" testable. So: our own messages, written with `lib0`'s encoding, which Yjs brings already. **`ws` is the server's one new dependency** (MIT, no dependencies, 8.23.4 or later, see 0092).

Every message type and code is defined once, in `packages/sync`, which both sides use. The server may depend on it; nothing may depend on the server.

### The messages

One WebSocket (`/api/v1/live`) per running program, for all the presentations it has open. Everything binary: type, presentation, content.

| From the client                                                                                     | From the server                                                                                                |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `hello`: protocol versions, program version, the format version it reads                            | `welcome`: the version chosen, the server's identity and _epoch_, limits; or `refused`                         |
| `open`: `SyncHello` (merge identity, needed version, blank or not), its state vector, its writer id | `opened`: role, the server's `SyncHello` and state vector, and what the client lacks; or `refused` with a code |
| `update`: a number, an update                                                                       | `stored`: the number; or `refused`: the number and a code                                                      |
|                                                                                                     | `update`: what others changed, or `compare` (the client is to open again)                                      |
| `presence`: pointer, selection, what the camera shows                                               | `presence`: the same, with name, colour and a connection number the server gives                               |
| `close`                                                                                             | `event`: asset arrived, comment, role changed, access taken, deleted                                           |

Larger things go by HTTP under `/api/v1`: logging in, accounts, lists, comments, assets, the picture for viewers, and a change or a state over 512 kB. An answer there means the same as `stored`.

**Merge identity and version come first.** `checkSync` runs on both sides before any content is exchanged. A blank server document takes the first owner's.

**Nothing is confirmed before it is stored.** A `stored` is sent after the transaction is written with `synchronous=FULL` ([SQLite](https://www.sqlite.org/wal.html): with `NORMAL` a commit can be undone by a power cut). Changes from all users within 10 ms go in one transaction. A client counts a change as on the server only then.

**The state vector is asked for at every connection**, never remembered: after a backup has been put back, the server knows less than it did, and each client then sends what is missing. The _epoch_, a random value that changes when a backup is put back, tells a client that assets must be looked over again too.

## The client

`packages/sync` attaches to an open `StorageSession` and is told what the store writes; it never writes to the store itself but for one record per presentation (`doc/<slot>/sync`: server, presentation, role, when last in step).

- **What is sent:** every update of the document but those the server sent (`SYNC_ORIGIN`), gathered for 50 ms and merged into one. An undo with its recording of work is several updates made in one go (0001, section 13, item 6); gathered, they arrive as one transaction, so nobody sees or tidies up the state between them (tried).
- **What was deleted is not sent afterwards.** The running document keeps what was typed and deleted for the undo history (0001, section 13, item 18). What is sent at a connection is therefore made from the state as it would be saved (`savedState`); a plain difference held the deleted text, this one did not (tried). What is typed while others are connected is seen by them as it is typed.
- **A gap never gets into the document.** An incoming update is compared with the state first (`Y.parseUpdateMeta`); with a gap, the client compares again.
- **Several tabs** each have a channel of their own, as separate writers. What reaches one through the store as well is the same update twice, which changes nothing.
- **A presentation that is not open** is brought up to date by adding the server's update to its journal, without opening it. Changes made there and not yet sent are found by reading it (`readDocument`).
- **Lost connections** are tried again after 1 second, then twice as long up to a minute, with some randomness, and at once when the system says the network is back or the window is shown.

**`dropPending`** ([0006](0006-storage.md), section 4.5) clears whatever Yjs holds back, whoever brought it. Tried: an update dropped that way does not come back when the missing one arrives, only at the next comparison. It must go before synchronisation is built: each source checks what it brings (the server's side as above; the store applies entries that follow a damaged one to a document of its own first), so the open document never has anything held back, and a checkpoint never has to clear it.

## The server's store

SQLite, because there is nothing to install or run beside it, a change and its confirmation are one transaction, and one file is one backup. Node's own module is a [release candidate](https://nodejs.org/api/sqlite.html) in Node 26, the current long-term release; `better-sqlite3` is the fallback (a binary for each system). The database must be on a local disk: WAL does not work over a network file system.

- **A presentation** is a state and the changes since. When 200 changes or 1 MiB have gathered, or nobody has had it open for a minute, they are folded into the state, in one transaction. Folding drops deleted content, so text that was typed and deleted is gone from the server's file soon after.
- **Documents live in a worker** of their own (0092); the main thread has the network, the rights and the database.
- **The picture for viewers** is made by that worker when the document has been quiet for a second, at most every two seconds while somebody watches: `purgeSnapshot(toSnapshot(doc))` without the slides' notes. It is what a viewer on any device shows with the player, which needs no Yjs.
- **Assets** lie in `assets/ab/sha256-ab…`. A row says which presentation has which asset. When no presentation has one, it is deleted after 30 days.
- **Log and store are kept small by folding, not by limits** on what users may make.

## Assets

- **Up:** `HEAD …/presentations/<id>/assets/<asset id>` answers whether this presentation has it, or how many bytes of an earlier try arrived; `PATCH` with `Upload-Offset` adds the next piece (8 MiB); at the end the server reads the file and compares the hash. This is the form of the [resumable uploads](https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/) the IETF is finishing, so a proxy or a later library will know it. `@tus/server` brings four dependencies for what is one file of ours.
- **Once.** An asset that the same account can already read in another presentation on the server is linked, not sent. An asset only others have is asked for all the same (0092), and stored once.
- **Down:** ordinary `Range` requests, into the store, checked against the hash.
- **Changes never wait for assets.** "Not there yet" is a normal state of an asset (0001, section 8.3): others see that it is on its way, and from whom. Small ones (under 1 MiB, a map's data among them) are sent before the change that names them, waiting at most two seconds, so that a map does not go blank meanwhile.
- **The app keeps everything on the machine** so that it works without a network, own presentations first, and says when the disk lacks room. In a browser, a presentation is fetched when it is opened, with a choice to keep it ready.
- In the app the Rust side moves the bytes between the store and the server; the page never holds them ([0068](0068-playing-from-the-disk.md)).

## The library

- **What is kept in step:** all presentations, unless one is marked "only on this machine"; templates; folders and tags; reusables. Which file a presentation was last saved to, and recent files, belong to the machine.
- **Folders, tags and the mark of a template** are the user's own, also for a presentation somebody else owns. They lie in the account's library document, one key per property, so two machines that change different things apart keep both. It is kept in step by the same messages; the record `doc/<slot>/lib` ([0044](0044-library-part-2.md)) stays as the machine's copy. A reusable's fragment and images are assets of that document.
- **Titles** are in the presentations; the server reads them for the list.
- **Deleting** asks: from this machine, or everywhere. Everywhere, it is gone from the user's other machines once they have connected, unless they have changes not sent: then the presentation comes back from the server's bin, as an edit wins over a delete that did not know of it (0001, section 5.5).
- **A file with the same merge identity** as a stored presentation (carried on a stick, sent by somebody) is offered to be merged into it, instead of becoming a second copy. The program asks, since two files saved from one presentation at different times may be meant as two. When another user has a presentation with that identity and has not shared it, the two stay apart and nothing is said.

## Two users at once: what is not merged well today

Looked through and tried with the document code as it is. Nothing here needs a change of the file format.

| Case                                                                                                                                                                                                            | What happens                                                                              | Work lost?                              | What is done                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two users type first in a table's cell where a new row and a new column meet ([0048](0048-tables.md))                                                                                                           | Two texts under one key; one wins                                                         | **Yes, what one typed**                 | The cell's text is made with a writer id worked out from the cells' map, the key and what was last under the key, so both make the very same Yjs items. Tried: both texts stay, also with three users who make, type in and delete the cell in random order. All versions must work it out alike, so it goes in before the first release |
| A line fastened to an element, a place pinned to a map, a text whose box follows its height ([0063](0063-lines-fastened-to-elements.md), [0082](0082-places-and-pins.md), [0032](0032-same-text-everywhere.md)) | The stored place is worked out from other values; after a merge it may fit neither user's | No                                      | _Settling_, below                                                                                                                                                                                                                                                                                                                        |
| A map: the view from one, the cut, relief or height bands from another ([0073](0073-the-map-element.md), [0079](0079-map-topography.md))                                                                        | Drawn by the cut's own view; the others left out until the next command                   | No                                      | Settling makes them anew                                                                                                                                                                                                                                                                                                                 |
| `heightsFrom`, `detailsFrom` ([0088](0088-finer-heights.md), [0089](0089-details-for-a-map.md)): somebody without the fetched data changes the view                                                             | The map is made of the program's own, coarser data, for everybody                         | No; undo has it back                    | Kept. The panel offers to get the finer data, to whoever wants it. The server does not carry fetched map data                                                                                                                                                                                                                            |
| Two users change the points of one free shape ([0053](0053-free-shapes.md))                                                                                                                                     | One's points are kept, whole                                                              | One of two versions of the same points  | Kept. The box and the points come from the same user when both wrote both (tried, 8000 times); when one only moved the shape, it stands where that user put it, off by what the other's points changed its box                                                                                                                           |
| Two users give one map two views, trim one video, give one visit a slide of its own                                                                                                                             | One is kept, whole                                                                        | One of two answers to the same question | Kept                                                                                                                                                                                                                                                                                                                                     |
| Undo while another works on the same elements (0001, section 13, items 27, 28, 30 to 32)                                                                                                                        | An element or a frame can jump by the other's move, a press can pass over a step          | A move, no content                      | Kept, with a test that no content is lost                                                                                                                                                                                                                                                                                                |
| A frame whose maker cannot take it back (item 29)                                                                                                                                                               | An empty frame is left                                                                    | No                                      | Kept                                                                                                                                                                                                                                                                                                                                     |
| Tidying up a presentation others have changes to (0001, section 5.8)                                                                                                                                            | Their work inside purged things is lost                                                   | **Yes**                                 | The command is offered nowhere today, and must not be offered for a presentation on a server                                                                                                                                                                                                                                             |
| Restoring an older version ([0043](0043-version-history.md)) while others work                                                                                                                                  | What they did since is changed back, as one step that can be undone                       | No                                      | The program says who is there and asks                                                                                                                                                                                                                                                                                                   |

### Settling

Receiving changes never writes to the document: a rule from [0032](0032-same-text-everywhere.md) and [0074](0074-inserting-a-map.md), so that opening and showing a presentation do not change it. It stays, with one exception. A stored place goes wrong only when somebody merges changes of their own with others' they had not seen. **The machine that did the merging puts it right**: a client that received others' changes while changes of its own were not yet confirmed runs the work that ends every command (`afterCommands`) once, on what moved, when all is confirmed and nothing more arrives. Whoever only watches, or opens, writes nothing.

Tried with three users, two lines and a server in random order: without it a line stood wrong at the end in 60 % of the runs; with it in none of 1500, all copies alike, one extra write in a run on average, and never a chain of answers to answers. Two machines may settle at once: they write the same values.

The write has an origin of its own, among those that are neither work nor undoable (`INTERNAL_ORIGINS`). Without that, tried, it counted as work and brought back an element that somebody else had just deleted. It waits while the user is dragging or typing.

## Versions of the program and the server

- `hello` names the protocol versions each side knows; the newest both know is used. When there is none, the user is told which side is too old. A server keeps speaking the protocol of every released program for a year.
- **The server need not understand a presentation to keep it**: it reads merge identity, versions, titles, asset ids and what `purgeSnapshot` needs, and keeps the rest. Elements of extensions it does not know pass through.
- **A presentation that needs a newer program** ([0001](0001-document-model-and-file-format.md), section 9.4) is refused to an older one, whose copy and unsent changes stay on the machine until it is updated. The program that raises the version says first who will be shut out.
- **Migrating a presentation on the server** is not decided (0001, section 13, item 1). Nothing needs it before the format has a second version.

## Reaching the server

| Where the server is     | How                                                                                                     | Who can use it                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| On the same machine     | `http://127.0.0.1:4420`, the default                                                                    | Browsers and the app there. Browsers count it as [secure](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts)    |
| At home, no domain name | `--home`: HTTPS with a certificate the server makes for itself at the first start, on the local network | The app on every machine: the invitation's link names the server's key, and the app accepts that key alone. Browsers show a warning |
| With a domain name      | Plain HTTP on 127.0.0.1 behind the proxy that is already there and has the certificate                  | Everything                                                                                                                          |

**Plain HTTP at home was turned down.** Anyone on the same network could read passwords and presentations. Nor would the web edition work: it hashes with Web Crypto, which browsers [offer](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts) only to secure pages, and a private address without TLS is not one.

**The app connects from Rust** (`rustls` and `tungstenite`, both MIT or Apache-2.0; the system's own authorities for servers with a domain name). The page asks it through the app's commands, for the server the user connected to and no other.

- Tauri has no setting that lets the web view accept one certain key (each system's web view has a way of its own, from memory; not looked into). Tried instead: a certificate made with Node alone, no OpenSSL command and no library; a Rust client that checks its key, over HTTPS and WebSocket; with another key it stops before anything is sent.
- `connect-src` in the app's policy stays as it is, so a script that got into the page can still send nothing to an address of its choice, and never sees the session.
- Tauri can also [change the policy](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html) for the address the user chose. That is the simpler way for servers with a domain name, but it leaves out the server at home, and it needs CORS on the server.

**The web edition talks to the server it came from.** The edition on GitHub Pages connects to none: a page there may not call a server at home without the browser asking ([Chrome's local network access](https://developer.chrome.com/blog/local-network-access)), and it would need CORS and a session that scripts can read.

**The link** an administrator passes on holds the addresses the server has, the one-time secret and, for a server with its own certificate, its key; everything but the address after `#`. The server tells its present addresses at every connection, and the app remembers those that worked. When none does, the user can paste a new link.

## Running it

- **One archive**: the program as one JavaScript file, the web edition, a service file for systemd and a container file. It needs Node 26 and nothing else. `galatsa-server --data <folder>` starts it; the settings are one file in that folder.
- **It keeps to itself**: a user of its own, a folder of its own, one port on 127.0.0.1, no change to other services. The service file uses `DynamicUser`, `StateDirectory`, `ProtectSystem=strict` and `ProtectHome` ([systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)) and a limit on memory. It never writes outside its data folder.
- **Removing it** is stopping the service and deleting the two folders and the service file.
- **Backup while it runs:** SQLite's own [backup](https://www.sqlite.org/backup.html) through `node:sqlite`, from the connection that writes, so that writing goes on without starting it over; then the assets the copy names. Assets never change and wait 30 days before they are deleted, so none is missing. Every night into the data folder, seven kept; `galatsa-server backup --to <folder>` copies to another disk, only what is new. A copy on the same disk does not help when the disk fails, and the program says so to the administrator.
- **Putting back** is `galatsa-server restore <folder>`: into an empty data folder, everything is checked first; sessions end and links stop (0092), the epoch is new, and clients send what the backup lacks. One presentation can be taken out of a backup as a file.
- **Updating** replaces the program's folder. A change of the database makes a backup first; an older program refuses a newer database.

## Choices about the users' behaviour

- Connecting to a server puts the whole library there; each presentation can be kept "only on this machine".
- The program shows where a presentation's changes are: "On this machine", "On the server", or "Not sent yet".
- Viewers and commenters do not get the speaker's notes, though a file or HTML page given away has them. Viewers do not see comments.
- Comments are not in files.
- A person removed keeps what they had.
- A link for viewing runs out after 30 days unless the owner chooses otherwise.

## Known limitations

- A browser on another machine at home, with no domain name, warns before it shows the page, and may refuse to keep the web edition for use without a network. Not tried; the app is the way there.
- Two different programs at work on one library folder, through a file synchronisation service and through this server at once, are not tried.
- Revisions grow by a small entry for each editing session that touches a record (0001, section 13, item 3). Working together makes for more sessions, not for more per session.
- A library is connected to one server at a time.
- A viewer sees changes after a second or two, not as they are made.
- Reduced versions of image files are made on each machine again.
- Yjs 14 is in its release candidates under another name (`@y/y`). Nothing was tried with it; format 1 is what both sides speak.

## Alternatives considered

- **Encryption the server cannot read:** see 0092.
- **Synchronising files** (WebDAV, a folder service): works today for one person, and goes on working. It cannot merge, share or show others at work.
- **Direct connections between machines** (WebRTC): both must be on at once, and it needs a server to find each other all the same.
- **Comments in the document:** a commenter would need to write into it, and the server to tell, inside each update, a comment from other changes.
- **A list of who may read what per asset:** the presentation is the only thing people are given access to.
- **PostgreSQL, Redis:** made for more servers than one, and one more service to run.
- **Working out a line's end when it is drawn:** turned down in 0063 already, since selection, export and the player read the stored place.

## Sources

Opened 2026-12-27, beside those linked above: the [npm registry](https://registry.npmjs.org) and [crates.io](https://crates.io) for versions, dates and licences; the source of `@hocuspocus/server` 4.11.0 (`MessageReceiver.ts`, `Hocuspocus.ts`); [Yjs on document updates](https://docs.yjs.dev/api/document-updates); [ws's documentation](https://github.com/websockets/ws/blob/master/doc/ws.md); [rustls's certificate verifier](https://docs.rs/rustls/latest/rustls/client/danger/trait.ServerCertVerifier.html); [Node's release list](https://nodejs.org/dist/index.json). "Tried" means a throwaway script on 2026-12-27 with Node 26.13.1, Yjs 13.6.33 and the document code of that day; none of it is in the repository.
