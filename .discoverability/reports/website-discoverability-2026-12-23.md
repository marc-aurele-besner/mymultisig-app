# Website discoverability: mymultisig.app

**Stack:** Next.js Pages Router (static)  **Mode:** run

## Where the site stood
- Technical: sound. Static HTML, canonicals and noindex on private routes were already right.
- Content: 18 indexable URLs. Nothing on security, contract errors, session keys, the SDK, use cases or alternatives.
- Accuracy: several pages, structured data and llms.txt said the wallet was live on every listed network. Only Sepolia has a factory.

## What changed
- 25 new pages (18 to 43 indexable URLs), each with one intent in `intents.json`.
- Network claims corrected and derived from the contract package.
- Contract errors and the API reference are generated from the ABI and the OpenAPI file.
- Sitemap and `llms-full.txt` are generated; a CI check protects titles, canonicals, indexability and structured data.

## Checked
Every sitemap URL on a production build: status 200, own canonical, one H1, unique title and description, valid JSON-LD, no broken internal link or anchor. Desktop and mobile screenshots of eight pages.

## Not checked
Rankings, impressions and AI citations: no measurement data was available. Google's Rich Results Test was not run.

## How we will know it worked
- Weeks: indexed count against 43 submitted URLs in Search Console.
- Months: impressions per `pageType`, and visits referred by AI assistants.
