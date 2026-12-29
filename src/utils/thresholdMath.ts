// Maths behind the threshold calculator. A multisig with n owners and a
// threshold of m fails in two opposite ways: too many keys are lost (fewer than
// m remain, funds are frozen), or an attacker collects m keys (funds are taken).

export const MAX_OWNERS = 15

export const combinations = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0
  let result = 1
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i
  return Math.round(result)
}

// Chance that at least `atLeast` of `n` independent events happen, each with
// probability `p`.
export const chanceOfAtLeast = (n: number, atLeast: number, p: number): number => {
  let total = 0
  for (let k = Math.max(0, atLeast); k <= n; k++) total += combinations(n, k) * p ** k * (1 - p) ** (n - k)
  return Math.min(1, total)
}

export interface ThresholdResult {
  // Keys that can be lost before the wallet is frozen
  canLose: number
  // Keys an attacker needs
  toSteal: number
  // Different groups of owners that can approve
  approvingGroups: number
  // Whether two separate groups could each reach the threshold
  splitPossible: boolean
  freezeChance: number
  theftChance: number
}

export const analyseThreshold = (
  owners: number,
  threshold: number,
  lossChance: number,
  compromiseChance: number
): ThresholdResult => ({
  canLose: owners - threshold,
  toSteal: threshold,
  approvingGroups: combinations(owners, threshold),
  splitPossible: threshold * 2 <= owners,
  freezeChance: chanceOfAtLeast(owners, owners - threshold + 1, lossChance),
  theftChance: chanceOfAtLeast(owners, threshold, compromiseChance)
})

// 0.0725 -> "7.25%"; tiny values keep one significant digit instead of "0%".
export const formatChance = (chance: number): string => {
  const percent = chance * 100
  if (percent === 0) return '0%'
  if (percent < 0.01) return '< 0.01%'
  return `${Number(percent.toFixed(percent < 1 ? 3 : 2))}%`
}
