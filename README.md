<p align="center">
  <a href="https://www.neureth.com/?from=n8n-node"><img src="https://raw.githubusercontent.com/Neureth-Technologies/n8n-nodes-saleshandy/main/assets/neureth-badge.png" width="72" height="72" alt="Neureth"></a>
</p>
<p align="center"><b>Built and maintained by <a href="https://www.neureth.com/?from=n8n-node">Neureth Technologies</a></b></p>

# <img src="https://raw.githubusercontent.com/Neureth-Technologies/n8n-nodes-saleshandy/main/assets/saleshandy-tile.svg" width="44" height="44" alt="Saleshandy logo" align="absmiddle"> Saleshandy for n8n

Run [Saleshandy](https://www.saleshandy.com/) from your n8n workflows: sequences, steps, prospects, the unified inbox, tasks, analytics and more. A trigger starts a workflow the moment a prospect replies, opens, clicks, bounces or unsubscribes. Every operation was tested against Saleshandy's live API.

[Demo](#see-it-in-action) · [Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Trigger](#trigger) · [Usage notes](#usage-notes) · [Compatibility](#compatibility) · [Version history](#version-history)

## See it in action

<a href="https://youtu.be/AqUpmLpU9U8"><img src="https://raw.githubusercontent.com/Neureth-Technologies/n8n-nodes-saleshandy/main/assets/demo-thumbnail.png" width="640" alt="Watch the 3-minute demo of Saleshandy for n8n"></a>

A 3-minute demo on a fresh n8n: install the node from npm, connect Saleshandy and pass the credential test, create a sequence that starts paused, add an email step, and give an AI Agent the Saleshandy tool. [Watch it on YouTube](https://youtu.be/AqUpmLpU9U8).

## Installation

In n8n, open **Settings → Community Nodes → Install** and enter:

```
n8n-nodes-saleshandy
```

See n8n's [community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

## Credentials

1. In Saleshandy, open **Settings → API Key → Create API Key**. Saleshandy shows the key only once, so copy it straight away.
2. In n8n, create a **Saleshandy API** credential and paste the key.

n8n checks the key by reading your team list. The API is available on all Saleshandy plans. Saleshandy's help centre lists webhooks (used by the trigger) for the Pro plan and above.

## Operations

| Resource | Operations |
|---|---|
| **Sequence** | Create · Get Many · Pause · Resume · Get Settings · Update Settings · Change Schedule · Set Sending Priority · Get / Add / Remove Sending Accounts · Send Test Email · Verify Prospect Emails |
| **Step** | Create (email, LinkedIn, call, WhatsApp or custom task) · Get Many · Get Variants · Add Variant · Update Variant |
| **Subsequence** | Create · Get Many · Get Settings · Update |
| **Prospect** | Import · Import to Sequence · Add to Sequence · Get Many · Update Fields · Add Tags · Remove Tags · Get Tags · Set Outcome · Change Status in Sequence · Unsubscribe · Get Notes · Get Sequence History · Check Email Verification · Get Import Status |
| **Inbox** | Get Many · Get Thread · Get Email · Reply · Get Unread Count · Get Reply Categories · Get Outcomes |
| **Task** | Create · Get · Get Many · Complete · Skip · Snooze · Skip Many · Snooze Many · Get Bulk Status · Get Counts · Get Assignees |
| **Analytic** | Get Sequence Stats · Get Engagement Report · Get Email Account Stats · Get Team Stats · Export Sent Emails |
| **Custom Field** | Create · Get Many · Update |
| **Email Account** | Get Many · Reconnect · Get Connection Status · Update Many |
| **Schedule** | Create · Get Many |
| **Do-Not-Contact List** | Get Many · Get Items · Add Items · Search Items |
| **Client** (agency) | Create · Get Many · Assign Sequences or Accounts |
| **Note** | Create · Update · Upload Attachment |
| **Attachment** | Upload |
| **Team Member** | Get Many |

Every operation works as a tool for n8n's AI Agent. Dropdowns load your real sequences, steps, variants, sending accounts, schedules, fields, tags, outcomes, lists, clients and team members.

## Trigger

**Saleshandy Trigger** starts a workflow on any of these events:

- **Email:** sent, opened, link clicked, bounced
- **Reply received** (sequence replies; not replies sent from the unified inbox)
- **Prospect:** unsubscribed, finished, outcome changed
- **Sequence paused**
- **Email account:** disconnected, paused
- **Inbox test completed**
- **Tasks:** created, updated, updated in bulk, plus call, LinkedIn, custom and WhatsApp task updates

When you switch the workflow on, the trigger registers its own webhook in Saleshandy, named `n8n · <workflow name>`. It adds a check header with a random value and rejects any call that doesn't carry it. It also drops repeated deliveries (Saleshandy retries failed ones) and, by default, returns one flat row per event, with `receivedAt` always set.

- **Task Updated** also covers the channel-specific events Saleshandy actually sends: call, custom, LinkedIn and WhatsApp task updates.
- **Saleshandy's sample event:** when a webhook is created or switched back on, Saleshandy sends one sample (a prospect named "Piyush"). The trigger skips it on live workflows and shows it while you test in n8n, so you can see the data shape.
- **What we saw on 5 Dec 2026:** Saleshandy did not send *Task Created* for a task made through its API, or *Prospect Unsubscribed* for an unsubscribe made through its API. Real *Prospect Outcome Changed* events carry no timestamp, so use `receivedAt`.

### Switching a trigger workflow off for good

Saleshandy's API has no way to delete or pause a webhook, so the trigger can't remove its webhook when you switch the workflow off. To stop Saleshandy sending:

1. Switch the workflow off in n8n.
2. In Saleshandy, open **Settings → Webhook**.
3. Find the webhook named `n8n · ` followed by the workflow's name (test runs end in `(test)`).
4. Delete it.

If you skip this, Saleshandy keeps sending to the old address and emails you about failed deliveries.

When the workflow is switched off, the trigger forgets the webhook's ID and check value inside n8n. If you switch the same workflow on again before deleting the webhook, the trigger finds it by address and events, restores both values from its headers, and reuses it instead of creating a second one.

### If Saleshandy leaves the new webhook paused

Saleshandy tests every new webhook. If its test delivery to your n8n address fails, it keeps the webhook paused, and the node tells you so. To fix it:

1. Make sure your n8n webhook address is reachable from the internet.
2. Delete the paused webhook in **Saleshandy → Settings → Webhook**.
3. Switch the workflow on again.

## Usage notes

- **New sequences start active in Saleshandy, with your default mailbox attached.** *Sequence → Create* pauses the new sequence straight away, so prospects added later don't start receiving emails by surprise. To leave it active, add **Start Paused** under *Additional Fields* and switch it off. To start a paused sequence, it needs at least one email step; then use *Resume*.
- **Operations that act on live sending or use credits:**
  - *Inbox → Reply* sends a real email to the recipients.
  - *Sequence → Pause* and *Resume* change sending for every prospect in the sequence.
  - *Prospect → Unsubscribe* and *Change Status in Sequence* change who receives your live sequences.
  - *Email Account → Update Many* applies its settings to live sending from every chosen account.
  - *Sequence → Verify Prospect Emails* (and **Verify Emails** on imports) uses your Saleshandy email-verification credits.
  - *Analytic → Export Sent Emails* doesn't return the file: Saleshandy emails the CSV to the login address of the API key's owner.
- **Imports go out as one request.** *Import* and *Import to Sequence* turn each input item into one prospect and send them all in one import, in chunks of 10,000. Saleshandy allows up to 100,000 prospects or 90 MB per import. With **Wait Until Finished** on, the node waits for Saleshandy to finish and returns any report of failed rows.
- **Return All** follows each list's own paging. Saleshandy uses several layouts: pages of 10/20/50/100 for prospects, up to 1,000 for sequences, skip/take for notes, and page/limit for the inbox.
- **Searching prospects** matches a whole first or last name, or the full email address. Part of a word does not match.
- **Rate limits and busy jobs:** Saleshandy reports its rate limit as HTTP 400 "Rate Limit exceeded", and runs one bulk task action (*Skip Many*, *Snooze Many*) at a time. In both cases the node waits and retries up to three times, then stops with a clear message.
- **Email accounts:** *Update Many* asks for both the sender's first and last name, because Saleshandy clears the last name when it is left out. The names and every other value you set apply to all the accounts you choose. *Reconnect* works only for mailboxes connected by SMTP/IMAP; Saleshandy's API can't reconnect Google or Microsoft mailboxes, so reconnect those in Saleshandy → Email Accounts.
- **Step channels:** the node finds a step's channel itself when you add or edit a variant, and builds the content Saleshandy expects for that channel:
  - Email: subject and body
  - LinkedIn: connection note or message
  - WhatsApp message, voice message and voice call: message
  - Custom task: title
  - Calls and LinkedIn view/post: a task note only
- **What Saleshandy's API cannot do (yet):** delete sequences, steps, prospects, fields, notes, webhooks or email accounts; remove a prospect from a sequence (set its status to Finished or Paused instead); create do-not-contact lists or remove items from them; manage email templates.
- **Completing tasks:** *Task → Complete* asks for the **Task Type**. Choose *Call* for call tasks: Saleshandy needs the call outcome for them, so the node then asks for it.
- **Behaviour we saw on 5 Dec 2026:**
  - A snoozed task can't be completed until it is due again.
  - *Get Team Stats* and *Client → Assign* need a plan or role that includes them.
  - A bulk task action can stay "in progress" for a long time on Saleshandy's side.
  - Updating a task's note fails on Saleshandy's side, so that operation is left out for now.
- **Left out on purpose:** buying domains and mailboxes (an automation should never spend money by accident). Lead finder and enrichment (they spend credits) and AI columns come in a later version.

## Compatibility

Built with n8n's node CLI 1.4 and tested against n8n 2.x and Saleshandy's public API v1 (December 2026). The node has no runtime dependencies.

## Resources

- [Saleshandy API reference](https://developer.saleshandy.com/api-reference/introduction)
- [Saleshandy webhooks](https://docs.saleshandy.com/en/articles/9202403-webhook)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)

## Development

```bash
npm install
npm run build   # compile
npm run lint    # n8n's linter
npm test        # offline unit tests
npm run dev     # n8n with this node, at http://localhost:5678 (needs Docker)
```

## Version history

See [CHANGELOG.md](CHANGELOG.md).

## About

Built and maintained by **Neureth Consultancy Services**, part of Neureth Technologies Private Limited. We build automations end to end inside the tools a business already runs, starting with a free automation audit: [book one here](https://portal.neureth.com/book/free-audit?from=npm).

Saleshandy and the Saleshandy logo are trademarks of their owner, used here only to show which service this node connects to. This is an independent community node; Saleshandy did not make or endorse it.

## License

[MIT](LICENSE) © 2026 Neureth Technologies Private Limited
