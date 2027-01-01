# AGENTS.md

Shared guidance for every coding agent working in this repository (Codex, Cursor, Copilot, Jules, Claude Code and others). Claude-specific notes live in `CLAUDE.md`.

## Project overview

MyMultiSig (`mymultisig-app`) is the web app for creating and operating on-chain multisig wallets (mymultisig.app). Owners queue transaction requests, collect EIP-712 signatures off-chain, and execute on-chain once the threshold is met. The same protocol is exposed to agents through an SDK, an MCP server, a CLI and a Claude Code plugin.

## Tech stack

- Next.js (Pages Router) with React 19, TypeScript in strict mode, deployed on Netlify.
- UI: shadcn/ui + Tailwind CSS v4 (theme tokens in `src/styles/globals.css`), `next-themes`, lucide-react icons.
- Web3: wagmi v3 + viem v2; ABIs and factory addresses come from the `mymultisig-contract` npm package.
- State: Zustand v5 with `persist` (localStorage).
- Backend: Next.js API routes with Neon PostgreSQL (`@neondatabase/serverless`) and SIWE session cookies.
- Package manager: **Yarn 1** (`yarn.lock`). Node 20 or newer (CI uses Node 26).

## Layout

- `src/pages/` — pages and `src/pages/api/` routes (one endpoint per action).
- `src/components/` — UI. `ui/` holds shadcn primitives, `shell/` the app shell and navigation, `common/` shared wallet blocks, `forms/`, `modals/`, `views/`.
- `src/hooks/`, `src/states/` (Zustand stores), `src/utils/`, `src/constants/` (networks, ABIs), `src/lib/` (db, auth, api middleware, email, slack).
- `src/lib/db/schema.sql` — database schema.
- `packages/sdk`, `packages/mcp`, `packages/cli` — agent packages (`mymultisig-sdk`, `mymultisig-mcp`, `mymultisig-cli`), yarn workspaces built with tsup and tested with vitest. They are excluded from the root tsconfig.
- `plugins/mymultisig` — Claude Code plugin (skills + `.mcp.json`); `plugins/mymultisig-skills` is a server-less copy of its skills. Edit `plugins/mymultisig/skills`, then copy to `plugins/mymultisig-skills/skills`; CI runs `diff -r` on the two.
- `docs/` — integration docs (`ai-agents.md`, `slack-integration.md`, `email-notifications.md`, …) and plans (`contract-deployment-plan.md`, `monetization-plan.md`).
- Protocol code (EIP-712 typed data, signature blobs, call builders) lives in `packages/sdk`. The app imports it via the `@mymultisig/protocol` tsconfig alias; the matching files in `src/utils/` are re-export shims, so change the package, not the shims.

## Setup and commands

```bash
yarn                  # install (runs husky via "prepare")
cp .env.sample .env.local   # then fill in values (see Environment)
yarn dev              # Next.js dev server (webpack)
yarn netlify dev      # dev server with Netlify Functions
yarn build            # production build (next build --webpack)
yarn storybook        # Storybook on port 6006
yarn packages:build   # build sdk -> mcp -> cli
yarn packages:test    # vitest in sdk, mcp, cli
yarn test:factory     # vitest for the in-app factory deployment
yarn test:vault       # vitest for the landing page: vault choreography, threshold demo
npx jest              # the other *.test.ts files under src/
bun test src/hooks/   # *.test.tsx run with Bun (also src/components/cards/, src/components/multiSigDetails/)
yarn artifacts:factory <tag|commit>  # rebuild the factory bytecode from mymultisig-contract (Node 22+)
```

Serve a finished build with `npx next start`, not `yarn start` (`yarn start` runs `start.sh`, which pulls, installs and builds).

## Verifying a change

Run what applies before opening a PR; CI (`.github/workflows/next-build.yml`) runs `yarn test:factory`, `yarn test:vault` and the first three steps below on every pull request.

