import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  decrypt: vi.fn(),
  getMediaUrl: vi.fn(),
  downloadMedia: vi.fn(),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: h.decrypt }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: h.getMediaUrl,
  downloadMedia: h.downloadMedia,
}))

import { AGENT_MAX_IMAGE_BYTES } from './defaults'
import {
  createAgentImageLoader,
  imageMimeType,
  isReadableImageType,
  isStickerType,
} from './media'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const STORED = `/api/media/chat-media/account-${ACCOUNT}/inbound/123-image.jpg`
const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
const B64 = Buffer.from(BYTES).toString('base64')

interface Fake {
  download: ReturnType<typeof vi.fn>
  tokenReads: ReturnType<typeof vi.fn>
  db: SupabaseClient
}

function fake(opts: { token?: string | null; blob?: Blob | null } = {}): Fake {
  const blob = opts.blob === undefined ? new Blob([BYTES]) : opts.blob
  const download = vi.fn(async () =>
    blob ? { data: blob, error: null } : { data: null, error: { message: 'gone' } },
  )
  const tokenReads = vi.fn()
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => {
      tokenReads()
      return {
        data: opts.token === null ? null : { access_token: opts.token ?? 'enc' },
        error: null,
      }
    },
  }
  const db = {
    from: () => chain,
    storage: { from: () => ({ download }) },
  } as unknown as SupabaseClient
  return { download, tokenReads, db }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.decrypt.mockReturnValue('meta-token')
  h.getMediaUrl.mockResolvedValue({
    url: 'https://lookaside.fbsbx.com/x',
    mimeType: 'image/jpeg',
    fileSize: 4,
  })
  h.downloadMedia.mockResolvedValue({
    buffer: Buffer.from(BYTES),
    contentType: 'image/jpeg',
  })
})

describe('MIME helpers', () => {
  it('normalises what Meta sends', () => {
    expect(imageMimeType('IMAGE/JPEG; charset=binary')).toBe('image/jpeg')
    expect(imageMimeType('image/jpg')).toBe('image/jpeg')
    expect(imageMimeType('')).toBeNull()
    expect(imageMimeType('jpeg')).toBeNull()
  })

  it('reads photos, not stickers or other formats', () => {
    expect(isReadableImageType('image/jpeg')).toBe(true)
    expect(isReadableImageType('image/png')).toBe(true)
    expect(isReadableImageType('image/webp')).toBe(false)
    expect(isReadableImageType('image/gif')).toBe(false)
    expect(isReadableImageType(null)).toBe(false)
    expect(isStickerType('image/webp')).toBe(true)
    expect(isStickerType('image/png')).toBe(false)
  })
})

describe('createAgentImageLoader — mirrored photo', () => {
  it('reads the file from the account bucket', async () => {
    const f = fake()
    const block = await createAgentImageLoader(f.db, ACCOUNT)({
      media_url: STORED,
      media_type: 'image/jpeg',
    })
    expect(f.download).toHaveBeenCalledWith(
      `account-${ACCOUNT}/inbound/123-image.jpg`,
    )
    expect(block).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: B64 },
    })
    // No WhatsApp token needed for a file we already hold.
    expect(f.tokenReads).not.toHaveBeenCalled()
  })

  it("never reads another account's file", async () => {
    const f = fake()
    const block = await createAgentImageLoader(f.db, OTHER)({
      media_url: STORED,
      media_type: 'image/jpeg',
    })
    expect(block).toBeNull()
    expect(f.download).not.toHaveBeenCalled()
  })

  it('skips formats the model is not shown', async () => {
    const f = fake()
    const load = createAgentImageLoader(f.db, ACCOUNT)
    expect(await load({ media_url: STORED, media_type: 'image/webp' })).toBeNull()
    expect(await load({ media_url: STORED, media_type: null })).toBeNull()
    expect(f.download).not.toHaveBeenCalled()
  })

  it('skips a photo that is too large or empty', async () => {
    const big = fake({ blob: new Blob([new Uint8Array(AGENT_MAX_IMAGE_BYTES + 1)]) })
    expect(
      await createAgentImageLoader(big.db, ACCOUNT)({
        media_url: STORED,
        media_type: 'image/jpeg',
      }),
    ).toBeNull()
    const empty = fake({ blob: new Blob([]) })
    expect(
      await createAgentImageLoader(empty.db, ACCOUNT)({
        media_url: STORED,
        media_type: 'image/jpeg',
      }),
    ).toBeNull()
  })

  it('returns null when storage cannot find it', async () => {
    const f = fake({ blob: null })
    expect(
      await createAgentImageLoader(f.db, ACCOUNT)({
        media_url: STORED,
        media_type: 'image/png',
      }),
    ).toBeNull()
  })
})

