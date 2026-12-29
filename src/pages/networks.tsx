import React from 'react'
import Head from 'next/head'

import Networks from '../components/views/Networks'
import { factoryAddressOn, liveNetworkNames, liveNetworks, plannedNetworks } from '../constants/liveNetworks'

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: 'Networks where MyMultiSig is live',
  itemListElement: liveNetworks.map((chain, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: `${chain.name} (chain ID ${chain.id}), factory ${factoryAddressOn(chain.id)}`
  }))
}

const Page: React.FC = () => {
  return (
    <>
      <Head>
        <script type='application/ld+json' dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
      </Head>
      <Networks />
    </>
  )
}

export async function getStaticProps() {
  return {
    props: {
      title: 'Supported EVM networks and factory addresses · MyMultiSig',
      description: `Where you can create a MyMultiSig wallet: live on ${liveNetworkNames}, with ${plannedNetworks.length} more networks planned. Chain IDs, factory addresses and faucets.`,
      path: '/networks'
    }
  }
}

export default Page