1. `yarn packages:build` and `yarn packages:test` — required whenever `packages/` or protocol code changes.
2. `diff -r plugins/mymultisig/skills plugins/mymultisig-skills/skills` — must print nothing.
3. `yarn build` — the main gate; it type-checks the app.
4. `yarn test:factory` — required when the in-app factory deployment changes; `yarn test:vault` when `src/components/vault/` or `src/components/landing/` does.
5. `npx tsc --noEmit` — type check of the app alone.
6. `npx eslint <changed files>` — lint-staged runs `eslint --fix` on staged `src/**` files at commit time.
7. `yarn workspace mymultisig-sdk typecheck` (or `mymultisig-mcp`, `mymultisig-cli`) — type check of one package.

Known gaps: `yarn prettier` already reports unformatted files on `main`, and neither `npx jest` nor the `bun test` files are wired into CI. Run `bun test` one directory at a time: its files share mocks. Do not reformat untouched files. Compare against `origin/main` before blaming your change for a failure there.

## Conventions

- Functional components with typed props interfaces; style with Tailwind classes and `cn()` from `src/lib/utils.ts`.
- Every component has a `.stories.tsx` file.
- Match the surrounding code for naming and imports; keep changes scoped to the task.
- Navigation destinations are defined once in `src/components/shell/navigation.ts`; add new ones there.
- Show addresses with `AddressRow`, not raw hex.
- Contract writes go through a domain hook that delegates to `useFinalizeTransaction`; after on-chain success, update Neon through a typed helper in `src/utils/api.ts`, then Zustand.
- API routes wrap auth with `withSession` / `withVerifiedAs` / `withVerifiedAsOwner` from `src/lib/api/middleware.ts`. Agent API keys (`Authorization: Bearer mms_…`) work only on routes that opt in with `apiKeyScope`.
- Use `useChainId()` + `useChains()` for network context and `useReadContracts` for batched reads.

## Git workflow

- Fetch, then branch from `origin/main`: `git checkout -b <type>/<short-description> origin/main` with prefixes `feat/`, `fix/`, `refactor/`, `docs/`.
- Commit messages follow **Conventional Commits** (commitlint config in `commitlint.config.js`). Make small, logical commits that explain why.
- Open a pull request against `main` and fill in `.github/pull_request_template.md`. Never push directly to `main`. Code owners are in `.github/CODEOWNERS`.
- Dependency bumps come from Renovate (`.github/renovate.json`).

## Architecture

**Next.js Pages Router** with React 19, TypeScript (strict mode), deployed on Netlify.

### UI Layer
- **shadcn/ui** with **Tailwind CSS v4**; theme via CSS variables in `src/styles/globals.css`; `next-themes` for dark mode.
- UI primitives in `src/components/ui/` (button, input, label, card, dialog, dropdown-menu, select, switch, textarea, sheet); `src/lib/utils.ts` provides `cn()` for class merging.
- **Icons**: `src/components/icons/ChakraIcons.tsx` re-exports lucide-react with a small wrapper (same API: `boxSize`, `className`).

