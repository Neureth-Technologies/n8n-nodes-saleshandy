# Changelog

## 0.1.0 (2026-12-05)

First version.

- Saleshandy node with 15 resources: sequences, steps, subsequences, prospects, inbox, tasks, analytics, custom fields, email accounts, schedules, do-not-contact lists, clients, notes, attachments and team members.
- Saleshandy Trigger for 19 events. It registers its own webhook, checks a per-webhook header and drops repeated deliveries.
- "Return All" for every list, "Wait Until Finished" for imports and reconnects, and retries on Saleshandy's rate limit.
- Tested against Saleshandy's live API on 5 Dec 2026.
