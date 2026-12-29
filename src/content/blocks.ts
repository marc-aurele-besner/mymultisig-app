import type { Block, Section } from './types'
import { hasLiveMainnet, liveNetworkNames } from '../constants/liveNetworks'

// Short constructors so article files read like the article.
export const p = (text: string): Block => ({ type: 'text', text })
export const ul = (...items: string[]): Block => ({ type: 'list', items })
export const ol = (...items: string[]): Block => ({ type: 'steps', items })
export const note = (text: string): Block => ({ type: 'note', text })
export const code = (source: string): Block => ({ type: 'code', code: source, language: 'typescript' })
export const shell = (source: string): Block => ({ type: 'code', code: source, language: 'bash' })
export const table = (caption: string, head: string[], rows: string[][], rowIds = false): Block => ({
  type: 'table',
  caption,
  head,
  rows,
  rowIds
})
export const section = (title: string, ...blocks: Block[]): Section => ({ title, blocks })

// Repeated on every page that recommends a setup for real funds. The network
// part follows the deployed factories, so it corrects itself at mainnet launch.
export const statusNote = (): Block =>
  note(
    `**Project status:** MyMultiSig is live on ${liveNetworkNames}, and its contracts have not been professionally audited. ${
      hasLiveMainnet
        ? 'Start with a small amount.'
        : 'Use it to rehearse this setup with free test coins; do not plan to hold real funds in it yet.'
    } See [custody, audits and trust](/docs/security-model).`
  )
