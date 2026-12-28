# Response Review | JOPC prototype v5

**Start here.** For the test procedure and editable settings, open [HANDOFF.md](HANDOFF.md). The dashboard uses fictional messages until a file or a local feed is chosen. The request numbers in Feed checks are examples. Live ChatSurfer compatibility, throughput and permissions remain unverified.

Use this project to compare multi-room message review with the earlier NWS pilot. All supplied chat records and priority rules are fictional. No account, key or internet access is required to try the message workspace.

## Test the optional room connector

See [the integration guide](CHAT_INTEGRATION.md) for offline field mapping, bounded cursor pagination and a single-sweep connection check. The ChatSurfer contract remains unverified.

## Open the dashboard

1. Extract the entire ZIP. On Windows, right-click it and choose **Extract All**.
2. Double-click **dist/index.html** for the offline message workspace. Keep the files together.
3. For the optional local reader or the NWS pilot, open the extracted folder in VS Code. In **Terminal > New Terminal**, run:

   ```powershell
   python room_reader.py
   ```

   If Windows uses the Python launcher, run `py room_reader.py`. Requires Python 3.10+ and no packages. The server opens [http://127.0.0.1:8000/](http://127.0.0.1:8000/). If the browser does not open, follow that link. Stop the server with Ctrl+C. For another port, use `python room_reader.py --port 8001`.

**NWS alerts** opens the earlier weather pilot. It needs internet access for the National Weather Service and Leaflet. Its weather severity and review state are separate from the message queue.

## A short customer demonstration

1. Start in **Framework**. The sample has 20 messages across three rooms. There are 18 ordinary messages and two tagged exercises. The example priorities are P1 (highest), P2 and P3. The label next to each message identifies the matching phrase.
2. Click **Next update** once. Open the text of the bridge closure in Field reports. **Same event across rooms** shows both the hold from Coordination and the follow-up from Logistics. The sender, room ID, message ID, UTC timestamp and original text remain visible.
3. Star that message. Select **Actioned**, then open **History** and reopen the record. It stays in **Favorites**. The envelope toggles read status without recording a completed action.
4. Switch to **Automatic**. Select a repeated term and inspect the underlying messages. Choose **Summary** for counts by room and a source excerpt per event. Clear the filters and zoom the map. Only the area list follows the viewport. **No location** keeps messages without coordinates available.
5. Click **Layout** to move the queue or reorder the other panels. Expand a panel for more space. **Guide > Reset sample and rules** returns the demo to its initial state.

## Files the team will edit

| Path | What it controls |
| --- | --- |
| `dist/index.html` | Page structure, controls and script order |
| `dist/style.css` | Colors, responsive layout and dark theme |
| `dist/app.js` | Review actions, filters, summary, import forms, saved display preferences and local cache refresh |
| `dist/engine.js` | Parsing, message normalization, deduplication, term discovery and ranked rule matching |
| `dist/fixtures.js` | Fictional initial snapshot, three replay updates and sample rules |
| `dist/map.js` and `dist/boundaries.js` | Offline map, pan, zoom, grouping and viewport list |
| `dist/weather/` | Earlier NWS pilot, with navigation back to the new queue |
| `dist/verification.js` | Request estimates, snapshot merge and record-by-record comparison |
| `collector.py` | Shared request pacing, retries, last complete cache and status counters |
| `room_reader.py` | Optional local HTTPS reader and static file server |
| `examples/` | Replaceable JSON/CSV examples. The endpoint file uses a deliberately invalid host. |
| `test_review.js` and `test_reader.py` | Repeatable checks without external services |
| `verify_pipeline.py` and `replay.js` | Two end-to-end local HTTP runs with a simulated clock and the same browser engine |

Edit the files in VS Code, save them and reload your browser. No compilation step is needed. For a static host, publish only the contents of `dist`. The optional Python reader runs locally and is not part of the hosted site.

## Test an import

In **Import files**, select `examples/rooms.json` and `examples/messages.csv` together. Both represent the same 20 records. You should see 20 unique messages, not 40. Then select `examples/updates.json` and **Add to import**. The total should reach 23. A malformed selection leaves the previous view intact.

* Each row needs `room_id`, `message_id`, an ISO 8601 `timestamp` with a UTC offset or Z, and `text`.
* Optional fields include `source`, `room_name`, `sender`, `event`, `location`, `lat`, `lon` and `exercise`. The optional source distinguishes systems with overlapping room IDs. JSON can be a flat list or room objects containing `messages` as shown in the examples. CSV uses UTF-8 and a header row.
* The source, room ID and message ID form the record key. Latest timestamp wins. Equal timestamps keep the last occurrence. Repeated text in different rooms stays separate. An imported edit to the text or exercise flag reopens that record for review.
* Only an explicit exercise field (true, yes or 1) separates a training message. Unknown or missing exercise status stays in the main queue. The prototype does not infer exercise status from wording.
* Related messages share an exact event label and exercise status. Missing labels do not establish a relationship. The map uses supplied coordinates only. Place names are never geocoded. The age filter is relative to the latest imported timestamp or the fictional clock. Older points dim after an hour and remain searchable.
* The queue initially renders 60 records at a time. The header checkbox selects displayed records. When more results exist, select the whole displayed batch to reveal a separate confirmed action to mark every filtered result read.

## Compare keyword modes

**Framework** uses case-insensitive, whole-word or whole-phrase matching. Punctuation separates words. The highest priority wins. The detail view lists all matches. No match leaves the message in view. Use **Edit rules** to paste or import a CSV or JSON rule list. Choose the keyword and priority columns, then select **Apply framework**. `examples/framework.csv` and `examples/framework.json` give equivalent results. The file schema and P1–P3 scale are illustrative. Replace the mappings in `mappedRules` and `Review.framework` when the actual unclassified JOPC format is available.

**Automatic** counts a term once per message. It considers repeated words and adjacent word pairs after filtering common English words. The score equals message count plus distinct room count, with a two-point bonus for phrases. The display keeps at most 12 terms. Exercises have a separate term pool. These are discovery signals, not urgency estimates. Selecting a message shows the terms and counts. No model or external summarization service receives content.

**Summary** uses counts and source excerpts. An “all clear” or quoted message can still match an urgent phrase. Technicians should verify context before marking a request actioned.

## Feed checks

1. Open **Feed checks** beside **Next update**. In the initial sample, select `examples/rooms.json` and choose **Compare records**. Expect 20 matching messages. Both ordinary and exercise messages count.
2. Close the panel, select **Next update** once and compare that same file again. Expect one extra message. No external service was contacted.
3. In the planner, enter 10 rooms, 1 page, 1 process, a 30-second interval, a hypothetical 30 requests/min limit and a 20% reserve. The result is 20 required and 24 available. Change pages to 2. Demand rises to 40. This control models a plan only and never changes server settings.
4. To inspect the local sample feed, run `python room_reader.py`, choose **Import files**, then **Connect to local feed**. Without a configuration it serves the same bundled example every time.

## Verification

In the extracted project folder, run the following with Python 3.10+ and Node 18+. No package installation or live service is required.

```powershell
python -m unittest -v
node --test test_review.js
python verify_pipeline.py
```

The last command performs two synthetic replays. Expect 6,000 of 6,000 unique records in the complete run. Expect 5,999 in the second run, with the missing message identified as room 0, ID 599. This deliberate error checks whether a silently incomplete 200 response is detected. The process exits unsuccessfully if the missing message goes undetected.

Imported records, comparison times, custom rules and their review state belong to the current tab. Sample marks, layout and theme persist locally. A configured reader holds its most recent complete sweep in memory until shutdown. There is no shared history, durable recovery or multi-user service.

The state outlines are from PublicaMundi MappingAPI in the original weather prototype. The NWS view uses public NWS data and Leaflet 1.9.4. Do not place endpoint configurations, credentials or real test logs inside the website.