### App shell (`src/components/shell/`)
- `src/components/dom/Layout.tsx` is a sidebar app shell: `SidebarNav` (wallet switcher + navigation) beside a column with `TopBar`, the page and the footer. Below `lg` the sidebar moves into a sheet and `MobileTabBar` takes over; `CommandPalette` opens with Cmd/Ctrl+K.
- Navigation is defined once in `shell/navigation.ts` (`WALLET_SECTIONS`, `WORKSPACE_NAV`, `EXPLORE_NAV`) and reused by the sidebar, the wallet tab strip (`MultiSigNav`, small screens only) and the palette. Add a destination there, not in the components.
- `useActiveWallet` picks the wallet the navigation points at (URL, then last opened, then first on the current chain). Wallet and request pages read the chain the app is on, so links to a wallet on another network go through `useNavigateOnChain`, which switches chain first.
- `InboxProvider` / `useInbox` (`src/hooks/useInbox.tsx`) loads the request queue of every saved multisig once and feeds the sidebar badges, the tab bar, the palette and the connected home (`views/Inbox.tsx`). It classifies from stored wallet data and off-chain signatures only; on-chain approvals are resolved on the request page.
- `/` renders `Welcome` in the static HTML and swaps to `Inbox` once a wallet is connected. Wallet and request pages render `ConnectPrompt` instead of nothing when disconnected.
- The landing page's 3D vault (`src/components/vault/`) is one three.js scene on a fixed canvas behind the page. `VaultStage` marks the places it can sit; `scene.ts` moves it between them with the scroll. What it shows at each moment comes from `script.ts` (pure, tested), which the text beside it reads too, so change the choreography there. The rings' carving is real geometry built in `rings.ts` (a different design per ring); `wear.ts` paints the fine wear on the light theme's steel. `VaultCanvas` loads the scene as its own chunk; under reduced motion, data saving or without WebGL the SVG `VaultFigure` stays, so every action must also exist as a real control. Sections may only hold the screen through the `pin:` variant (`globals.css`).
- The landing page's other sections are in `src/components/landing/`. Motion tied to the scroll uses framer's `useScroll`; `MotionConfig` does not cover those values, so each one sets its resting value itself under reduced motion (`REDUCED_MOTION_QUERY`). `NetworkDrift` reads live and planned networks from `networkStatus.ts`; do not hard-code them in copy.
- `useOnboarding` derives the getting-started checklist (`/get-started`, sidebar chip, inbox card) from real state; `src/states/onboarding.ts` only stores "hidden" and "visited notifications".
- Connecting goes through one dialog, `modals/ConnectModal.tsx`, opened via the `states/connectModal.ts` store. The risk disclaimer is asked for inside `views/ConnectWallet.tsx` the first time a wallet is picked, not on page load.
- Top-level pages open with `components/layout/PageHero.tsx` (typed eyebrow, word-reveal title, optional animated visual). Third-party marks (Slack, Discord, Telegram, email) come from `icons/BrandIcon.tsx`.
- Wallet pages are built from `components/common/` (`SectionCard`, `AddressRow`, `Identicon`). Show addresses with `AddressRow`, not raw hex.
- The request builder (`forms/CreateMultiSigRequestForm.tsx`) has templates (send funds, send a token, call, batch, raw) over one generic step model, plus a live preview that holds the sign button. A template only presets and hides fields; "Send a token" is a `transfer(to, amount)` step with `contractKey: 'erc20'`.
- Wallet settings (`views/MultiSigSettings.tsx`) are split into sections by `?section=`; the legacy `#rpc` anchor maps to the Connection section. Panels a wallet cannot use render a `Locked` explainer instead of disappearing.
- Session keys (`?section=sessions`, `multiSigDetails/SessionKeysPanel.tsx`) use the shared `SessionKeyModule`, vendored in `src/constants/abi/sessionKeyModule.ts`: one CREATE2 address on every chain, deployable from the panel when a chain lacks it. Grants are threshold-signed requests to the module; any single owner revokes directly. Grant rules (forbidden targets: the wallet, the module, any enabled module; `ethBudget` caps native value only, so token targets need selector limits) live in `src/utils/sessionKeys.ts`. Request details show a grant decoded (`multiSigDetails/SessionKeyGrantDetails.tsx`) only when the target is that module, the operation is CALL and the calldata re-encodes to the same bytes (for a UserOp, the stored `callData` must match too); anything else stays raw. Steps of a `multiRequest` / `multiRequestStrict` self-call are decoded from the signed calldata (`src/utils/batchSessionKeyGrant.ts`), and shown under a stored `batchSteps` entry only when it matches.
- A UserOp request page approves the operation it shows (`multiSigDetails/UserOpRequestCard.tsx`): approval, counting, sending and a decoded grant need a stored `userOpJson` from this wallet whose `callData` is the `to` / `value` / `data` on the page (`src/utils/storedUserOp.ts`) and hashes read on chain from that op (`useUserOpDigest`), equal to any stored `userOpHash` / `userOpSigningHash`. `useSendUserOp` looks up and records a receipt only under the hash of the stored op. A stored hash is otherwise only offered for withdrawal.
- Enabling a module outside `src/constants/knownModules.ts` (per chain) needs an explicit acknowledgement. The rule is in `src/utils/moduleSafety.ts`; both the admin form and the request builder (which decodes self-calls) apply it.
- Code snippets use `components/ui/code-block.tsx` (JSON and shell colouring). Its colours are the `--code-*` tokens in `globals.css`, defined for both themes.
- Account settings pages share `components/settings/SettingsLayout.tsx`. Notifications live on `/integration`; agent and developer tooling on `/agents`.

