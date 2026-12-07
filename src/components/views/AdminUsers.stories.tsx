import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import AdminUsers, { AdminUsersList } from './AdminUsers'
import Web3Provider from '../web3/Web3Provider'

const meta: Meta<typeof AdminUsers> = {
  title: 'Views/AdminUsers',
  component: AdminUsers
}

export default meta

export const Basic: StoryFn<typeof AdminUsers> = () => (
  <Web3Provider>
    <AdminUsers />
  </Web3Provider>
)

export const WithUsers: StoryFn<typeof AdminUsersList> = () => (
  <AdminUsersList
    users={[
      {
        id: '1',
        address: '0x5c529c3a7d8a2a3c2b8f1e0d9c4b6a7e8f9d0c1b',
        firstSeenAt: '2026-07-17T10:00:00.000Z',
        lastSeenAt: '2026-12-06T18:30:00.000Z',
        signInCount: 42,
        multisigsCreated: 3,
        multisigsOwned: 5,
        requestsSubmitted: 18,
        requestsSigned: 27,
        requestsExecuted: 9
      },
      {
        id: '2',
        address: '0x2ee7e1b2c3d4e5f60718293a4b5c6d7e8f901234',
        firstSeenAt: '2026-11-30T08:15:00.000Z',
        lastSeenAt: '2026-11-30T08:15:00.000Z',
        signInCount: 1,
        multisigsCreated: 0,
        multisigsOwned: 1,
        requestsSubmitted: 0,
        requestsSigned: 0,
        requestsExecuted: 0
      }
    ]}
  />
)

export const Empty: StoryFn<typeof AdminUsersList> = () => <AdminUsersList users={[]} />
