import React from 'react'

import AdminUsers from '../components/views/AdminUsers'
import PublicAddressBook from '../components/views/PublicAddressBook'

const Page: React.FC = () => {
  return (
    <div className='flex w-full flex-col items-center gap-6'>
      <AdminUsers />
      <PublicAddressBook />
    </div>
  )
}

export async function getStaticProps() {
  return { props: { title: 'MyMultiSig - Admin', noIndex: true } }
}

export default Page
