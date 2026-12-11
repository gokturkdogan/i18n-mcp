# Owner Acceptance — Localization MCP (macOS)

Two separate procedures:

- **Part A — preparation only.** Nothing is sent and no file is changed. You never press an enabled Send Request.
- **Part B — the first real API request.** It submits real records to the company localization service and then changes source files automatically. Run it only after separate, explicit approval.

`QUICK_START.md` covers installation; `MANUAL_SMOKE_TEST.md` is the long synthetic-fixture variant.

## Part A — Preparation-only acceptance (no request, no file change)

Record for each environment: macOS version, IDE and version, Claude Code version (if used), result.

1. **Restart Cursor completely.** Use ⌘Q, not just closing the window, and reopen it.
2. **Check health.** Ask the Cursor Agent: *"Call localization_health."*
3. **Build ID.** The `Build:` line must show the ID that `node "$INSTALL/scripts/cursor-config.mjs"` printed (for the current baseline: `c8a910e5dfba`), with `(compiled)`, `34 tools registered`, and Node and Git `SUPPORTED`.
4. **staleProcess.** There must be **no** `WARNING: STALE PROCESS` line. If there is one, quit again with ⌘Q.
5. **Register in Claude Code.** Run `node "$INSTALL/scripts/claude-code-config.mjs"` and then the printed command (or the same command with a bundled `claude` path). Restart the IDE. `/mcp` must show `localization-mcp` connected. With Claude Code 2.1.341, `claude mcp list` shows "Not checked (folder not trusted)" until Claude has been started once in that folder.
6. **Open an approved development repository.** Use an existing repository and branch that you approved for this test. Make a small uncommitted change that adds two or three Turkish static texts to one Vue or HTML component. Do not commit it.
7. **Invoke the native prompt.** In Cursor, type `/` and choose **localization**. In Claude Code, type `/` and choose the `localization` prompt of `localization-mcp`; note the exact name shown. Plain language also works: *"Localize my current Git changes and open the Localization Review."*
8. **Observe the browser review.** With activation on, the review must open **directly in your default browser**, also from Cursor. The address bar shows `http://127.0.0.1:<port>/review` without `#b=…`. The agent says it opened and shows no link. If the agent shows a view-only link instead, record that.
9. **Stores and tags.** No store is ticked by default. Tick and untick each of the five stores (Beymen, Beymen Club, Beymen Beauty, Network, Divarese) and "Select all" / "Clear all". `atlas` is preset; add and remove a tag.
10. **Exact JSON.** With one store ticked, the JSON shows one record per text, with `tenantId`/`storeId` of that store, `"lastModifiedId": 0`, your tags, the Turkish text as `tr` and the English as `en`. Press **Copy** and paste into a scratch editor: the text is identical. Copy sends nothing.
11. **Execution readiness.** **Do not press Send Request.** Check:
    - when sending is possible, Send Request is enabled and the line under it says the source texts will be localized automatically on success;
    - API settings (collapsed) shows "Default URL.";
    - unticking all stores disables Send Request again;
    - if a text cannot be localized automatically, Send Request is disabled with that reason until you untick it.

    Then press **Close review**, discard your test change in the IDE, and check that `git status` shows no other differences.

**Pressing the enabled Send Request at this point sends the reviewed records to the company localization service and edits the source files.** That belongs to Part B only.

## Part B — Real company API acceptance plan (needs separate explicit approval)

Not executed in this phase. The owner fills in the placeholders before approval.

| Item | Value |
|---|---|
| Repository and branch | `<approved test repository>` on `<approved branch>`, clean working tree, VPN connected |
| Test occurrence | One new static Turkish text in one component file, in an ordinary element text (for example `<p>Çok Satan</p>`), not inside an existing `t()` call |
| Key | A unique, owner-approved test key, for example `zzActivationTest.smoke.bestSeller` (must not exist remotely) |
| Values | TR `Çok Satan` (the source text, read-only) · EN `Best Seller` |
| Store | Exactly one: `<approved store>` (for example Beymen = tenantId 1, storeId 1) |
| Tag | `atlas` only (or one approved tag) |
| Destination | The compiled-in default endpoint shown in API settings as "Default URL." (plain HTTP POST, `accept: */*`, `Content-Type: application/json`, no authentication) |

**Expected request bytes** (Beymen, tag `atlas`; 331 bytes, sha256 `2c79dcfbf6bf0190b4c924de69acd463b85f82abcf76546ddf815959fdd41904`, produced by the packaged builder):

```json
[
  {
    "key": "zzActivationTest.smoke.bestSeller",
    "storeId": 1,
    "tenantId": 1,
    "lastModifiedId": 0,
    "tag": [
      "atlas"
    ],
    "values": [
      {
        "value": "Çok Satan",
        "languageCode": "tr"
      },
      {
        "value": "Best Seller",
        "languageCode": "en"
      }
    ]
  }
]
```

The JSON in the review must be byte-identical; Copy it and compare before pressing Send Request.

**Procedure:**
1. Part A steps 1–11 pass in the same session.
2. In the review, untick every text except the test occurrence. Set the key and EN, tick the one store, and compare the JSON with the expected bytes above.
3. Press **Send Request once**.

**Expected response verification:** the server accepts only a complete success response as specified in `API_CONTRACT.md`: `isSuccess: true` and, for the key × store, the record with the same key, tenantId, storeId, tags and **both** the `tr` and `en` values. Expected result lines:
- `API: 1/1 records successfully upserted.`
- `Source: 1 static text(s) localized across 1 file(s).`
- `Localization completed.`

The real two-language response has never been observed. If it differs (for example only TR returned, other field names, an error schema), the result says the response was not a complete success and **no source file changes**. Record the raw response shown in the review and report it. The parser is not changed without a separate decision.

**Expected source replacement:** only the test occurrence's exact span becomes the repository's localization expression for the key (for example `{{ t('zzActivationTest.smoke.bestSeller') }}`). The documented `useI18n` binding is added only if the file has none. Nothing else in the file changes.

**Expected Git status:** `git status --short` lists only that component file as modified (it was already modified by the test change). `git diff` shows only the replaced span (and the binding line, if one was needed). `git rev-parse HEAD` is unchanged; there is no new commit and the index is unchanged.

**Failure handling:**

| Result | Meaning and action |
|---|---|
| "API request not sent … Source files were not changed." | Nothing left the machine (VPN, destination, lock or freshness). Fix the cause; a new review can be sent |
| "The API response was not a complete success. Source files were not changed." | Partial or unexpected response. Keep the raw response, check the record in the service, report |
| "The API result is uncertain and was not retried. Source files were not changed." | Timeout, HTTP error or unreadable response: the record may or may not exist. Check it in the service before any new request |
| "API succeeded; source replacement was blocked. Nothing was re-sent." | The record exists; the file changed meanwhile or could not be written. Make the source edit by hand, or revert the test change |
| Recovery required / interrupted | `PRODUCTION_ACTIVATION.md` §F |

**After the test:** delete the test key in the localization service if it must not stay. Revert the test change in the repository with your own Git workflow; the server never runs Git commands that change anything.
