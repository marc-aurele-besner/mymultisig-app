const { randomUUID } = require('crypto')

const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true'
})

// One identity per build. DEPLOY_ID is set by Netlify, so the build id can be
// traced back to a deploy; the UUID covers local builds. builtAt orders builds
// so a tab can tell "newer" from "older" (see src/lib/app-version/policy.ts).
const buildId = process.env.NEXT_DEPLOYMENT_ID || process.env.DEPLOY_ID || randomUUID()
const builtAt = Date.now()

// Temporarily disabled due to lru-cache compatibility issue with Next.js 16
// TODO: Re-enable once next-pwa is updated or alternative solution is found
// const withPWA = require('next-pwa')({
//   dest: 'public',
//   disable: process.env.NODE_ENV === 'development'
// })
const withPWA = (config) => config // No-op function - PWA disabled temporarily

const nextConfig = {
  experimental: {},
  images: {},
  reactStrictMode: true,
  generateBuildId: () => buildId,
  // Baked into the client and server bundles at build time (see /api/build-id)
  env: {
    NEXT_PUBLIC_BUILD_ID: buildId,
    NEXT_PUBLIC_BUILT_AT: String(builtAt)
  },
  // Old camelCase routes — permanent redirects preserve inbound links and SEO equity
  redirects: async () => [
    { source: '/createMultiSig', destination: '/create-multisig', permanent: true },
    { source: '/useYourMultiSig', destination: '/open-multisig', permanent: true },
    { source: '/importMultiSig', destination: '/import-multisig', permanent: true }
  ],
  // Edge-cache the static home page so visitors do not wait on a cold Next.js
  // function. Netlify-CDN-Cache-Control only applies to Netlify's CDN, so the
  // browser-facing Cache-Control is untouched. A new deploy invalidates the
  // edge cache automatically. Only '/' is listed: nothing user- or chain-
  // dependent may be cached here.
  headers: async () => [
    {
      source: '/',
      headers: [
        {
          key: 'Netlify-CDN-Cache-Control',
          value: 'public, max-age=300, stale-while-revalidate=86400'
        }
      ]
    }
  ],
  // Build tools that Next's server trace pulls into the Netlify function
  // (storybook, next-pwa, netlify-cli and ts-jest dev dependencies). Nothing
  // the app runs at request time loads them.
  outputFileTracingExcludes: {
    '*': [
      'node_modules/webpack/**',
      'node_modules/@esbuild/**',
      'node_modules/esbuild/**',
      'node_modules/terser/**',
      'node_modules/uglify-js/**'
    ]
  },
  // mymultisig-contract ships its constants as raw .ts
  transpilePackages: ['mymultisig-contract'],
  webpack: (config) => {
    // Optional @wagmi/connectors peer deps we don't use (gemini, porto) — stub so build succeeds
    config.resolve.fallback = {
      ...config.resolve.fallback,
      '@gemini-wallet/core': false,
      porto: false,
      'porto/internal': false,
      // MetaMask SDK optional React Native dep — not used in web
      '@react-native-async-storage/async-storage': false,
      // viem's optional `mppx` peer dep — only needed for Tempo gateway payments,
      // which this app does not use (it has no Tempo chain)
      'mppx/client': false
    }
    return config
  }
}

// manage i18n
// if (process.env.EXPORT !== 'true') {
//   nextConfig.i18n = {
//     locales: ['en', 'fr', 'jp'],
//     defaultLocale: 'en'
//   }
// }

const KEYS_TO_OMIT = ['webpackDevMiddleware', 'configOrigin', 'target', 'analyticsId', 'webpack5', 'amp', 'assetPrefix']

module.exports = (_phase, { defaultConfig }) => {
  const plugins = [
    [withPWA, {}],
    [withBundleAnalyzer, {}]
  ]

  const wConfig = plugins.reduce((acc, [plugin, config]) => plugin({ ...acc, ...config }), {
    ...defaultConfig,
    ...nextConfig
  })

  const finalConfig = {}
  Object.keys(wConfig).forEach((key) => {
    if (!KEYS_TO_OMIT.includes(key)) {
      finalConfig[key] = wConfig[key]
    }
  })

  return finalConfig
}
