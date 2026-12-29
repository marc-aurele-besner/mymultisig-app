# Monetization plan: free and paid features

What MyMultiSig should give away, what it should charge for, at what price, and what has to be true before the first invoice.

Status: proposal, December 2026. Prices are launch hypotheses to test, not commitments. Nothing here changes the app, which charges no fees today (Terms, section 6: `src/components/views/Terms.tsx`).

## 1. Recommendation

1. **Keep the wallet free, sell the team layer around it.** Creating, signing, executing and recovering a multisig stays free forever. Teams pay for the work around a signature: knowing what they are signing, being told when something is wrong, closing the books, and controlling who (or which agent) may do what.
2. **Four plans, priced per workspace, not per signer:** Community $0, Team $39/month, Business $149/month, Enterprise from $6,000/year. Per-signer pricing would push users towards fewer owners, which makes their wallet less safe.
3. **Charge once mainnet is live, at a steep discount until the audit is done.** Today there is no official mainnet factory: `mymultisig-contract@0.5.2` lists only Sepolia and the dead Goerli chain, and nobody pays to manage test coins. After mainnet launch, paid plans can open before the external audit at about 70% off, with the unaudited status stated at checkout. Full price starts after the audit.
4. **Lead with three paid features:** transaction preview, monitoring with signer reminders, and accounting export. Agent controls are the differentiator and come next.
5. **Never take a cut of transfers, and never put a fee in the contracts.**

## 2. Starting point

| Fact                                                                                                                                            | Consequence                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| No official mainnet factory and no external audit ([deployment plan](contract-deployment-plan.md))                                              | Payment waits for mainnet, not for the audit. Until the audit is done, prices are discounted and the status is disclosed. |
| MIT-licensed app, API, SDK, MCP server and CLI                                                                                                  | Anyone can self-host. Sell the hosted service (indexing, delivery, history, support), not access to code.                 |
| Users sign in with a wallet; there are no accounts, teams or billing records                                                                    | A workspace has to exist before anything can be sold to a team.                                                           |
| Slack, Discord, Telegram and email notifications, scoped agent keys, MCP server, session keys, timelocks and daily allowances already ship free | They stay free. Paid plans contain new work only.                                                                         |
| No usage baseline is documented                                                                                                                 | Every conversion figure below is an assumption until section 9 is measured.                                               |

## 3. Who pays, and for what

| Segment                                                           | Pain worth paying for                                         | Plan                |
| ----------------------------------------------------------------- | ------------------------------------------------------------- | ------------------- |
| Individual or friends sharing a wallet                            | Little. They bring word of mouth and testing.                 | Community           |
| Startup, small DAO or agency (2-10 people)                        | Chasing signers, unreadable calldata, month-end spreadsheets  | Team                |
| Funded protocol, DAO or finance team (several wallets and chains) | Approval rules, payroll, audit trail, being alerted at 3 a.m. | Business            |
| Teams running AI agents or bots with a wallet                     | Proving what the agent did, and limiting it                   | Team, then Business |
| Fund, foundation or regulated company                             | Procurement, SLA, onboarding, security review                 | Enterprise          |

The buyer is usually the operations or finance lead, not the person who deployed the wallet. The upgrade prompt should therefore appear in reporting, monitoring and team screens, never on the signing screen.

## 4. The free line

A feature is free if losing it could cost a user money or access. It is paid if it saves a team time or costs us money for each use.

**Free forever, on every wallet:**

- create, import, sign, approve, execute, cancel and reset, with no cap on wallets, owners or requests;
- every contract capability: modules, session keys, timelock, allowances, ERC-4337 with your own bundler or paymaster;
- decoded calldata and warnings about dangerous calls, such as unknown modules and owner changes;
- existing notifications, address book, activity feed and custom RPC;
- SDK, CLI, local MCP server and scoped API keys, under a fair-use rate limit;
- export of your own raw data, and self-hosting without a licence key.

**If a paid plan ends,** wallets keep working and pending requests stay signable. Extra features become read-only, history stays exportable for 90 days, and nothing locks funds or hides a pending transaction.

