# Changelog

## 0.2.0 (2026-12-08)

Changes from n8n's manual review for verification.

- Optional inputs now sit in collections:
  - *Prospect → Get Tags*: **Search** is under **Filters**.
  - *Sequence → Create*: **Start Paused** is under **Additional Fields**. New sequences are still paused when it is left out.
  - *Analytic → Export Sent Emails*: **Sequence IDs** is under **Filters** and stays optional.
- *Analytic → Get Engagement Report*: **Sequence IDs** is now a required field.
- The warning notices on the node forms are gone. Each one-line warning is now part of its operation's description. The trigger's steps for removing a webhook in Saleshandy are in the README.
- Saleshandy Trigger: switching a workflow off now clears the webhook ID, check value and remembered events stored in n8n. Switching it on again still reuses the same Saleshandy webhook.

Workflows built on 0.1.x need one change: a *Sequence → Create* node that had **Start Paused** switched off must add it again under **Additional Fields** and switch it off, or the new sequence will be paused.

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
