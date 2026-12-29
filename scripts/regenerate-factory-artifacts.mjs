#!/usr/bin/env node
// Regenerates src/constants/factoryDeployArtifacts.json (and the addresses the
// tests expect) from one mymultisig-contract tag or commit:
//
//   yarn artifacts:factory vX.Y.Z
//   yarn artifacts:factory <commit> --repo ../mymultisig-contract
//
// The ref is built in a throwaway clone with that repo's own lockfile and
// hardhat config. Needs Node 22+, yarn and git; a cold viaIR build is slow.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const SOURCE_REPO = 'https://github.com/marc-aurele-besner/mymultisig-contract'
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { repo: { type: 'string', default: SOURCE_REPO } }
})
const [ref] = positionals
if (!ref || positionals.length !== 1) {
  console.error('Usage: yarn artifacts:factory <tag|commit> [--repo <url|path>]')
  process.exit(1)
}
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Hardhat needs Node 22 or newer, this is ${process.version}`)
  process.exit(1)
}

const work = mkdtempSync(join(tmpdir(), 'mymultisig-artifacts-'))
const clone = join(work, 'contract')
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: clone, stdio: 'inherit', ...options })
const git = (...args) => run('git', args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim()

try {
  run('git', ['clone', '--quiet', values.repo, clone], { cwd: work })
  run('git', ['checkout', '--quiet', '--detach', ref])
  run('git', ['submodule', 'update', '--init', 'lib/forge-std'])
  const commit = git('rev-parse', 'HEAD')
  // Highest vX.Y.Z tag on the commit, as the contract repo's release gate picks it.
  const tag = git('tag', '--points-at', 'HEAD', '--sort=-version:refname')
    .split('\n')
    .find((name) => /^v\d+\.\d+\.\d+$/.test(name)) ?? null

  run('yarn', ['install', '--frozen-lockfile'])
  copyFileSync(join(here, 'factory-artifacts/export.ts'), join(clone, 'scripts/zz_exportFactoryArtifacts.ts'))
  const out = join(work, 'export.json')
  run('npx', ['hardhat', 'run', 'scripts/zz_exportFactoryArtifacts.ts'], {
    env: { ...process.env, ARTIFACTS_OUT: out }
  })

  const { build, factoryVersion, create2, contracts, addresses } = JSON.parse(readFileSync(out, 'utf8'))
  const source = { sourceRepo: SOURCE_REPO, sourceCommit: commit, sourceTag: tag }
  const save = (path, data) => writeFileSync(join(root, path), `${JSON.stringify(data, null, 2)}\n`)
  save('src/constants/factoryDeployArtifacts.json', { ...source, ...build, factoryVersion, create2, contracts })
  save('src/utils/factoryCreate2.expected.json', { sourceCommit: commit, addresses })

  console.log(`\nBuilt ${commit} (tag ${tag ?? 'none'}), factory version ${factoryVersion}`)
  for (const [name, address] of Object.entries(addresses)) console.log(`  ${name.padEnd(28)} ${address}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
