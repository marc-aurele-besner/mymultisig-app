import React, { useEffect, useState } from 'react'
import { LoadingDots } from '@/components/ui/loading-dots'
import { LockIcon } from '../icons/ChakraIcons'

import BigCard from '../cards/BigCard'
import AddressRow from '../common/AddressRow'
import { listUsers } from '../../utils'

export interface AdminUser {
  id: string
  address: string
  firstSeenAt: string
  lastSeenAt: string
  signInCount: number
  multisigsCreated: number
  multisigsOwned: number
  requestsSubmitted: number
  requestsSigned: number
  requestsExecuted: number
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

const Stat: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <span className='rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
    <span className='font-semibold text-foreground'>{value}</span> {label}
  </span>
)

export interface AdminUsersListProps {
  users: AdminUser[]
}

// The list itself, split out so stories can render it with fixture data.
export const AdminUsersList: React.FC<AdminUsersListProps> = ({ users }) => {
  if (users.length === 0) {
    return <p className='text-sm text-muted-foreground'>No wallet has signed in yet.</p>
  }
  return (
    <div className='flex flex-col gap-2'>
      {users.map((user) => (
        <div key={user.id} className='flex flex-col gap-2 rounded-lg border border-border p-3'>
          <AddressRow address={user.address} full>
            <span className='shrink-0 text-xs text-muted-foreground'>
              last seen {formatDate(user.lastSeenAt)} · since {formatDate(user.firstSeenAt)}
            </span>
          </AddressRow>
          <div className='flex flex-wrap gap-1.5'>
            <Stat label={user.signInCount === 1 ? 'sign-in' : 'sign-ins'} value={user.signInCount} />
            <Stat label='multisigs created' value={user.multisigsCreated} />
            <Stat label='multisigs owned' value={user.multisigsOwned} />
            <Stat label='requests proposed' value={user.requestsSubmitted} />
            <Stat label='requests signed' value={user.requestsSigned} />
            <Stat label='requests executed' value={user.requestsExecuted} />
          </div>
        </div>
      ))}
    </div>
  )
}

// Admin-only list of every wallet that connected to the app. The API rejects
// wallets outside ADMIN_ADDRESSES, so this degrades to an explanation for
// everyone else.
const AdminUsers: React.FC = () => {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [deniedMessage, setDeniedMessage] = useState<string | null>(null)

  useEffect(() => {
    const load = async () => {
      try {
        const response = await listUsers()
        if (response != null && Array.isArray(response.content)) {
          setUsers(response.content as AdminUser[])
        } else {
          setDeniedMessage(typeof response?.message === 'string' ? response.message : 'Could not load users.')
        }
      } catch {
        setDeniedMessage('Could not load users.')
      } finally {
        setIsLoading(false)
      }
    }
    void load()
  }, [])

  return (
    <BigCard className='max-w-[1200px]'>
      <div className='flex w-full flex-col gap-6'>
        <div>
          <h2 className='font-display text-2xl font-bold tracking-tight text-foreground'>
            Users{users != null && users.length > 0 ? ` (${users.length})` : ''}
          </h2>
          <p className='text-sm text-muted-foreground'>
            Wallets that signed in to MyMultiSig, most recently active first, with the multisigs and requests linked to
            them.
          </p>
        </div>

        {isLoading ? (
          <div className='flex items-center justify-center p-6'>
            <LoadingDots label='Loading users...' />
          </div>
        ) : deniedMessage != null ? (
          <div className='flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-4'>
            <LockIcon className='h-5 w-5 shrink-0 text-muted-foreground' />
            <div className='flex flex-col gap-0.5'>
              <span className='text-sm font-semibold text-foreground'>Admins only</span>
              <span className='text-sm text-muted-foreground'>
                {deniedMessage.endsWith('.') ? deniedMessage : `${deniedMessage}.`} Sign in with a wallet listed in
                ADMIN_ADDRESSES to view users.
              </span>
            </div>
          </div>
        ) : (
          <AdminUsersList users={users ?? []} />
        )}
      </div>
    </BigCard>
  )
}

export default AdminUsers
