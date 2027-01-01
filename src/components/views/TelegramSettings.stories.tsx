import React, { useEffect, useState } from 'react'
import type { StoryFn, Meta } from '@storybook/react'
import { createConfig, http, WagmiProvider } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import { mock } from 'wagmi/connectors'

import TelegramSettings from './TelegramSettings'
import Web3Provider from '../web3/Web3Provider'

const meta: Meta<typeof TelegramSettings> = {
  title: 'Views/TelegramSettings',
  component: TelegramSettings
}

export default meta

// No wallet is connected here, so this is the signed-out state.
export const Basic: StoryFn<typeof TelegramSettings> = (args: React.ComponentProps<typeof TelegramSettings>) => (
  <Web3Provider>
    <TelegramSettings {...args} />
  </Web3Provider>
)

const connected = createConfig({
  chains: [mainnet],
  connectors: [
    mock({ accounts: ['0x1111111111111111111111111111111111111111'], features: { defaultConnected: true } })
  ],
  transports: { [mainnet.id]: http() }
})

// A connected wallet, with the page's two requests answered in the browser.
const Connected: React.FC<{ canInstall: boolean }> = ({ canInstall }) => {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const original = window.fetch
    window.fetch = async (input, init) => {
      const url = String(input)
      if (url === '/api/telegram/installations') return Response.json({ installations: [], canInstall })
      if (url === '/api/telegram/chat-bindings') return Response.json({ bindings: [] })
      return original(input, init)
    }
    setReady(true)
    return () => {
      window.fetch = original
    }
  }, [canInstall])

  return <WagmiProvider config={connected}>{ready && <TelegramSettings />}</WagmiProvider>
}

export const Admin: StoryFn<typeof TelegramSettings> = () => <Connected canInstall />

export const NotAdmin: StoryFn<typeof TelegramSettings> = () => <Connected canInstall={false} />
