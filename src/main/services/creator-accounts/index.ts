import { app } from 'electron'
import { join } from 'node:path'
import { CreatorAccountStore } from './store'

let accounts: CreatorAccountStore | undefined

export function getCreatorAccounts(): CreatorAccountStore {
  return (accounts ??= new CreatorAccountStore(
    join(app.getPath('userData'), 'creator-accounts.json')
  ))
}
