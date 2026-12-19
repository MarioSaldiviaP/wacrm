import type { SupabaseClient } from '@supabase/supabase-js'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import { decrypt } from '@/lib/whatsapp/encryption'
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api'
import { isMetaMediaId } from '@/lib/whatsapp/meta-media-url'
import type { AgentImageBlock } from './anthropic'
import { AGENT_MAX_IMAGE_BYTES } from './defaults'

// ============================================================
// Photos the customer just sent, as something the model can look at.
//
// A prospect answers "which system do you use?" with a screenshot, or
// sends a photo of their price list. Described as "[image]" the agent
// can only ask them to type it out; attached, it can read it.
//
// Strictly best effort: every failure returns null and the transcript
// falls back to the bracketed description, so a photo that can't be
// fetched never costs the customer their answer.
// ============================================================

/**
 * What Anthropic reads and WhatsApp sends as a photo. WebP is left out
 * on purpose: on WhatsApp it means a sticker, often an animated one the
 * API turns down, and a refused image fails the whole request.
 */
const READABLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png'])

const WHATSAPP_MEDIA_ROUTE = /^\/api\/whatsapp\/media\/([^/?#]+)/

/** `image/jpeg; foo=bar` → `image/jpeg`; anything unusable → null. */
export function imageMimeType(value: string | null | undefined): string | null {
  if (!value) return null
  const base = value.split(';')[0].trim().toLowerCase()
  if (base === 'image/jpg') return 'image/jpeg'
  return base.includes('/') ? base : null
}

/** True when the stored MIME type is a photo the model can be shown. */
export function isReadableImageType(value: string | null | undefined): boolean {
  const mime = imageMimeType(value)
  return mime !== null && READABLE_IMAGE_TYPES.has(mime)
}

/** True for the MIME type WhatsApp uses for stickers. */
export function isStickerType(value: string | null | undefined): boolean {
  return imageMimeType(value) === 'image/webp'
}

export interface AgentImageRef {
  media_url?: string | null
  media_type?: string | null
}

export type AgentImageLoader = (
  ref: AgentImageRef,
) => Promise<AgentImageBlock | null>

function toBlock(bytes: Uint8Array | Buffer, mime: string): AgentImageBlock {
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: mime,
      data: Buffer.from(bytes).toString('base64'),
    },
  }
}

export interface AgentMediaLimits {
  maxBytes: number
  /** Which (normalised) MIME types are worth downloading. */
  accepts: (mime: string) => boolean
}

export type AgentMediaFetcher = (
  ref: AgentImageRef,
  limits: AgentMediaLimits,
) => Promise<{ bytes: Uint8Array; mime: string } | null>

/**
 * Gets the bytes behind a message's attachment, for one account. The
 * WhatsApp token is read at most once per turn, and only when a file is
 * still on Meta's side rather than mirrored into the account's own
 * bucket. May throw; the loaders below and in `./transcribe` catch.
 */
export function createAgentMediaFetcher(
  db: SupabaseClient,
  accountId: string,
): AgentMediaFetcher {
  let token: Promise<string | null> | null = null
  const accessToken = () => {
    token ??= (async () => {
      const { data, error } = await db
        .from('whatsapp_config')
        .select('access_token')
        .eq('account_id', accountId)
        .maybeSingle()
      if (error || !data?.access_token) return null
      return decrypt(data.access_token as string)
    })().catch(() => null)
    return token
  }

  return async (ref, { maxBytes, accepts }) => {
    const sized = (bytes: Uint8Array, mime: string) =>
      bytes.byteLength === 0 || bytes.byteLength > maxBytes ? null : { bytes, mime }

    const url = (ref.media_url ?? '').trim()
    if (!url) return null

    // Mirrored into `chat-media` by the webhook — the usual case.
    const stored = parseMediaUrl(url)
    if (stored) {
      // The path names its tenant; never read another account's file.
      if (stored.owner.kind !== 'account' || stored.owner.id !== accountId) {
        return null
      }
      const mime = imageMimeType(ref.media_type)
      if (!mime || !accepts(mime)) return null
      const { data, error } = await db.storage.from(stored.bucket).download(stored.path)
      if (error || !data) return null
      if (data.size > maxBytes) return null
      return sized(new Uint8Array(await data.arrayBuffer()), mime)
    }

    // The mirror failed and the row points at Meta's copy.
    const proxied = WHATSAPP_MEDIA_ROUTE.exec(url)
    if (!proxied || !isMetaMediaId(proxied[1])) return null
    const key = await accessToken()
    if (!key) return null
    const info = await getMediaUrl({ mediaId: proxied[1], accessToken: key })
    const mime = imageMimeType(ref.media_type) ?? imageMimeType(info.mimeType)
    if (!mime || !accepts(mime)) return null
    if (info.fileSize !== null && info.fileSize > maxBytes) return null
    const { buffer } = await downloadMedia({
      downloadUrl: info.url,
      accessToken: key,
      maxBytes,
    })
    return sized(buffer, mime)
  }
}

/** Builds the photo loader for one account. */
export function createAgentImageLoader(
  db: SupabaseClient,
  accountId: string,
): AgentImageLoader {
  const fetchMedia = createAgentMediaFetcher(db, accountId)
  return async (ref) => {
    try {
      const file = await fetchMedia(ref, {
        maxBytes: AGENT_MAX_IMAGE_BYTES,
        accepts: (mime) => READABLE_IMAGE_TYPES.has(mime),
      })
      return file && toBlock(file.bytes, file.mime)
    } catch (err) {
      console.warn(
        '[ai agent] could not load a customer image:',
        err instanceof Error ? err.message : err,
      )
      return null
    }
  }
}
