# Changelog

## 0.2.0 (2026-12-08)

Changes from n8n's manual review for verification.

- Optional inputs now sit in collections:
  - *Prospect → Get Tags*: **Search** is under **Filters**.
  - *Sequence → Create*: **Start Paused** is under **Additional Fields**. New sequences are still paused when it is left out.
  - *Analytic → Export Sent Emails*: **Sequence IDs** is under **Filters** and stays optional.
  - The same rule applied to the rest of the node: *Sequence → Send Test Email* (**Preview Text**), *Prospect → Change Status in Sequence* (**Resume After**), *Custom Field → Get Many* (**Include System Fields**), *Do-Not-Contact List → Get Many / Get Items / Search Items* (**Search**, **Item Type**), *Client → Get Many* (**Search**) and *Inbox → Get Outcomes* (**Category**).
  - *Subsequence → Update*: the **Replace Conditions** switch is gone. Add **Replace Conditions With** under **Update Fields** to replace the conditions.
- Inputs that are needed in some cases are now required where they apply:
  - *Analytic → Get Engagement Report*: **Sequence IDs**.
  - *Task → Complete*: a new **Task Type** choice. For a call task, **Call Outcome** is required; other tasks no longer send one.
  - *Do-Not-Contact List → Search Items*: **Email or Domain**.
  - *Client → Assign*: **Client**.
  - *Custom Field → Create*: **Currency** for currency fields. *Schedule → Create*: sending days, start and end time.
- The warning notices on the node forms are gone. Each one-line warning is now part of its operation's description. The trigger's steps for removing a webhook in Saleshandy are in the README.
- Saleshandy Trigger: switching a workflow off now clears the webhook ID, check value and remembered events stored in n8n. Switching it on again still reuses the same Saleshandy webhook.
- Fix: *Sequence → Get Sending Accounts* returns an empty list for a sequence with no sending accounts. Saleshandy answers that case with an error ("Failed to fetch sequence email accounts"), which the node used to pass on. Found by the live retest of 0.2.0 inside n8n.

Workflows built on 0.1.x keep working, except where a moved input was set to something other than its default. Open these nodes and set the value again in its new place:

- *Sequence → Create* with **Start Paused** off (otherwise the new sequence is paused)
- *Task → Complete* on call tasks (choose **Task Type: Call** and the outcome)
- *Subsequence → Update* that replaced conditions
- any of the searches, filters, **Preview Text** or **Resume After** listed above

## 0.1.1 (2026-12-07)

Documentation only. The node, credential and trigger are unchanged.

- README: a 3-minute demo video near the top. It shows installing from npm, passing the credential test, creating a paused sequence with an email step, and the AI Agent tool. Watch it on YouTube. This release puts it on the npm page too.

## 0.1.0 (2026-12-05)

First version, published as `n8n-nodes-saleshandy` by Neureth Technologies.

- Saleshandy node with 15 resources: sequences, steps, subsequences, prospects, inbox, tasks, analytics, custom fields, email accounts, schedules, do-not-contact lists, clients, notes, attachments and team members.
- Saleshandy Trigger for 19 events. It registers its own webhook, checks a per-webhook header and drops repeated deliveries.
- "Return All" for every list, "Wait Until Finished" for imports and reconnects, and retries on Saleshandy's rate limit.
- Tested operation by operation against Saleshandy's live API on 5 Dec 2026, and inside n8n 2.44.6.
- "Start Paused" on Sequence → Create, because Saleshandy creates sequences active.
- Fixes from testing: numeric channel and priority codes, WhatsApp voice steps take a message, do-not-contact items field, subsequence progress codes, Task → Get list shape, unread count as a number, bulk-action busy retry.
- Email accounts: *Update Many* requires the sender's last name, so Saleshandy no longer clears it; *Reconnect* explains that only SMTP/IMAP mailboxes can be reconnected through the API.
- Trigger: "Task Updated" covers channel task events, Saleshandy's sample event is skipped on live workflows, task events are simplified, and `receivedAt` is always set.
