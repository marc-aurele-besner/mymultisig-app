# Discoverability roadmap: mymultisig.app

Updated 2026-12-23. Mode: run. Scores are 1 to 3; potential is reasoned, not measured.

## Done in the first round
| # | Skill | Why (evidence) | Pages or fixes | Potential | Confidence | Effort |
|---|---|---|---|---|---|---|
| 1 | trust-signals | Copy claimed every network was live; only Sepolia is | 8 places, 1 page | 3 | 3 | 1 |
| 2 | troubleshooting-pages | Contract errors had no page | 2 | 2 | 3 | 1 |
| 3 | how-to-pages | Extended features, signatures and SDK had no public docs | 8 | 3 | 2 | 2 |
| 4 | use-case-pages | No page per situation | 6 | 2 | 2 | 2 |
| 5 | comparison-pages | No answer to "vs Safe", MPC or hardware wallet | 5 | 3 | 2 | 2 |
| 6 | calculator-generation | Choosing a threshold is the first decision | 1 | 2 | 2 | 1 |
| 7 | sitemap-optimization, llms-txt | Both were edited by hand | 2 | 2 | 3 | 1 |
| 8 | internal-linking | Footer, home, docs hub, palette, older guides | 5 places | 2 | 3 | 1 |
| 9 | discoverability-regression | No guard in CI | 1 check | 2 | 3 | 1 |

## Next
See [backlog.md](backlog.md).

## On a cadence
- Quarterly: re-check the facts on `/compare/safe`, then update its date.
- After each contract release: re-read `/docs/security-model`, `/docs/spending-limits` and `/docs/simple-vs-extended`.

## Not applicable
| Skill | Why not |
|---|---|
| location-pages, international-seo | Nothing is local; one language |
| video-seo | No video |
| entity, attribute and combination pages | No public catalog; network pages would differ only by name |
| statistics-pages, original-research | The only dataset is private user activity |

## Needs your decision
- AI crawlers, training bots included, are all allowed in robots.txt today. Left as is.
- `/compare/safe` recommends Safe for real funds while MyMultiSig is unaudited and testnet only.