describe('createAgentImageLoader — photo still on Meta', () => {
  const META = '/api/whatsapp/media/1234567890123456'

  it('downloads it with the account token, capped', async () => {
    const f = fake()
    const block = await createAgentImageLoader(f.db, ACCOUNT)({
      media_url: META,
      media_type: 'image/jpeg',
    })
    expect(h.decrypt).toHaveBeenCalledWith('enc')
    expect(h.getMediaUrl).toHaveBeenCalledWith({
      mediaId: '1234567890123456',
      accessToken: 'meta-token',
    })
    expect(h.downloadMedia).toHaveBeenCalledWith({
      downloadUrl: 'https://lookaside.fbsbx.com/x',
      accessToken: 'meta-token',
      maxBytes: AGENT_MAX_IMAGE_BYTES,
    })
    expect(block?.source.data).toBe(B64)
  })

  it('reads the token once for several photos', async () => {
    const f = fake()
    const load = createAgentImageLoader(f.db, ACCOUNT)
    await Promise.all([
      load({ media_url: META, media_type: 'image/jpeg' }),
      load({ media_url: META, media_type: 'image/png' }),
    ])
    expect(f.tokenReads).toHaveBeenCalledTimes(1)
  })

  it('uses the type Meta reports when the row has none', async () => {
    h.getMediaUrl.mockResolvedValue({ url: 'https://x', mimeType: 'image/png', fileSize: 4 })
    const f = fake()
    const block = await createAgentImageLoader(f.db, ACCOUNT)({
      media_url: META,
      media_type: null,
    })
    expect(block?.source.media_type).toBe('image/png')
  })

  it('skips an oversized file before downloading it', async () => {
    h.getMediaUrl.mockResolvedValue({
      url: 'https://x',
      mimeType: 'image/jpeg',
      fileSize: AGENT_MAX_IMAGE_BYTES + 1,
    })
    const f = fake()
    expect(
      await createAgentImageLoader(f.db, ACCOUNT)({
        media_url: META,
        media_type: 'image/jpeg',
      }),
    ).toBeNull()
    expect(h.downloadMedia).not.toHaveBeenCalled()
  })

  it('returns null without a WhatsApp connection', async () => {
    const f = fake({ token: null })
    expect(
      await createAgentImageLoader(f.db, ACCOUNT)({
        media_url: META,
        media_type: 'image/jpeg',
      }),
    ).toBeNull()
    expect(h.getMediaUrl).not.toHaveBeenCalled()
  })

  it('swallows a failed download', async () => {
    h.downloadMedia.mockRejectedValue(new Error('Media download failed: 404'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fake()
    expect(
      await createAgentImageLoader(f.db, ACCOUNT)({
        media_url: META,
        media_type: 'image/jpeg',
      }),
    ).toBeNull()
    warn.mockRestore()
  })
})

describe('createAgentImageLoader — anything else', () => {
  it('ignores empty, external and malformed references', async () => {
    const f = fake()
    const load = createAgentImageLoader(f.db, ACCOUNT)
    expect(await load({ media_url: null, media_type: 'image/jpeg' })).toBeNull()
    expect(await load({ media_url: '  ', media_type: 'image/jpeg' })).toBeNull()
    expect(
      await load({ media_url: 'https://evil.example/x.jpg', media_type: 'image/jpeg' }),
    ).toBeNull()
    expect(
      await load({ media_url: '/api/whatsapp/media/../../etc', media_type: 'image/jpeg' }),
    ).toBeNull()
    expect(f.download).not.toHaveBeenCalled()
    expect(h.getMediaUrl).not.toHaveBeenCalled()
  })
})
