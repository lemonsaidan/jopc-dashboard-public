# JOPC dashboard developer handoff

See [the optional profile guide](CHAT_INTEGRATION.md) for paged JSON responses and one-time checks. Complete snapshots remain the default.

## What the team can demonstrate

The demo combines rooms, explains rule matches and compares an independent test list to the whole workspace. A local Python reader demonstrates paced polling of a generic complete-snapshot contract. The public help references developer documentation, but the project has no approved ChatSurfer interface specification, room authorization or verified quota. A live decision depends on testing the authorized interface.

[ChatSurfer release notes about API authentication](https://chatsurfer.nro.mil/help/changelogs/4.15.0) · [Subscription match exports](https://chatsurfer.nro.mil/help/articles/Subscriptions) · [Exercise mode](https://chatsurfer.nro.mil/help/articles/Create-Room)

## Follow a message through the code

1. **Load the interface.** Open `dist/index.html` directly for the offline demo. Its script order loads the geography, fictional scenario, engine, validation helpers, map and finally the controller. These are the editable source files. There is no compilation step or minified copy to regenerate.
2. **Choose a source.** `dist/app.js` starts with `Demo.messages`. Manual CSV or JSON files enter through `importData()`. The optional local reader enters through `refreshLocal()`. Manual imports validate the complete selection before replacing the old view.
3. **Read rooms.** A configured `room_reader.py` binds to loopback, starts one `Collector.run()` in `collector.py` and serves the dashboard. Each `cycle()` stages rooms sequentially. `reserve()` spaces and counts request starts before calling `read_room()`. An unsuccessful room invalidates the sweep. The reader publishes only the last complete set and a separate health record.
4. **Refresh the view.** While connected, the browser reads the local cache every five seconds when no dialog is open. Closing a dialog triggers a check. The reader continues with the browser closed. A session change requires reconnecting. A skipped generation warning means this tab did not consume every sweep. Check the independent log before claiming coverage.
5. **Normalize and merge.** `Review.records()` expands a room envelope. `Review.messages()` validates fields. `Verification.merge()` combines new records with the tab's earlier versions. The newest timestamp wins and later input breaks ties. The normalized source, room ID and message ID form the key. An edited message may reopen for review. No deletion or revision protocol has been assumed.
6. **Prioritize and display.** `rank()` in the controller separates exercises. `Review.rank()` in the engine assigns reasons. `render()` applies review state and filters, sorts and draws a bounded batch. Every loaded key, including hidden and history records, participates in comparison. A visible row number is temporary.
7. **Verify.** `compareLog()` parses the expected file. `Verification.compare()` checks the normalized source key, timestamp, text, sender, exercise flag, event, location and coordinates. Identical IDs across different rooms remain distinct. The report shows the first 20 references in each error category. It does not validate attachments, formatting, reply relationships, deleted versions or the correctness of priority decisions.

## Where to change behavior

| Task | Source and function | Safeguard |
| --- | --- | --- |
| Adapt provider auth and response fields | `room_reader.py` in `make_worker`, `read_room`, `normalize_room` | Obtain approved docs first. Add a sanitized fixture and failure tests. |
| Adjust sweep interval and per-process cap | Local configuration read by `read_config` and `validate_budget` | Reserve budget for all processes and other account traffic. Never hard-code a service quota. |
| Handle provider pages | `Collector.cycle` and `reserve`, then `read_room` | Budget every page and retry. Do not mark a generation complete before the documented final page. |
| Handle revisions or deletes | `dist/engine.js` in `messages` and `dist/verification.js` in `merge` | Confirm provider ordering and tombstone semantics. Test out-of-order replay. |
| Change JOPC file mapping | `dist/app.js` in `ruleColumns`, `mappedRules`, then `dist/engine.js` in `framework` | Keep the example priorities separate from customer-approved ones. |
| Adjust discovery and exercise logic | `dist/engine.js` in `discover`, `rank`, `messages` | Keep labeled exercises separate. Test known examples of ambiguous language. |
| Change priority colors and labels | `tone`, `render`, `renderSupport` in `dist/app.js` and variables in `dist/style.css` | Check labels in both themes and map pins. |
| Change layout, review states or detail | `setLayout`, `mark`, `inTab`, `act`, `source`, `init` | Recheck favorite persistence, reopen and bulk action scope. |
| Adjust map or geography | `dist/map.js` in `makeMap`, `project`, `fit` | Match the SVG viewBox. Update both boundary datasets together. |
| Change weather pilot | `dist/weather/app.js` in `refresh`, `filtered`, `render` | The weather timer is unrelated to room polling. |

## Example configuration and formats

JSON and CSV files in `examples/` are pure data, so their field explanations live here. In VS Code, open the extracted folder, then **Terminal → New Terminal**. The project root contains `room_reader.py`. On Windows, substitute `py` for `python` if necessary.

| File or field | Purpose |
| --- | --- |
| `rooms.json`, `messages.csv` | Equivalent 20-message datasets. The JSON nests messages by room. CSV repeats the room on every row. |
| `updates.json` | Three additional fictional posts. Use **Add to import** after loading the initial data. |
| `framework.csv`, `framework.json` | Example keyword and priority pairs. P1 is highest. Confirm actual headers and order with JOPC. |
| `reader.example.json` | Illustrates the complete-snapshot contract. Its reserved placeholder hostname is intentionally rejected. |
| `allowed_host`, `rooms` | One authorized hostname and a unique string room ID, optional display name and full approved HTTPS URL per room. |
| `bearer_auth` | Boolean. If true, read `REVIEW_API_TOKEN` from the local process environment. This is an example mechanism only. Do not store credentials in URLs or source. |
| `poll_seconds` | Integer target between starts of complete sweeps. A slow sweep is never overlapped. |
| `max_requests_per_minute` | Integer budget for this one process, enforced on attempted starts in a rolling 60-second window. It also determines minimum call spacing. |
| `timeout_seconds` | Positive socket timeout, default 8. It does not bound the duration of the whole sweep. |
| `record_limit` | Optional positive integer. If a known per-room response ceiling is reached, reject the ambiguous snapshot until a documented paging adapter exists. |

Only after the service owner confirms an approved matching HTTPS contract, put a validated copy of the settings outside the source tree. A configured launch starts provider requests immediately, even if no browser is open. Stop with **Ctrl+C**. The unconfigured launch never reads an external chat service.

```powershell
python room_reader.py --config "..\rooms.local.json"
```

The adapter expects one complete array of messages per URL or a room object with a `messages` array. Use opaque string IDs, an ISO timestamp with seconds and timezone, and nonblank source text. A timezone example is `2026-12-10T14:58:00Z`. Check room ID mapping explicitly when responses omit it. Source defaults to `local` for the reader, so use that same source in the reference list. Coordinates must form a valid pair. Only an explicit positive exercise flag routes a message to Exercises. Confirm sender aliases, event label and any tag conversions before live comparisons.

## Establish whether collection can keep up

**Obtain the operating envelope.** Ask the service owner for access, the approved interface and authentication, permitted rooms, how quota is shared, burst and sustained limits, page size, permitted cadence, cursor lifetime, history retention, stable IDs, ordering, edits and exercise metadata. Ask JOPC for expected rooms, peak traffic per busiest room, maximum acceptable delay and recovery time. A subscription export contains matching records. Do not assume it represents a complete room.

**Estimate calls before contact.** Requests/min = rooms × pages per room × independent processes × 60 ÷ seconds per sweep. Add other endpoints, auth calls and retries if chargeable. Use worst-case page depth during a burst. If limits are shared, subtract other clients and allocate per process. The UI example uses 30 requests/min and a 20% reserve. Neither is a confirmed ChatSurfer value. The reserve affects only the planner. If the approved cap were 30 and the team wanted 20% spare, set the one-reader budget to at most 24. The collector enforces its explicit process budget, not an account-wide policy.

**Check data depth separately.** At 4 new messages/s in one room, a 30-second gap creates 120 arrivals. A hypothetical latest-100 endpoint can lose at least 20 messages in that interval even with 100% HTTP success. Compute peak arrivals over the longest actual gap including retries, outages and slow responses. If the source cannot return that backlog, obtain a documented replay cursor, complete export or authorized event stream. Slowing polling may reduce requests while increasing message loss.

**Run the approved acceptance exercise.**

1. Use a fresh test session with empty authorized unclassified rooms. Synchronize clocks. Start with one room, then two, then the intended room count. Have a second person keep an independent ledger of expected source IDs, UTC timestamps and content. Use a complete approved room export if available. Do not generate the reference from the dashboard output.
2. Start the reader and connect the foreground dashboard before posting. Include ordinary messages, distinct rooms with identical text, replies, edited text, exercise tags, quiet intervals and an agreed peak burst. Use the approved test rate. Keep deliberate service failures and quota tests on the local simulator unless explicitly authorized in a test environment.
3. Close dialogs during timing. After collection settles, open **Feed checks**. Record peak requests, failed and slow sweeps, longest gap and any skipped generations. Compare the independent CSV or JSON containing every expected message for the loaded window. A new tab, restart or reconnect begins a new comparison window. Repeated source IDs collapse to the latest version.
4. Measure time from source timestamp to first insertion in the client dataset. Report nearest-rank p95, maximum, coverage denominator and clock errors. Use newly sent messages for timing. Preexisting records make the delay look artificially large. If edits keep their original timestamp, verify edits separately. The timer includes waiting for a full sweep plus browser refresh. A 30-second interval does not promise 30-second delivery.
5. For a controlled client disconnect, keep sending permitted test records. Reconnect and compare the entire expected window. Test a restart separately. The current process stores no durable cursor. If history cannot be recovered completely, do not approve it for continuous monitoring.
6. Proposed pass criteria are zero missing, unexpected, changed or duplicated final records, correct room and exercise assignment, observed peak within the approved allocation, no unexplained failures or throttling and full timing coverage within JOPC's agreed p95 and worst-case limits. Repeat at representative peak and over a full operating period. Do not sign off on an incomplete measurement.

## Failure behavior and limits

- A timeout or malformed room discards the whole staged sweep. The previous good cache stays visible and stale. A single unavailable room can delay all rooms. The status also goes stale after two target intervals without success.
- HTTP 429 or 503 triggers a shared delay. A valid Retry-After sets a minimum. Otherwise the reader waits one period, then increases the delay on repeated failures. HTTP 401 or 403 stops polling until an authorized restart. Do not share any real credentials with the demo.
- The reader rejects recognized pagination signals, partial responses, declared total mismatches and bodies above 8 MiB per response. It cannot infer missing records from a silently capped 200 response. It does not implement ChatSurfer-specific sign-on, pagination or replay.
- Cache, counters and rate history reset with the process. Observe any existing cooldown before restarting. The tab retains merged records until replacement or reload. A suspended tab can miss snapshots. There is no cross-machine coordination, retention policy, shared review queue or durable audit store.
- Use only approved, sanitized unclassified test content on an approved machine. Keep real logs and local configuration outside the distributable project. A production deployment requires service-owner review of authentication, access controls, retention and audit.
