# Unclassified room integration test

**Status** — Generic, read-only HTTPS adapter. No live ChatSurfer endpoint or account has been verified. All names and limits in the supplied files are fictional. Do not point the example at a real service without confirming its contract.

## Try the field mapping without a connection

From the project root in PowerShell, using Python 3.10 or newer, run

```powershell
python room_reader.py --config examples/contract.example.json --validate-page examples/contract.page.json
python -m unittest -v
```

The first command checks the first configured room against one saved page. Expect one record and no more pages. It never reads credentials, opens a socket or verifies the service. The same command accepts a locally held, approved sanitized response. Keep actual profiles and samples outside Git. Never post restricted material, tokens, certificates, room URLs or operational messages in the public repository.

## Confirm the interface before live use

Ask the service owner for the approved read method and authentication, identifier uniqueness across servers, an empty page, a continuation page and a terminal page, timestamps and edit semantics, exercise metadata, history retention, allowed rate and quota scope. Confirm the room membership and test plan with JOPC. The public [release notes](https://chatsurfer.nro.mil/help/changelogs/4.15.0) reference API authentication documentation but do not establish this mapping.

Use the optional profile only for one HTTPS GET endpoint per room with a stable window and a string continuation token passed in a query parameter. For complete snapshots use the existing reader.example.json contract. If the provider requires another transport, authentication, certificate handling, offset paging or a streaming subscription, stop and implement the documented contract before testing. No scraping or login automation is included.

| Setting | Meaning |
| --- | --- |
| profile.room, items, next | Dot-separated object paths starting at the response root. Require a matching room ID, an array of messages and an explicit final null or nonempty next token. |
| profile.fields | Dot-separated paths relative to each message. Require ID, ISO timestamp with seconds and zone, text and a boolean exercise flag. Omit optional mappings if unavailable. Every configured path must exist. |
| profile.parameter | Query parameter for subsequent pages. The reader never follows an externally supplied continuation URL. Use only if the provider permits a cursor in the query. |
| profile.max_pages | Hard maximum per room including the initial page. More data at this ceiling rejects the sweep. |
| record_limit | Optional exclusive upper bound on staged rows per room, including overlapping copies. Each HTTP body is also limited to 8 MiB. |

## Run on an approved workstation

Use a private local configuration. Set allowed_host and the fixed authorized URLs. Supply REVIEW_API_TOKEN through the local process environment only if the approved service uses bearer authentication. Never disable TLS verification. Size the budget using rooms × max_pages × 60 / poll_seconds per process. Include other consumers and reserve. Check the configured rate against the actual service terms.

```powershell
python room_reader.py --config "../rooms.local.json" --check-once
```

This spends real requests, attempts one sweep, prints counts without room IDs or message bodies and exits. Start with one authorized test room. If denied, resolve access before proceeding. Honor cooldowns and the full quota window across restarts because counters are in memory. After a successful check, repeat with two authorized rooms and compare against an independent record.

```powershell
python room_reader.py --config "../rooms.local.json"
```

Choose **Import files → Connect to local feed** on the local dashboard. Use **Feed checks** to compare an independent source log, review request totals and measure delivery delay as described in HANDOFF.md. Stop with Ctrl+C. The public demo never runs this connector.

Each sweep starts from the configured URLs. A cursor is scoped to that sweep. No durable checkpoint or guaranteed recovery across a source retention gap exists. Mixed or silently truncated responses may be indistinguishable from complete ones. Test busy rooms, outages, edits, overlapping pages and stale data before acceptance.