## 5. Features worth paying for

Value and effort are judgements from reading the codebase, to be checked in interviews (section 9). "Today" is what exists in this repository.

| #   | Feature                                                                                                                                   | Why a team pays                                     | Today                                                | Value                    | Effort | Plan                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------- | ------------------------ | ------ | ---------------------------------------------------------------------------------------------------------- |
| 1   | **Transaction preview**: simulated balance changes, approvals granted and a plain-language summary for each request                       | Blind signing is the biggest fear in a multisig     | Decoding; simulation only at execution in the SDK    | High                     | M      | 10/month free, then Team                                                                                   |
| 2   | **Monitoring and rules**: alerts on large outflows, new approvals, owner, module or threshold changes, low gas balance                    | Finds a problem in minutes, not at month-end        | Notifications for requests only                      | High                     | M      | Critical owner/module/threshold alerts by email free; rules and chat channels in Team                      |
| 3   | **Signer reminders and escalation**: nudge whoever has not signed, escalate after N hours                                                 | Removes the daily "please sign" message             | One-off notifications                                | High                     | S      | Team                                                                                                       |
| 4   | **Accounting export**: transfers with fiat value at the time, categories, notes and monthly statements (CSV first, Xero/QuickBooks later) | Saves hours each month and has a clear budget owner | Activity feed and incoming transfers, no export      | High                     | M      | CSV in Team; accounting sync in Business                                                                   |
| 5   | **Team workspace**: several multisigs in one view, shared address book, viewer and proposer roles, comments                               | Finance staff need access without being an owner    | Per-wallet data, no teams                            | High                     | L      | Team                                                                                                       |
| 6   | **Payouts**: CSV import, saved payees, recurring payment drafts                                                                           | Payroll and grants are repeated by hand             | Batch template, entered by hand                      | High                     | M      | CSV import: 10 rows free, 50 in Team; 500 rows and recurring in Business. Hand-built batches stay uncapped |
| 7   | **Agent control centre**: per-agent activity log, limits, approval rules, kill switch, signed webhooks                                    | Few products govern AI agents that co-own a wallet  | Scoped keys, session keys, MCP human-signature guard | High for a small segment | M      | Log and 2 webhooks in Team; rules in Business                                                              |
| 8   | **Approval policies**: payee allowlists, amount tiers, required reviewer                                                                  | Internal controls that auditors ask for             | Timelock and allowances on-chain                     | High                     | L      | Business                                                                                                   |
| 9   | **Audit pack**: tamper-evident export of who proposed, signed and executed, and when                                                      | Year-end audits and grant reporting                 | `request_signatures` links signers to users          | Medium                   | S      | Business                                                                                                   |
| 10  | **Sponsored gas**: signers never need the native coin                                                                                     | Removes a real onboarding blocker                   | Bring-your-own paymaster on Extended wallets         | Medium                   | M      | Prepaid add-on, Business                                                                                   |
| 11  | **Hosted MCP endpoint and higher API quota**                                                                                              | No local setup for agents                           | Local stdio server only                              | Medium                   | M      | Business                                                                                                   |

Two limits must be stated wherever these are sold:

- **Off-chain policies are advisory.** Owners can always meet the threshold and execute outside the app. Only an on-chain guard, module or timelock enforces a rule, so do not market #8 as enforcement until a reviewed guard contract backs it.
- **A clean preview is not a safety guarantee.** State can change between simulation and execution.

## 6. Plans and prices