### Web3
- **wagmi v3 + viem v2** for all on-chain reads/writes
- Wallet connectors configured in `src/components/web3/Web3Provider.tsx` (MetaMask, Coinbase, WalletConnect v2, Injected)
- Supported chains defined in `src/constants/networks.ts` (15 chains from `viem/chains`)
- Factory addresses and ABIs from the `mymultisig-contract` npm package
- The Create and Import pages get their factory from `useFactory`: the bundled one, else one the connected account deployed through the app. A saved record is only offered after `src/utils/factoryLookup.ts` checks it on chain; never read a factory from the store to write to it.
- `@ethersproject/abi` provides the `JsonFragment` ABI types (no ethers runtime dependency)

### Agent integrations (`packages/`, `plugins/`)
- `packages/sdk` (`mymultisig-sdk`): shared protocol core + `MyMultiSigClient`. The app imports the protocol helpers (EIP-712 typed data, signature blobs, `execTransaction`/create call builders, legacy ABI fragments) via the `@mymultisig/protocol` tsconfig alias; `src/utils/{contractVersions,transactionTypedData,signatureBlob}.ts` and `src/constants/abi/legacy.ts` are re-export shims. Change protocol code in the package, not the shims.
- `packages/mcp` (`mymultisig-mcp`, stdio MCP server) and `packages/cli` (`mymultisig-cli`) wrap the SDK; `plugins/mymultisig` is the Claude Code plugin (skills + `.mcp.json`), listed by `.claude-plugin/marketplace.json`. `plugins/mymultisig-skills` is a server-less copy for the Claude plugin directory; edit skills in `plugins/mymultisig/skills` and copy them over (CI diffs the two).
- Packages are excluded from the root tsconfig and use vitest (not jest). See `docs/ai-agents.md`.

### State Management
- **Zustand v5** with `persist` middleware (localStorage)
- `src/states/contracts.ts` — user-added contracts store
- `src/states/multiSigs.ts` — multisig factories, deployed multisigs, selected address, transaction requests

