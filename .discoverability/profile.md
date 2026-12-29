# Discoverability profile: mymultisig.app

Updated 2026-12-23.

- **Purpose:** open-source, non-custodial multisig wallet for EVM networks. Audience: small teams, families, DAOs, developers and people who run AI agents.
- **State:** factory live on Sepolia only; seven mainnets planned; contracts unaudited. Copy must not claim more. Derived in `src/constants/liveNetworks.ts`.
- **Stack:** Next.js Pages Router, static generation, Netlify. Titles, descriptions, canonicals and breadcrumbs come from `src/config.tsx` through `pageProps`.
- **Content sources:** articles in `src/content/`, contract ABIs (`mymultisig-contract`), `public/openapi.json`, glossary.
- **Private data:** requests, wallets and address books. Never publish any of it, including aggregates.

## Routes

| Pattern | Indexable | URLs | Source |
|---|---|---|---|
| `/`, app and company pages | yes | 12 | `src/pages` |
| `/docs`, `/docs/*` | yes | 20 | guides in `src/pages/docs`, articles in `src/content` |
| `/use-cases`, `/use-cases/*` | yes | 6 | `src/content` |
| `/compare`, `/compare/*` | yes | 4 | `src/content` |
| `/multisig-threshold-calculator` | yes | 1 | own page |
| `/multisig/*`, `/request/*`, `/settings/*`, `/admin` | no | private | noindex; robots.txt covers all but `/settings` |

## Discovery assets

`/sitemap.xml` and `/llms-full.txt` are generated from `src/content/siteRoutes.ts` and the articles. `/llms.txt`, `/robots.txt` and `/openapi.json` are static. No feed, no video, one language.

## Regression checks

`scripts/check_discoverability.py` compares the built site with `.discoverability/baseline.json` in CI (Next-Build-Check). After an intended change, rebuild and refresh it:

```bash
yarn build && npx next start -p 3000
python3 scripts/check_discoverability.py snapshot --server http://localhost:3000 --base-url https://mymultisig.app --out .discoverability/baseline.json
```

## Measurement

No Search Console, Bing or analytics export was available. All demand estimates are unmeasured.