|                                           | **Community**                       | **Team**                                             | **Business**                             | **Enterprise**            |
| ----------------------------------------- | ----------------------------------- | ---------------------------------------------------- | ---------------------------------------- | ------------------------- |
| Monthly                                   | **$0**                              | **$39**                                              | **$149**                                 | Custom                    |
| Annual (2 months free)                    | $0                                  | $390                                                 | $1,490                                   | From $6,000               |
| For                                       | Individuals, trying it out          | Small teams with a shared treasury                   | Finance and protocol operations          | Funds and regulated firms |
| Multisigs, owners, requests (core wallet) | Unlimited                           | Unlimited                                            | Unlimited                                | Unlimited                 |
| Multisigs with paid features              | None                                | 5                                                    | 25                                       | Custom                    |
| Workspace members                         | None                                | Unlimited                                            | Unlimited                                | Unlimited                 |
| Transaction previews                      | 10/month per wallet                 | 500/month                                            | 5,000/month                              | Custom                    |
| Alerts                                    | Requests; critical changes by email | + custom rules, chat channels, reminders, escalation | Same as Team                             | + custom routing          |
| Accounting                                | Raw data export                     | CSV with fiat values                                 | + accounting sync, statements            | + custom formats          |
| Payouts by CSV import                     | 10 rows                             | 50 rows                                              | 500 rows (split into batches), recurring | Custom                    |
| Agents                                    | Keys, SDK, CLI, local MCP           | + activity log, 2 webhooks                           | + rules, hosted MCP, 10 webhooks         | Custom quota              |
| Policies and audit pack                   | None                                | None                                                 | Included                                 | Included                  |
| Support                                   | Docs, GitHub                        | Email, 2 business days                               | Priority, 1 business day                 | Named contact, SLA        |

**Add-ons (Team and Business):** extra multisig with paid features, $8/month. Sponsored gas (Business) is prepaid at network cost plus 15%, with a cap per transaction and per month.

**Trial and discounts:** 14-day Business trial, no card. Open-source projects and registered non-profits get Team free on request.

**Early price, from mainnet launch until the audit report is published:**

|            | Full price       | Early price (about 70% off) |
| ---------- | ---------------- | --------------------------- |
| Team       | $39/month        | **$12/month**               |
| Business   | $149/month       | **$45/month**               |
| Enterprise | From $6,000/year | Not sold before the audit   |

- Early plans are monthly only, so nobody prepays a year for an unaudited product.
- Customers who join early keep the early price for 6 months after the audit report, then move to full price with 30 days' notice. The pricing page always shows the full price beside it.
- Checkout says plainly that the contracts have not been audited, and asks the buyer to acknowledge it. The discount reflects an early product; it does not compensate for losses.
- The early price replaces any other launch offer.

**At a limit:** warn at 80%, then pause only the metered extra. Never block a signature or an execution, and never bill an overage the customer did not turn on.

### Why these numbers

Published competitor prices, checked 28 December 2026:

| Product                  | Price                             | Source                                                        |
| ------------------------ | --------------------------------- | ------------------------------------------------------------- |
| Safe Pro Starter         | EUR 189/month, 2 accounts         | [safe.global/pricing](https://safe.global/pricing)            |
| Safe Pro Business        | From EUR 669/month, 5-20 accounts | [safe.global/pricing](https://safe.global/pricing)            |
| Squads Business (Solana) | $49/month                         | [squads.xyz](https://squads.xyz/blog/new-pricing-plan)        |
| Fireblocks Essentials    | $999/month for up to 6 months     | [fireblocks.com/pricing](https://www.fireblocks.com/pricing/) |
| Safe API Growth          | EUR 199/month, 1M calls           | [safe.global/api](https://safe.global/api)                    |

- **Team at $39** sits just under Squads and far under Safe Pro Starter. A newer product with less of a track record cannot charge Safe's price, but the gap is wide enough to attract teams Safe Pro has priced out.
- **Business at $149** is still below Safe's _Starter_ price while covering 25 wallets. If interviews show little price resistance, raise this tier first.
- **Enterprise from $6,000** has to cover contract, security review and support time. Below that, sell Business.
- Safe counts accounts too, so buyers will recognise the pricing unit.

## 7. Other revenue, ranked

| Option                                                                                              | Verdict                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grants for audit, open-source tooling and agent safety                                              | **Pursue now.** The only income that suits the pre-mainnet stage.                                                                                                                                                            |
| Paid setup or treasury migration ($500-$2,000 fixed)                                                | **Pilot after mainnet.** Funds learning, but does not scale.                                                                                                                                                                 |
| Paid alerts and reporting on wallets that already hold real funds, such as Safe accounts, read-only | **Investigate now (approved).** It could earn before our own mainnet launch. It needs new import support and its own demand test.                                                                                            |
| Swap widget fee                                                                                     | **Later, optional.** Safe charges [0.05%-0.70% by size and pair](https://help.safe.global/en/articles/178530-how-does-the-widget-fee-work-for-native-swaps). It needs volume, legal review and the fee shown before signing. |
| Fee on transfers, execution or deployment                                                           | **No.** It breaks the promise in the Terms, taxes security, and is easy to avoid in MIT code.                                                                                                                                |
| Selling or sharing user data, ads, a token                                                          | **No.** Each costs more trust than it earns.                                                                                                                                                                                 |

## 8. What it could earn

Assumes 80% Team and 20% Business, all paying monthly: 0.8 x $39 + 0.2 x $149 = **$61 per workspace**. On annual billing the average is about $51.

| Monthly recurring revenue | Paying workspaces | Active mainnet workspaces needed at 3% conversion |
| ------------------------- | ----------------- | ------------------------------------------------- |
| $1,000                    | 17                | about 570                                         |
| $5,000                    | 82                | about 2,730                                       |
| $10,000                   | 164               | about 5,470                                       |

At the early price the same mix averages $18.60, so $1,000 a month takes 54 workspaces instead of 17. Treat early revenue as proof of demand, not as income.

The 3% is an assumption. These figures exclude taxes, payment fees and add-ons.

**What this says:** self-serve plans alone will not pay for an audit early on. One Enterprise contract at $6,000/year equals about eight average workspaces, so founder-led sales to 10-20 teams matters more than a pricing page in the first year.

**Costs to hold down:** indexer and RPC calls, simulations, message delivery, sponsored gas and support. Target a variable cost under 20% of revenue: at most $8/month for a Team workspace and $30 for Business. Those caps are set against full price, and use most of the early price ($12 and $45), so early plans have little margin. Measure real costs in the pilot before fixing the quotas above. For sponsored gas, Pimlico bills [cost plus 10%, and about $0.0105 per sponsored operation](https://www.pimlico.io/pricing.md), so our 15% leaves roughly 5% before payment fees. It is a convenience feature, not a profit centre.

## 9. Rollout, by gate

Each phase starts when the previous gate is met, not on a date.

**Phase 0: validate and prepare (now, everything free)**

- Record a baseline: weekly active wallets, multisigs with 2+ active owners, requests executed, agent keys in use.
- Interview 15 people who run a shared treasury, at least 5 of them on Safe or Squads. Ask what they pay for today and what they did last month by hand.
- Add a "Plans" page that says what stays free, with a waitlist for each paid feature. Do not take payment.
- Apply for audit funding.
- Investigate read-only alerts and reports for existing Safe wallets (section 7): ask the interviewees who use Safe whether they would pay, check what Safe's API and terms allow, and estimate the import work. Build it only if at least 3 of them would pay.
- _Gate:_ 5 teams agree in writing to a paid pilot, at least 3 of the 15 name the same top feature, and the official factory is live on at least one mainnet after a clean canary. The audit is not part of this gate.

**Phase 1: Team pilot (early price until the audit)**

- Build workspaces, billing, reminders, monitoring, preview and CSV export, in that order. The agent activity log, webhooks and 50-row payout import join the Team plan in Phase 2; do not advertise them before they ship.
- Invoice the 5 pilot teams by hand first; automate checkout once they renew.
- _Gate:_ 10 paying workspaces, 70% using a paid feature weekly, and variable cost under 20% of what those workspaces would pay at full price. Full price also needs the audit report published with its serious findings fixed.

**Phase 2: Business**

- Payouts, accounting sync, audit pack, agent control centre and policies, then hosted MCP and sponsored gas.
- _Gate:_ 3 Business customers renew, and 2 inbound Enterprise requests.

**Phase 3: Enterprise**

- SLA, security questionnaire and custom terms. Build SSO only against a signed contract.

**Stop or change course** if fewer than 3 of 15 interviewees would pay, or if the pilot has under 5 paying teams after 90 days. In either case, keep the product free and grant-funded, or test the read-only option in section 7.

### Metrics

| Question                    | Metric                                                              | Target to test |
| --------------------------- | ------------------------------------------------------------------- | -------------- |
| Is the free product useful? | New multisigs that execute a request with 2+ signers within 14 days | 40%            |
| Do teams upgrade?           | Active mainnet workspaces that pay                                  | 3%             |
| Does it stick?              | Workspaces cancelling each month                                    | Under 3%       |
| Do paid features matter?    | Paying workspaces using one weekly                                  | 70%            |
| Does it harm trust?         | Free users' request completion rate after launch                    | No drop        |

## 10. What has to be built first

1. **Verify wallet ownership on the server.** `POST` and `PATCH /api/multisig-wallets` need a session but do not check that the caller owns the wallet (a [known gap](ai-agents.md#known-gaps-and-follow-ups)). Paid access cannot depend on that owner list: check ownership on-chain before attaching a wallet to a workspace.
2. **Workspaces:** `workspaces`, `workspace_members` and `workspace_wallets` tables. A wallet belongs to at most one paid workspace, an on-chain owner must approve attaching it, and any owner can detach it. Membership never grants signing rights.
3. **Entitlements in one place:** a `withEntitlement` wrapper beside those in `src/lib/api/middleware.ts`, enforced on the server. The UI only explains the limit. Self-hosted deployments switch every feature on with an environment variable.
4. **Metering and rate limits** for previews, API calls, webhooks and gas. `/api/get-assets` and `/api/incoming-transfers` are public and call a paid indexer, so limit them even before launch.
5. **Billing:** card and stablecoin payment through a hosted provider, so no card data touches the app. Compare a merchant of record, which handles sales tax and VAT, with direct processing. If the billing provider is down, paid features stay on for a grace period.
6. **Legal and copy:** before the first charge, add the unaudited-contracts acknowledgement to checkout, and update Terms section 6, the refund policy and the privacy policy (billing contact, workspace data, new processors), and review "free" claims across the app. Get advice on tax, consumer rights and prepaid gas balances in the countries served.

## 11. Risks

| Risk                                                          | Response                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An incident in unaudited contracts while customers are paying | Disclose the status at checkout, sell monthly only, hold back Enterprise, and suggest small balances until the audit. Follow the deployment plan's incident response. Never sell a plan as insurance or as a guarantee. |
| Safe or Squads cut prices or copy features                    | Compete on small-team price, open source and agent governance, not on feature count.                                                                                                                                    |
| Free users feel cheated                                       | Publish the free list (section 4) before any price, and never move an existing feature behind a plan.                                                                                                                   |
| A fork offers the paid features free                          | Accept it. Customers pay for operation, delivery and support.                                                                                                                                                           |
| Too many features for a small team to maintain                | Ship the first three, and add others only when a paying customer asks.                                                                                                                                                  |
| Billing links a person to a wallet address                    | Store the least possible, keep billing data apart from wallet data, and offer stablecoin payment.                                                                                                                       |

## 12. Decisions

Made by the owner on 28 December 2026:

1. The free-forever list in section 4 is approved.
2. Payment may start before the audit, but only after mainnet launch.
3. $39 and $149 are the full prices, with a large discount before the audit.
4. The read-only option for Safe wallets will be investigated.

Still open:

1. **Mainnet before the audit?** The [deployment plan](contract-deployment-plan.md) currently says "No mainnet before an external audit". While that rule stands, mainnet cannot come first and the early price never applies. Either relax it there, for example to a paid competitive review plus a capped canary, or keep it and launch at full price.
2. **Size of the discount.** The 70%, and the 6 months at the early price after the audit, are proposals.
3. **Who runs the 15 interviews.**