### Backend / Data Persistence
- **Neon PostgreSQL** via `@neondatabase/serverless` for storing multisig wallets and transaction requests
- Schema in `src/lib/db/schema.sql`; client in `src/lib/db/neon.ts`
- `users` holds every wallet that signed in (one row per lowercased address, written by `POST /api/siwe/verify`). `multisig_wallets.created_by_user_id`, `multisig_requests.submitter_user_id` / `executed_by_user_id` and the `request_signatures` table link activity to it; write those links through the best-effort helpers in `src/lib/db/users.ts`. Admins list users at `/admin` (`GET /api/admin/users`).
- Auth via SIWE session cookies (`src/lib/auth/siwe.ts`): writes require a valid session, and identity-claiming actions must match the session wallet (`isVerifiedAs`)
- Scoped agent API keys (`Authorization: Bearer mms_…`, `src/lib/auth/apiKey.ts`, table `agent_api_keys`) are accepted only by routes that opt in with `{ apiKeyScope: 'read' | 'propose' | 'sign' | 'manage' }` on the middleware wrappers; everything else stays SIWE-only. Keys are managed at `/settings/api-keys` (client setup snippets live on `/settings/agents`) via `/api/agent-keys` (SIWE-only).
- API routes in `src/pages/api/` handle CRUD with one dedicated endpoint per action (e.g. `POST /api/multisig-requests`, `PATCH /api/multisig-requests/[id]`); per-endpoint auth is wrapped in `withSession` / `withVerifiedAs` from `src/lib/api/middleware.ts`. Public reads (`GET /api/multisig-requests`, `GET /api/multisig-requests/[id]`) skip the session guard so the detail view can render before sign-in, but serve raw signatures (`signatures` and `request.signatures`) only to the wallet's owners (SIWE session or a `read`-scope API key); everyone else gets `signatures: []` plus `signaturesRedacted: true` (`src/lib/api/signatureAccess.ts`). The answers to `PATCH`, cancel and reset follow the same rule (a key needs `read` besides the scope that lets it write), and redaction covers `request.userOpJson.signature` too. Ownership is read on chain (`src/lib/api/requestAccess.ts`, server-chosen RPC in `src/lib/chain/rpc.ts`; server chain reads use only the configured RPC, so every server-side viem client sets `ccipRead: false`), never from `multisig_wallets.owners` or `ownerSigners`, and every request write uses the same check: not an owner is 403, an unanswered RPC is 503 `retryable` (reads redact and set `signaturesUnverified`). New requests carry `request.chainId`, fixed at creation; requests without one take their chain from a stored ECDSA signature, else need ownership on every supported chain where the address has code. `multisig_wallets` rows are filled from the chain on every save and are for listings, labels and notifications only. A signed-in on-chain owner therefore needs no saved row to read signatures: the locked notice's sign-in saves nothing, and `src/utils/loadSignatures.ts` says why when they stay withheld. Count signatures with `signatureCount()` (`src/utils/requestSignatures.ts`), which falls back to `ownerSigners`. `PATCH` refuses (409) a `signatures` / `ownerSigners` array that does not keep the stored entries as a prefix, unless it is `[]` (a reset). Once a request holds a signature (the array or the combined blob), `PATCH` also refuses (409) any change to what it covers (`src/lib/api/signedFields.ts`: `to`, `value`, `data`, `txnGas`, `txnNonce`, `validUntil`, `operation`, `batchSteps`, `mode`, `userOpJson`, `userOpHash`, `userOpSigningHash`), compared by meaning, even in a patch that also clears or adds signatures: reset first, then edit.

### One chain per request

A request is signed and run on `request.chainId` only; the queue lists the requests of every chain for a wallet address. `src/utils/requestChain.ts` holds the rule. Every hook that signs, approves, executes, schedules, cancels a schedule or sends a UserOp for a stored request refuses another chain's before the wallet, paymaster or bundler is asked anything (`useFinalizeTransaction` takes `refused`), and a new one of these has to as well. The queue, overview card and Inbox name the other network, keep such a request out of the connected chain's queue and only offer to switch; its page shows the stored content only (`OtherChainRequest`). A request without a `chainId` stays usable and is labelled as not recorded. On `POST` and `PATCH`, an added ECDSA signature that does not recover to the signer named beside it for the request's chain is refused with 400 (`src/lib/api/signatureChain.ts`); contract signers, UserOps and requests without a chain are not judged, and an unreadable chain is 503 `retryable`.

## Key patterns

### Transaction Hook Pattern
All contract writes follow the same flow:
1. Domain hook (e.g., `useCreateMultiSig`, `useExecTransaction`) builds wagmi config
2. Delegates to `useFinalizeTransaction` which wraps `useWriteContract` and waits for the receipt with viem. `isFinal` / `dataFinal` mean the sent call succeeded (a speed-up included); `failure` means it reverted or was replaced by another call; `receiptUnread` means only that the receipt could not be read yet
3. `useFinalizeTransaction` manages toast notifications (info → success/error)
4. Domain hooks use `useWatchContractEvent` for on-chain events, then update Neon via API routes and Zustand state locally

### Data Flow for Mutations
1. User action triggers a wagmi write
2. On success event, hook calls a typed helper from `src/utils/api.ts` (`addMultiSigRequest`, `patchMultiSigRequest`, `createMultiSigWallet`, `upsertAddressBookEntry`, `removeAddressBookEntry`, …) which hits the matching dedicated endpoint (e.g. `PATCH /api/multisig-requests/[id]`)
3. API route checks the SIWE session cookie (via `withSession` / `withVerifiedAs` from `src/lib/api/middleware.ts`) before writing to Neon
4. Zustand store updated locally on API success

