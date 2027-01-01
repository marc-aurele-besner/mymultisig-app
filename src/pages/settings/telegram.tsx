import React from 'react'

import SettingsLayout from '../../components/settings/SettingsLayout'
import TelegramSettings from '../../components/views/TelegramSettings'

const Page: React.FC = () => {
  return (
    <SettingsLayout>
      <TelegramSettings />
    </SettingsLayout>
  )
}

export async function getStaticProps() {
  return {
    props: {
      title: 'MyMultiSig - Telegram settings',
      description:
        'Bring MyMultiSig slash commands to any Telegram chat where the bot is a member. MyMultiSig admins manage the bot.',
      noIndex: true,
      path: '/settings/telegram'
    }
  }
}

export default Page
