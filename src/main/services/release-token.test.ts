import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readReleaseToken, writeReleaseToken } from './release-token'

const mock = vi.hoisted(() => ({
  getPath: vi.fn(),
  isEncryptionAvailable: vi.fn(),
  getSelectedStorageBackend: vi.fn(),
  encryptString: vi.fn(),
  decryptString: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: mock.getPath },
  safeStorage: mock
}))

const token = 'github_pat_example_example_example'
const ciphertext = Buffer.from('encrypted-by-system')

describe('local GitHub credential storage', () => {
  let directory: string

  beforeEach(() => {
    vi.resetAllMocks()
    directory = mkdtempSync(join(tmpdir(), 'earth-release-token-'))
    mock.getPath.mockReturnValue(directory)
    mock.isEncryptionAvailable.mockReturnValue(true)
    mock.getSelectedStorageBackend.mockReturnValue('gnome_libsecret')
    mock.encryptString.mockReturnValue(ciphertext)
    mock.decryptString.mockReturnValue(token)
  })
  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  it('writes only ciphertext, isolates repositories and clears only the selected token', () => {
    writeReleaseToken('Earth/Toolbox', token)
    const storedDirectory = join(directory, 'release-credentials')
    const [file] = readdirSync(storedDirectory)
    expect(readFileSync(join(storedDirectory, file))).toEqual(ciphertext)
    expect(mock.encryptString).toHaveBeenCalledWith(token)
    expect(readReleaseToken('earth/toolbox')).toBe(token)
    expect(readReleaseToken('earth/other')).toBeNull()

    writeReleaseToken('Earth/Other', token)
    writeReleaseToken('Earth/Toolbox', '')
    expect(readReleaseToken('Earth/Toolbox')).toBeNull()
    expect(readReleaseToken('Earth/Other')).toBe(token)
  })

  it('rejects invalid tokens and unavailable encryption before writing', () => {
    expect(() => writeReleaseToken('Earth/Toolbox', 'Bearer fake')).toThrow('github_pat_')
    mock.isEncryptionAvailable.mockReturnValue(false)
    expect(() => writeReleaseToken('Earth/Toolbox', token)).toThrow('加密不可用')
    expect(readdirSync(directory)).toEqual([])
  })

  it('treats new profiles and damaged local credentials as having no saved token', () => {
    expect(readReleaseToken('Earth/Toolbox')).toBeNull()
    expect(mock.isEncryptionAvailable).not.toHaveBeenCalled()

    writeReleaseToken('Earth/Toolbox', token)
    mock.decryptString.mockImplementation(() => {
      throw new Error('Cannot decrypt')
    })
    expect(readReleaseToken('Earth/Toolbox')).toBeNull()
    mock.isEncryptionAvailable.mockImplementation(() => {
      throw new Error('Keychain unavailable')
    })
    expect(readReleaseToken('Earth/Toolbox')).toBeNull()
  })
})