### Component Conventions
- Functional components with typed props interfaces
- Styling via Tailwind classes and shadcn variants (e.g. `className={cn(...)}`)
- Every component has a `.stories.tsx` file
- Use `useChainId()` + `useChains()` for chain/network context
- Use `useReadContracts` for batched multicall reads (see `useMultiSigDetails.ts`)

## Environment variables

**Client-side (NEXT_PUBLIC_):**
- `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID` — WalletConnect v2 (required)
- `NEXT_PUBLIC_ALCHEMY_API_KEY` / `NEXT_PUBLIC_INFURA_API_KEY` — optional RPC

**Server-side:**
- `DATABASE_URL` — Neon PostgreSQL connection string (required for API routes)
- `SESSION_SECRET` — HMAC secret for SIWE session cookies (falls back to legacy `PRIVATE_KEY` if set)
- `ETHERSCAN_API_KEY` — ABI fetching via `/api/getABI`
- `ALCHEMY_API_KEY` — token/NFT balances via `/api/get-assets`, and the on-chain wallet ownership checks (`src/lib/chain/rpc.ts`); falls back to `NEXT_PUBLIC_ALCHEMY_API_KEY`
- `RPC_URL_<chainId>` — optional RPC used for that chain's ownership checks, instead of Alchemy and the public RPC
- `ADMIN_ADDRESSES` — comma-separated wallets allowed to view publicly shared address book entries on `/admin`
- `RESEND_API_KEY` / `RESEND_CONTACT_TO` — contact form via `/api/contact` (`RESEND_FROM` optional, defaults to Resend's onboarding sender); also powers owner email notifications (`src/lib/email/`, see `docs/email-notifications.md`)
- `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` / `SLACK_SIGNING_SECRET` / `SLACK_TOKEN_ENCRYPTION_KEY` — Slack app (`src/lib/slack/`); manifest and setup in `docs/slack-integration.md`. `SLACK_REDIRECT_URI` optional
- `CHANNLIZE_SERVER_API_KEY` / `CHANNLIZE_PROJECT_ID` — Channlize events via `@channlize/core` `createNotifier()` (`src/lib/channlize/`); both optional, events are skipped when unset

## Request Lifecycle

The `multisig_requests` table is the source of truth for queued requests. Mutations are split across dedicated endpoints with strict auth:

- **POST** `/api/multisig-requests` — `withVerifiedAs` (SIWE wallet matches body `submitter`); also enforces `allow_only_owner_request` when the saved row of the request's chain has it on, or, when there is no such row or no chain is named, when any saved row of the address does (the ownership check is still the request's own). A new row is always open: execution and cancellation state sent in the body is ignored.
- **Stored call** (`src/lib/api/storedCall.ts`): `POST` refuses (400, naming the field) a `request` whose `to` is not an address, whose `value` / `txnGas` / `validUntil` / `userOpGas` are not decimal uint256 strings, whose `data` is not whole bytes of hex, whose `txnNonce` is past uint96, or whose `batchSteps` entries have a bad `to`, `value` or `data`. `PATCH` applies the same rules to the merged request, only when it changes one of those fields, so older rows can still be signed, recorded and cancelled. Readers must keep tolerating those rows. The request page shows an absent `to`, `value` or `data` (on the request or a batch step) as missing and offers no sign, approve, execute or schedule for it, though a call already scheduled can still be run (`src/utils/incompleteCall.ts`; a numeric `value` is not missing).
- **What `PATCH` writes** (`src/lib/api/requestWrite.ts`): only what the patch changes (a value that matches the stored one is not written, in `request` or beside it), so a write that landed since the read is kept. The combined blob is only written together with a `signatures` array. A patch that sends `signatures` / `ownerSigners`, or changes a signed field, is applied only if the signatures and signed fields are still those it was checked against, else 409. The `txn_nonce` column follows `request.txnNonce` (blank is unpinned, so NULL), on create and whenever a patch changes it.
- **PATCH / DELETE / POST .../reset / POST .../cancel** — `withVerifiedAsOwner` (the wallet contract must report the connected wallet as an owner on the request's chain, see `src/lib/api/requestAccess.ts`). A non-owner gets **403**; when the chain cannot be read the answer is **503** with `retryable: true`. One exception: `PATCH` lets the account that sent the transaction that ran a request record that execution after it removed itself (`src/lib/api/recordExecution.ts`): the transaction must be no older than the request and not recorded on another one (checked again in the write, which takes an advisory lock on the hash, as does the server's recording of a scheduled run). Whoever records their own execution, owner or not, `isSuccessful` and `batchResults` come from the wallet's logs in its receipt (`src/lib/api/executionResult.ts`), not from the patch.
- **POST .../cascade** — `withVerifiedAsOwner`; re-runs the cascade for a request that is already executed, cancelled or reset. The trigger is derived from the stored request (`triggerFromState`), never taken from the caller; a live request gets 409.

