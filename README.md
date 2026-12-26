# n8n-nodes-meshcore

Community [n8n](https://n8n.io) nodes for controlling a **MeshCore** device over
**TCP/WiFi** (the `companion_radio_wifi` firmware). Built on
[`@liamcottle/meshcore.js`](https://github.com/meshcore-dev/meshcore.js).

Two nodes are provided:

- **MeshCore** — an action node exposing the device's commands (send messages, manage
  contacts/channels, read stats/telemetry, run diagnostics, repeater admin, …) plus a
  **Utility** resource that encodes and decodes raw packets with no device at all.
- **MeshCore Trigger** — starts a workflow on device events (incoming messages, adverts,
  delivery confirmations, telemetry, traces, …).

> **Self-hosted only.** These nodes open a raw TCP socket to your device, which the
> n8n Cloud sandbox does not allow. They are intended for self-hosted n8n.

[Карта покрытия, параметры, результаты, сценарии и план проверок](FEATURES.ru.md)

## Requirements

- A self-hosted n8n instance.
- For development, use **Node.js 26.15.1** and its bundled npm (see Development).
  CI exercises the same package in self-hosted n8n **2.50.20** and **3.7.6**.
- A MeshCore device running `companion_radio_wifi`, reachable over your LAN on TCP
  (default port `5000`).

## Installation

In your self-hosted n8n: **Settings → Community Nodes → Install**, then enter
`n8n-nodes-meshcore`.

Or build and link locally (see [Development](#development)).

## Credentials — MeshCore TCP API

| Field | Description |
|---|---|
| **Host** | IP/hostname of the device (e.g. `10.1.0.226`) |
| **Port** | TCP port (default `5000`) |
| **Device PIN** | Reserved for compatibility. The TCP transport does not send this value. |

Use **Test** on the credential to verify connectivity — it opens a short-lived TCP
connection to the device.

## MeshCore node — operations

| Resource | Operations |
|---|---|
| **Device** | Get Self Info, Get Device Info, Get/Set Radio Parameters, Get Battery Voltage, Get/Set/Sync Device Time, Set Advert Name, Set Advert Lat/Long, Set TX Power, Get Stats, Reboot, Set Device Pin, Get/Set Custom Variable(s), Get/Set Tuning Parameters, Get Allowed Repeat Frequencies, Get/Set Auto Add Config, Set Path Hash Mode, Set Other Parameters, Sign Data, Get Self Telemetry, Run CLI Command, Export Private Key, Factory Reset |
| **Contact** | Get Many, Get by Key, Get Advert Path, Find by Name, Find by Public Key Prefix, Add or Update, Set Path, Reset Path, Share, Export, Import, Remove |
| **Message** | Send Direct Message (toggle: Reliable Delivery), Send Direct Message and Await Reply (toggle: Reliable Delivery), Send Channel Message (toggle: Reliable Delivery), Send Channel Message With Custom Nickname (toggle: Reliable Delivery), Await Delivery, Get Waiting Messages, Sync Next Message |
| **Channel** | Get, Get Many, Set, Delete, Send Data, Find by Name, Find by Secret |
| **Advert** | Send Flood Advert, Send Zero-Hop Advert |
| **Diagnostics** | Get Telemetry, Trace Path, Send Binary Request, Send Path Discovery, Discover Path, Await Event, Send Raw Data, Send Raw Packet |
| **Repeater** | Login, Logout, Has Connection, Get Status, Get Neighbours, Get Access Level, Get Access List, Subscribe Telemetry, Unsubscribe Telemetry, Get Owner Info, Get Avg Min Max, Send CLI Command, Send Anonymous Request, Send Control Data |
| **Flood Scope** | Set Scope, Clear Scope, Force Unscoped, Get Default, Set Default, Clear Default |
| **Utility** | Decode Packet, and Encode for every payload type: ACK, Advert, Anonymous Request, Channel Datagram, Channel Message, Control Data, Direct Datagram, Direct Message, Multipart, Path Return, Raw Custom, Raw Frame, Trace — all without a device |

Binary fields (public keys, secrets, payloads, signatures) are entered/returned as **hex
strings**.

## MeshCore Trigger node — events

New Direct Message, New Channel Message, New Channel Data, New Advert, New Advert (Manual
Add), Message Delivery Confirmed, Path Updated, Status Response, Login Success/Failed,
Telemetry Response, Binary Response, Telemetry Push, Trace Data, Raw Data (sniffer), Log RX Data (sniffer), Path Discovery
Response, Control Data, Contact Deleted, Contacts Full.

The message events are driven by the `MSG_WAITING` push: on each signal the node drains
queued messages and emits one item per message, routed by type (direct/channel/channel
data). Draining always consumes the whole device queue, so select every message type you
care about on a single trigger node. Each emitted item is tagged with an `event` field.

### MeshCore 1.19 telemetry

Choose **Telemetry Push** and set the same nonzero **Push Tag** on the trigger and
**Repeater → Subscribe Telemetry**. The trigger listens passively by default.
Alternatively enable **Manage Subscription** to send the request on activation
and renew it at 80% of the duration granted by the repeater. Use one manager per
companion and repeater. A new subscription replaces the previous one. Closing the
workflow stops renewal and lets the remote subscription expire. To stop it immediately,
disable the manager first and run **Unsubscribe Telemetry**. A failed renewal raises
a trigger error and stops renewal. Reactivate after correcting the cause.

The repeater needs at least read access and a concrete request region or default region.
The stock firmware samples every 60 seconds and caps subscriptions at 3600 seconds.
The minimum deltas are scalar Cayenne LPP records (14 bytes total). For example,
`0174000a0167000a` monitors changes greater than 0.10 V or 1 °C on channel 1.
A push includes `tag`, `timestamp`, `lppSensorData` (hex including padding) and `telemetry`.

**Binary Response** emits all binary frames, including replies to other clients.
The frame has no sender key. Assign different tags to different repeaters, outside
the range of current Unix timestamps. A tag filters traffic and cannot authenticate
the sender. Selecting both events can emit two items for the same frame.

### Companion and repeater controls

**Device → Run CLI Command** runs on the companion (protocol v14+). Commands can
change settings, transmit, or restart the device. A restart can interrupt the reply.
**Repeater → Send CLI Command** addresses the remote node.

**Login** retains `reserved` and `publicKeyPrefix` and reports `isAdmin`, `permissions`,
`role`, `serverTimestamp` and `firmwareLevel`. Missing extensions are null on legacy
frames. **Get Access Level** requires access to the admin ACL and returns only the
matching companion entry. Missing or ambiguous prefixes give an unknown role.
**Has Connection** checks keep-alive state. A repeater can grant admin without keep-alive.
Status preserves the numeric `errorEvents` and adds `errorFlags`.

**Clear Scope** restores the saved default. **Force Unscoped** (protocol v12+)
bypasses it for the shared companion until the override is reset. **Clear Default**
erases the saved scope. These settings affect other clients on the same companion.

### Channel message fields

The firmware formats channel (group) messages as `"<sender>: <text>"`. For the
`channelMessage` event the trigger splits that into separate fields so you don't have to
parse it in the workflow:

- `author` — the sender's node name (empty if the message has no `"<name>: "` prefix)
- `text` — the message body with the prefix removed
- `rawText` — the original combined string, unchanged

The split is on the first `": "`, so a `": "` inside the message body stays in `text`.
Direct messages are emitted unchanged.

### Routing fields on message events

Both `directMessage` and `channelMessage` carry the firmware's `pathLen` byte. It's
a packed value: `0xFF` is the sentinel for "delivered along a known route" (direct);
otherwise the low 6 bits are the hop count and the high 2 bits encode the path-hash
size (1–4 bytes per hop). The trigger decodes this into friendlier fields and **drops
the raw `pathLen`** from the output:

- `via` — `"direct"` if the message arrived along the stored route, `"flood"` otherwise.
- `hops` — `0` for direct, the actual hop count for flood.

The path itself is not available: the firmware's message frames carry only that byte,
not the route's hash bytes, so there is no path (or per-hop hash size) to report.

### Note on the New Advert event

The `advert` event (auto-add mode, push 0x80) carries only the sender's `publicKey` —
that is all the firmware emits in this push (the contact record itself is updated inside
the device). Subscribe to **New Advert (Manual Add)** if you need the full record
(`advName`, `advLat`, `advLon`, `outPath`, etc.); that push is only fired when the device
is in manual-add mode.

## Common patterns

These combined operations turn the "send now, result arrives later" protocol flows into a
single synchronous node, so you don't need a second trigger plus shared state:

- **Reliable send** — *Message → Send Direct Message* with the **Reliable Delivery**
  toggle on. Mirrors the MeshCore app's retry policy: up to **Path Retries** attempts
  along the stored route, then a forced `resetPath` and up to **Flood Retries** attempts
  via flood routing. Each attempt has its own **Ack Timeout (Ms)** — retries fire
  immediately on timeout, no backoff. Returns `delivered: true`, `phase: "path" | "flood"`,
  `attempts`, `ackCode`, `roundTrip` on success. On final non-delivery the node **throws**
  so it shows as a red error (use n8n's *Continue On Fail* if you want to branch on the
  failure as data). The **Force Flood** toggle skips the path phase after an upfront
  route reset. Toggle off = fire-and-forget: one send, return `ackCode`, no waiting.
- **Request / reply** — *Message → Send Direct Message and Await Reply* sends a message and
  waits for the contact's next reply (or times out). Its own **Reliable Delivery** toggle
  runs the same retry+ack pipeline before starting the reply wait — useful for ask-a-node
  chatbots where the question must land first. Toggle off = one send + wait for reply.
- **Repeater admin** — *Repeater → Login* (guest = empty password, or admin password), then
  *Repeater → Send CLI Command* sends a CLI command and returns the repeater's response.
- **Path discovery** — *Diagnostics → Discover Path* floods a discovery request and waits for
  the discovered route.
- Standalone *Message → Await Delivery* (by `ackCode`) and *Diagnostics → Await Event* are
  building blocks if you need to wait separately from sending.

Use Plain for reliable direct delivery. CLI messages have no delivery ACK.
Public keys, secrets and paths are hex strings. Resolve an incoming six-byte
sender prefix to a full contact key before replying.

## Utility resource — decoding and encoding packets

These operations never open a connection, so they work equally on frames from the
trigger's **Raw Data** / **Log RX Data** sniffer events, from an MQTT bridge, or from a
capture file. Credentials are optional on the node for exactly this reason; the other
resources ask for the device only when they actually run.

**Decode Packet** takes the frame as hex and returns the header fields, route type,
payload type, hop path, payload, and the mesh's own packet hash. The input frame comes
back as `packet` (normalised hex, the same field the encoders output), so a workflow can
decode, filter on the fields, and forward the original bytes. On top of that:

| Given | You get |
|---|---|
| nothing | Advert contents (name, node type, location, public key), ACK codes, dest/src hashes, route and path |
| **Channel Secrets** | Channel message author and text, channel datagram bytes |
| **Private Keys** + **Peer Public Keys** | Direct message text, requests/responses, returned paths |

**Packet Types** filters the stream: non-matching frames produce no output item, so a
busy sniffer feed can be narrowed without a downstream IF.

Keys are node parameters rather than credentials on purpose — a key is a decoding input
here, and listing several is what lets one workflow read traffic for several identities on
one radio.

Direct traffic needs both halves. A packet carries only a one-byte sender hash, so the
sender's full public key has to be known in advance to derive the shared secret; supply
the contacts you expect to hear from.

The **Encode** operations cover every payload type the firmware defines, and return the
frame as hex plus its packet hash. Feed that to *Diagnostics → Send Raw Packet* to
transmit, or to a bridge.

| Needs | Operations |
|---|---|
| nothing | ACK, Control Data, Multipart, Raw Custom, Raw Frame, Trace |
| a channel secret | Channel Message, Channel Datagram |
| an identity private key | Advert |
| an identity key **and** the recipient's public key | Direct Message, Direct Datagram (REQ/RESPONSE), Anonymous Request, Path Return |

*Encode Direct Message* also returns `expectedAck`, the four bytes the recipient will send
back, so it pipes straight into *Message → Await Delivery*.

Set **Path Hash Size** to the mesh's own value (`pathHashSize` from *Device → Get Device
Info*): every repeater reads that byte to size the hash it appends.

*Encode Advert* signs with the private key you give it, so it can announce an identity the
device does not own — the basis for running several identities on one radio. Two caveats
the firmware imposes: an advert without a name is dropped, and a receiver that already
knows the key ignores any advert whose timestamp is not strictly newer than the last one
it stored. Keeping that timestamp moving is the workflow's job.

Receiving for an identity the device does not own works **only through the sniffer**:
`Mesh::onRecvPacket` decrypts direct traffic solely when the destination hash matches the
device's own key, so anything else never reaches the normal message path. Subscribe to
**Log RX Data** and decode the frames yourself. Acks, return paths and device-level
deduplication do not happen for such an identity either.

### About the keys

*Device → Export Private Key* reads the device's identity key, behind an explicit
confirmation toggle. It is the node's identity — whoever holds it can read every direct
message addressed to that node and can send messages as it, it lands in the execution's
data and in whatever the workflow logs, and it cannot be rotated without re-keying the
node and re-adding it to every contact. Nothing else in this package needs it.

Only advert signatures are authenticated in MeshCore. A channel message's author is a
plain string inside the encrypted text — any member of the channel can claim any name, so
treat a decoded author as a label, not an identity. Decode reports `signatureValid` on
adverts when **Verify Advert Signatures** is on.

## Asking a repeater for things

A repeater answers requests only from a node it knows, so the sequence is: have it in
your contacts (catch its advert, or *Contact → Add or Update*), then *Repeater → Login*
(an empty password is a guest login), then ask.

| Operation | Notes |
|---|---|
| *Get Status* | Uptime, packet and duplicate counters, airtime, battery, noise floor — decoded, with the raw bytes kept alongside |
| *Get Telemetry* | Cayenne LPP readings. A guest gets base telemetry only; the firmware masks the rest by role |
| *Get Neighbours* | Who the repeater hears, with SNR and how long ago. Returns nothing if its firmware was built without neighbour tracking |
| *Get Access List* | Its client list and roles — **admin only** |
| *Get Owner Info* | Firmware version, node name, owner text |
| *Get Avg Min Max* | Sensor nodes only; repeaters do not implement it |

*Get Self Telemetry* is the exception: it reads this device's own battery and sensors with
no radio traffic, no contact and no login.

All of these wait for a reply that travels over the air, so each carries **Extra Timeout
(Ms)** — raise it for a distant node rather than reading the timeout as a failure.

## How it works

The WiFi companion firmware accepts **exactly one TCP client at a time** and drops the
existing client when a new one connects. To avoid the action and trigger nodes kicking
each other off the radio, all nodes for a given device share **one connection per
`host:port`**, reference-counted, with a serialized command queue and push fan-out
(`nodes/shared/ConnectionManager.ts`).

`meshcore.js` is **bundled into the build artifact** (esbuild), so the published package
has no runtime dependencies and pulls in no native `serialport`. Commands missing from
`meshcore.js` are added by a small subclass (`scripts/vendor/meshcore-extended.mjs`),
grounded in the firmware's command/response layouts.

### Compatibility and validation in 0.10.0

The package bundles meshcore.js 1.15.1. The [Linux test harness](https://github.com/sleeply4cat/n8n-nodes-meshcore/tree/v0.10.0/test/headless)
runs the firmware handlers with simulated radio, storage and clocks. Each row below
was exercised with the packaged nodes in n8n 2.50.20 and 3.7.6.

| Companion and Repeater | Protocol | Operations | Events | Limitations |
|---|---|---:|---:|---|
| 1.16.0 and 1.17.1 | 13 | 95 | 19 | No local CLI or telemetry subscriptions |
| 1.18.0 | 14 | 96 | 19 | Requires a 1.19.0 repeater for telemetry subscriptions |
| 1.19.0 | 14 | 98 | 20 | All listed scenarios passed |

History tests use Sensor 1.19.0 throughout. Login Fail uses an injected failure frame.
The release checks also ran a live webhook → Get Device Time workflow through a shared
TCP multiplexer on both n8n versions with a physical 1.16.0 companion. Separate
read-only checks confirmed the companion's admin role and a direct repeater status
response. Writes, resets and message delivery were tested in isolation.

### Upgrading from 0.9.0

Existing node IDs, operation IDs and credentials still work. Review these workflows
before upgrading.

- Channel indices must be integers in 0–255 and refer to configured device slots.
  Set Channel accepts a 16-byte secret and a 1–31 byte UTF-8 name without NUL.
  Use Delete to clear a slot. Channel data types must be integers in 1–65535.
- Import checks the advert signature and reads back the contact. If firmware
  discards a duplicate after Share and Remove, supply a fresh advert.
- Reply waits drain pending messages first. Existing subscribers receive the
  backlog. Without a subscriber those messages are consumed. Only one wait per
  sender prefix can run on a shared connection. The first new message from that
  prefix can still be unrelated to the question.
- Signed Plain is receive-only on the companion. Read the room author's prefix
  from `senderPrefix` separately from `text`. Login returns additional role and
  firmware fields. Update strict JSON schemas accordingly.

### Sending as an arbitrary name

*Message → Send Channel Message With Custom Nickname* assembles the `GRP_TXT` packet on the host and
transmits it with `CMD_SEND_RAW_PACKET` (**firmware v1.16.0+ only**). It exists because the
device writes the author from its own `_prefs.node_name`, so `CMD_SEND_CHANNEL_TXT_MSG`
cannot carry a per-message name.

The crypto is `nodes/shared/channelHash.ts`, the same pipeline whose packet hashes are
already matched against real retransmissions by the reliable-channel-send path — the packet
builder only adds the header and the packed path-length byte. That byte's hash size is read
from the device (`path_hash_mode + 1`), because every repeater sizes the hash it appends by
it.

A channel message's author is an unauthenticated string inside the encrypted text: **anyone
on the channel can claim any name**, in this node or any other client. Do not treat a
received author as identity.

## Development

Use the Node.js version pinned in `.nvmrc` with its bundled npm. The package builds
against `n8n-workflow` 2.50.15 and uses the host's copy at runtime. Node.js 26 is
the development baseline. n8n 2.50.20 requires Node.js 24 or later, and n8n 3.7.6
requires Node.js 26 or later. The Docker images include their own runtime.

```bash
nvm install && nvm use   # or put Node.js 26.15.1 on PATH
npm ci
npm run lint
npm test                 # builds the nodes and bundles meshcore.js before testing
```

The npm `allowScripts` setting skips only the pnpm-only preinstall guard in
`eslint-plugin-n8n-nodes-base`. Native dependency install scripts still run.

### Code layout

Each folder under `nodes/MeshCore/resources/` owns the editor parameters in
`properties.ts` and the handlers in `operations.ts` for one resource. The parent
`properties.ts` preserves the editor field order, including the fields used by
several resources in `sharedFields.ts`. The parent `operations.ts` registers device
handlers. Utilities have a separate offline dispatch table so they never connect.
Direct and channel delivery live in `resources/message/`. Both the Message and
Repeater resources use the reply watcher.

Keep the existing resource and operation IDs when editing labels. The unit tests
in `test/unit/` compare the editor choices with the registered handlers. Docker
workflows live in `test/integration/`. Real-device probes in `test/hardware/` are
manual only. Old script paths are symlinks for compatibility.

### Local n8n and integration tests

Install Docker, curl and either Python 3 with bcrypt or htpasswd. Run one command
per terminal. The launcher builds and packs the plugin, installs the tarball offline
and mounts the resulting nodes directory read-only. Restart after code changes.

```bash
npm run dev
N8N_VERSION=3.7.6 npm run dev -- 5679
```

Open the printed loopback URL and sign in with `test@meshcore.local` / `Meshcore123`.
Use these credentials only for local testing. Ctrl+C stops the container. Each version
uses its own Docker volume (`meshcore-dev-<version>`). The previous local `.n8n-dev`
database is left untouched. Use different browser profiles for simultaneous logins
because cookies on the same hostname are shared across ports.

Run CI's disposable workflow check without radio hardware:

```bash
npm run test:integration                         # both versions, sequentially
N8N_VERSION=3.7.6 npm run test:integration       # one version
N8N_TEST_PORT=5679 npm run test:integration      # choose a free host port
```

Each run checks both node registrations and tests credentials against a TCP mock in
the container. It activates a managed telemetry subscription, injects unrelated and
matching binary frames and an advert, checks the device time and local CLI reply,
and removes the container. It never connects to a physical device. For manual
hardware testing, use an address reachable from Docker.

In a full n8n-mesh workspace, `MESHCORE_TEST_MUX=1 npm run test:integration`
runs the local `../bridges/muxproxy/meshcore_muxproxy.py` in a Python container
sharing n8n's loopback. A second client stays connected during the workflow, receives
the same simulated advert, and reads the clock before and after the event. This
optional mode requires the sibling bridge source. The standalone package and CI
use the simulator directly. The original n8n CLI dev command is available as
`npm run dev:cli`.

Manual alternative: `npm run build && npm link`, then in `~/.n8n/custom` run
`npm link n8n-nodes-meshcore`, and restart n8n.

### Releasing

Releases are published by `.github/workflows/publish.yml` with npm Trusted Publishing
(no npm token exists anywhere) and a provenance attestation, which n8n requires of
community nodes. Bump the version in a `Release vX.Y.Z` commit, then:

```bash
git tag vX.Y.Z
git push origin main vX.Y.Z
```

and approve the `npm` deployment in the Actions tab. The workflow refuses a tag that does
not match `package.json`. Its header lists the one-time npm and GitHub settings it relies
on and what each of them protects against.

See the [acceptance scenarios](ACCEPTANCE.ru.md) and [feature map](FEATURES.ru.md) for the isolated firmware tests.

## Manual device test checklist

Only use these checks on a dedicated test setup with permission for the specific
writes or transmissions. Connecting to a shared WiFi device directly can displace
another client. Use its multiplexer when available. See [hardware checks](test/hardware/README.md).

1. **Connectivity** — add credentials, click **Test** (should report connected).
2. **Round-trip** — Device → *Get Self Info* (exercises the AppStart handshake).
3. **Send** — Message → *Send Direct Message* to a known contact (expects a SENT reply).
4. **Receive** — MeshCore Trigger → *New Message*; send the device a message and confirm
   the workflow fires. For channel messages, `test/hardware/device-listen-channel.mjs <host>
   <port>` prints the parsed `author` / `text` / `rawText` fields.
5. **Lists** — Contact → *Get Contacts*; Channel → *Get Many*.
6. **Diagnostics** — Diagnostics → *Get Status* / *Trace Path* (binary-request path).
7. **Gap-command responses (least-verified)** — confirm these parse correctly:
   *Get Custom Variables*, *Get Tuning Parameters*, *Get Auto Add Config*,
   *Get Allowed Repeat Frequencies*, *Get Default Flood Scope*, *Get Advert Path*,
   *Get by Key*.
8. **Reconnect** — power-cycle/disconnect the device and confirm a running trigger
   reconnects and resumes.

## Breaking changes (0.9.0)

Packed `path_len` bytes are no longer output. Read as a number they look like a hop
count — a direct flood packet with 2-byte hashes showed `pathLen: 64` — when they are
really the hash size and the hop count packed together. Both are already output as their
own fields, so use those:

| Where | Removed | Use instead |
|---|---|---|
| Contact → Get Many / Get by Key / Find by Name / Find by Public Key Prefix, Trigger → New Advert | `outPathLen` (`-1` meant "no route stored") | `outPathHops`, `outPathHashSize` (both `null` when no route is stored) |
| Utility → Decode Packet | `pathLen` (also inside a decrypted PATH packet) | `hops`, `pathHashSize` |
| Contact → Get Advert Path | `pathLen` | `hops`, `hashSize` |
| Trigger → Path Discovery Response, Diagnostics → Discover Path | `outPathLen`, `inPathLen` | `outPathHops` / `outPathHashSize`, `inPathHops` / `inPathHashSize` |
| Trigger → Control Data | `pathLen` | `hops` |

Also new: Decode Packet returns its input frame as `packet`, so a workflow can decode,
filter on the fields and forward the original bytes.

## Breaking changes (0.8.0)

Three operations moved to the resource they actually belong to. A workflow using any of
them needs its MeshCore node re-configured — the operation itself behaves identically.

| Was | Now | Why |
|---|---|---|
| Diagnostics → Get Status | **Repeater → Get Status** | Only a repeater, room server or sensor answers it; a plain companion does not |
| Diagnostics → Get Neighbours | **Repeater → Get Neighbours** | Repeater only |
| Repeater → Sign Data | **Device → Sign Data** | Signs with *this* device's key; it never involves a repeater |

*Get Telemetry* stays in Diagnostics because it is the one request a plain companion does
answer (`MyMesh::onContactRequest` handles that type and no other).

## Breaking changes (0.3.0)

Field-name unification — workflows that read these specific keys from node output need
to be updated:

- Output key `pubKeyPrefix` is now `publicKeyPrefix` on every event/operation that emits
  it (direct message, telemetry response, status response, login success, path discovery,
  trace data, …). The 6-byte hex content is unchanged.
- UI parameter `Public Key Prefix Length` on *Diagnostics → Get Neighbours* — the
  parameter name was renamed from `pubKeyPrefixLength` to `publicKeyPrefixLength`
  internally; the displayed name is unchanged. Existing nodes need to be re-opened so
  n8n re-reads the default; node behavior is otherwise identical.
- UI parameter `Extra Timeout (Ms)` on *Diagnostics → Trace Path* and *Send Binary
  Request* — parameter name renamed from `extraTimeoutMillis` to `extraTimeoutMs`,
  matching the suffix used by all other timeout fields. Same re-open caveat.

*Reliable send* defaults: the new `pathRetries` (2) and `floodRetries` (2) mean a
*Send Direct Message and Await Delivery* node that previously resolved `delivered: false`
on timeout will now retry up to four times and then **throw** on final non-delivery (red
status). Set both to 0 to restore single-attempt behavior, or use n8n's *Continue On
Fail* to keep the failure as data.

## License

MIT
