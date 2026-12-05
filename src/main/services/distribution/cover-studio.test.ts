import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseLocalCoverTemplate } from '../../../shared/cover-studio'
import { OpenAiChatClient } from '../ai/clients/openai-chat'
import { planCover } from './cover-studio'

const input = {
  title: '为什么越忙，越要做减法？',
  subtitle: '3 个步骤，找回工作节奏',
  hasSource: false,
  brandId: 'not-part-of-the-model-request',
  mediaId: 'not-part-of-the-model-request'
}

describe('cover template planning', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('prefers the new source-led templates and preserves existing choices without a source', async () => {
    expect(chooseLocalCoverTemplate('剪辑教学', '3 个步骤', true)).toBe('dossier')
    expect(chooseLocalCoverTemplate('剪辑教学', '3 个步骤', false)).toBe('signal')
    expect(chooseLocalCoverTemplate('家常晚饭', '3 个步骤', true)).toBe('collage')
    expect(chooseLocalCoverTemplate('家常晚饭', '3 个步骤', false)).toBe('notes')
    expect(chooseLocalCoverTemplate('我想说说这件事', '', true)).toBe('dossier')
    expect(chooseLocalCoverTemplate('我想说说这件事', '', false)).toBe('editorial')
    expect(chooseLocalCoverTemplate('人物专访', '', true)).toBe('collage')
    expect(chooseLocalCoverTemplate('人物专访', '', false)).toBe('portrait')
    const output = await planCover({ ...input, hasSource: true }, () => ({
      complete: async ({ system }) => {
        expect(system).toContain('dossier 圈重点')
        expect(system).toContain('collage 手账拼贴')
        return { text: '{"template":"collage"}' }
      }
    }))
    expect(output).toMatchObject({ via: 'model', template: 'collage' })
  })

  it('sends only the cover copy and source flag through the configured text client', async () => {
    const fetch = vi.fn<(url: string, request: RequestInit) => Promise<Response>>(async () =>
      Response.json({
        choices: [{ message: { content: '{"template":"editorial","reason":"test-credential"}' } }]
      })
    )
    vi.stubGlobal('fetch', fetch)
    const output = await planCover(
      input,
      () =>
        new OpenAiChatClient({
          id: 'test',
          name: 'test',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:1234',
          model: 'test-model',
          credential: 'test-credential',
          reasoningEffort: null
        })
    )
    expect(output).toMatchObject({ via: 'model', template: 'editorial' })
    expect(output.reason).not.toContain('test-credential')
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:1234/v1/chat/completions')
    const payload = JSON.parse(String(request.body))
    expect(payload.messages[1].content).toHaveLength(1)
    expect(JSON.parse(payload.messages[1].content[0].text)).toEqual({
      title: input.title,
      subtitle: input.subtitle,
      hasSource: input.hasSource
    })
  })

  it('falls back to deterministic local planning on unavailable, invalid or slow model output', async () => {
    const localPlan = { via: 'local', template: 'notes' }
    await expect(
      planCover(input, () => {
        throw new Error('no configuration')
      })
    ).resolves.toMatchObject(localPlan)
    await expect(
      planCover(input, () => ({
        complete: async () => ({ text: '{"template":"unknown"}' })
      }))
    ).resolves.toMatchObject(localPlan)
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const result = planCover(input, () => ({
      complete: (request) => {
        signal = request.signal
        return new Promise(() => {})
      }
    }))
    await vi.advanceTimersByTimeAsync(5000)
    await expect(result).resolves.toMatchObject(localPlan)
    expect(signal?.aborted).toBe(true)
  })
})