### Cascade invalidation

When a request is **reset**, **executed** (success or fail), or **manually cancelled**, other active requests in the same wallet on the same chain (rows without a chain only when the caller owns the wallet on every chain that has it, or records their own execution on the only chain that has it) have their signatures wiped (the `signatures` / `ownerSigners` columns and the combined `request.signatures` blob, as on a reset) and are marked `isActive=false, isCancelled=true, cancelledBy='cascade', dateCancelled=<ISO>`:

- **Executed / failed through the timelock**: nothing. `executeScheduled` moves no nonce. The server decides this itself (`src/lib/api/timelock.ts`, through the chain client in `src/lib/chain/`, on the request's chain): the receipt of `request.executionTxHash` must hold the wallet's `ScheduledTransactionExecuted` for the stored call's hash at a nonce the same receipt reports. If the chain cannot be read, nothing is cancelled either, and the response says so (`cascade.skipped: 'timelock' | 'unverified'`).
- Under every trigger, a request whose schedule is live on chain or has already run is not cancelled, nor is one whose schedule cannot be read. Each is read on its own chain; a row without one, on every chain that has the wallet.
- **Executed / failed** otherwise: every other request. Execution moves the wallet nonce past the source's effective nonce, and on Extended wallets the pinned-nonce `execTransaction` consumes every nonce below a pinned one (`NonceTooLow`), so lower-pinned and unpinned requests can never run; higher-pinned ones are reset so owners re-confirm.
- **Reset / cancelled**: requests with a strictly greater *effective nonce* (see below); nothing changed on-chain.
 The cascade is **server-side** (single `UPDATE…RETURNING` in `src/lib/api/cascade.ts`) so every client picks it up on their next refresh — the old Zustand-only scan in `useExecTransaction.ts` was incomplete.

**Effective nonce** = `request.txnNonce` (pinned, Extended wallets) OR the wallet's current `nonce()` (unpinned). For an unpinned reset/cancel, the cascade invalidates `(txn_nonce IS NULL) OR (txn_nonce > wallet_nonce)` so all other live requests in the queue are wiped (issue #39 "auto reset all requests signatures if one request is reset or fail in queue"). UserOp requests are excluded — they use the EntryPoint nonce, not the wallet's.

### Timelocked requests

`scheduleTransaction` consumes the nonce and keys the schedule by the transaction hash, so an unpinned request's current-nonce hash no longer leads to it. The app stores `request.scheduledNonce` before sending (no column; it lives in the request JSON) and `src/utils/scheduleLookup.ts` checks it against `scheduledReadyAt`, falling back to a walk over consumed nonces bound by the request's own signatures. `scheduleTransaction` also prunes the on-chain approvals it consumed, so a schedule nothing ties to the request is reported as `unconfirmed`, never as absent. An execution is recorded by the component that sent it: nothing read from the chain may unmount it before the receipt (the nonce moves first). Running an `unconfirmed` schedule marks no request: identical requests share a hash. `PATCH` merges `request` over the stored JSON, so send only the fields that change. A run that happened elsewhere is recorded by the server (`src/lib/api/recordScheduled.ts`) when an owner reads the queue or the request: `scheduledReadyAt` on the request's chain says it ran, and the logs of the transaction that ran it say the call succeeded (`executeScheduled` also marks a call that failed without revert data as run). It marks only the one row that was recorded as scheduled at that nonce, else the one an owner signed for it, and always with the real transaction hash and, for a batch, the outcome of each step (`batchResults`). A row without a chain, a failed call, or a transaction the RPC cannot serve is left as it is. `cancelScheduled` is `onlyThis`: cancelling a schedule is itself a queued request. The queue list, Inbox and the overview's Next up card show schedules through `useQueueSchedules`: one cached read per wallet (`src/utils/queueSchedules.ts`, the same lookup the server's cascade uses), walking back at most 100 nonces for a schedule nobody recorded.

The consumed nonce leaves other requests with signatures the wallet refuses (unpinned) or a nonce that can no longer run (pinned). For owners only, the request reads judge this on the request's chain (`src/lib/api/signatureCheck.ts`) and add `signatureCheck` (`stale` / `spent` / `unknown`; never stored). The queue, Inbox, overview and request page do not count such signatures or show the request as ready, and nothing is deleted automatically. One read bounds its signature recoveries and timelock lookups: rows it had no CPU left for are `unknown`, never `stale`, and what was recovered is kept so that a later read goes on. `unknown` changes nothing. A reset of `stale` / `spent` signatures (`POST .../reset` or a `PATCH` with `[]`) does not cascade, since they invalidate nothing else; one that cannot be checked answers 503.

### Manual cancel UX

`src/components/multiSigDetails/CancelRequestButton.tsx` renders a confirmation dialog gated on `(isOwner && !isExecuted && !isCancelled)`. The server enforces owner-only; non-owner wallets get 403 even if they bypass the UI.

### Queue ordering

`GET /api/multisig-requests?multiSigAddress=…` orders active rows by:

1. `request->>'mode' = 'userop'` ASC — UserOps to the end.
2. `is_cancelled` ASC — cancelled rows float to the bottom.
3. `txn_nonce` ASC NULLS LAST — pinned ascending; NULLS LAST keeps unpinned (effective nonce = wallet nonce) at the top. `txn_nonce` is TEXT, so ordering and the cascade compare it through `pinnedNonceNumeric()` (numeric cast); `POST` rejects a non-integer `txnNonce` with 400.
4. `date_submitted` ASC — submission-time tiebreaker.

The response envelope includes `walletNonce: number | null`, read from the saved `multisig_wallets` row in a separate lookup (`src/lib/db/walletRows.ts`), so the list view can draw a "Next" badge without a second round-trip. The optional `chainId` query parameter picks the row of that chain; without it the newest row for the address is used.

## Never commit

- `.env`, `.env.local` or any file holding real keys, tokens, `SESSION_SECRET`, `DATABASE_URL` values or private keys.
- Build output: `.next`, `out`, `storybook-static`, `packages/*/dist`, `.netlify`, `node_modules`.
- `slack-manifest.rendered.json` (generated).
- Absolute paths under a home folder in docs or code.

## Known issues

- PWA (`next-pwa`) disabled due to `lru-cache` incompatibility with Next.js 16
- Ledger and Safe wallet connectors commented out in `Web3Provider.tsx`
- `src/constants/providers.ts` is legacy (no-op); transports configured inline in `Web3Provider.tsx`
- `yarn lint` runs `next build lint`, which is not a standalone linter; use `yarn build` or `npx eslint`.

## Next.js notes

This is Next.js 16 with the Pages Router and `--webpack`. APIs and conventions differ from older releases and from the App Router: do not add an `app/` directory, and check nextjs.org for the installed `next` version before using an API from memory.
