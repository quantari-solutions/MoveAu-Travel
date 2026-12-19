import type { FastifyInstance } from 'fastify';
import { budgetStatus, decidePaidRequest } from '@moveau/cost-engine';
import { paidApiAllowed } from '@moveau/configuration';
import { SPOKEN_VOICE_DESCRIPTOR } from '@moveau/provider-adapters';
import { ApiError, envelope, type AppContext } from '../http';
import { monthToDate } from '../spend';
import { MAX_HEARING_BYTES, MAX_HEARING_SECONDS, SpokenHearing, SpokenHearingError } from '../spoken-hearing';
import { MAX_SPOKEN_CHARACTERS, SpokenVoice, SpokenVoiceError } from '../spoken-voice';

export const SPOKEN_VOICE_SKU = 'spoken-voice-characters';
export const SPOKEN_HEARING_SKU = 'spoken-hearing-seconds';
const utcDate = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Whether the natural voice may be used now: switched on, key set, paid APIs approved, budget not paused. */
export async function voiceGate(context: AppContext, voice: SpokenVoice | null | undefined): Promise<{ allowed: boolean; reason: string }> {
  const { config } = context;
  const paid = paidApiAllowed(config, config.ENABLE_SPOKEN_VOICE);
  if (!paid.allowed) return paid;
  if (!voice) return { allowed: false, reason: 'No key for the voice service is set on this server.' };
  const { spentAud } = await monthToDate(context);
  const decision = decidePaidRequest(budgetStatus(config.MONTHLY_API_BUDGET_AUD, spentAud), { essential: false, hasCache: true });
  if (!decision.allowed) return { allowed: false, reason: decision.reason };
  return { allowed: true, reason: 'Within the budget.' };
}

/** Whether cloud hearing may be used now: switched on, key set, paid APIs approved, budget not paused. */
export async function hearingGate(context: AppContext, hearing: SpokenHearing | null | undefined): Promise<{ allowed: boolean; reason: string }> {
  const { config } = context;
  const paid = paidApiAllowed(config, config.ENABLE_SPOKEN_HEARING);
  if (!paid.allowed) return paid;
  if (!hearing) return { allowed: false, reason: 'No key for the hearing service is set on this server.' };
  if (config.SPOKEN_HEARING_MONTHLY_SECONDS === 0) return { allowed: false, reason: 'SPOKEN_HEARING_MONTHLY_SECONDS is 0.' };
  const { spentAud } = await monthToDate(context);
  const decision = decidePaidRequest(budgetStatus(config.MONTHLY_API_BUDGET_AUD, spentAud), { essential: false, hasCache: false });
  if (!decision.allowed) return { allowed: false, reason: decision.reason };
  return { allowed: true, reason: 'Within the budget.' };
}

export function voiceRoutes(app: FastifyInstance, context: AppContext, options: { voice?: SpokenVoice | null; hearing?: SpokenHearing | null }): void {
  const voice = options.voice ?? null;
  const hearing = options.hearing ?? null;

  app.get(
    '/voice/status',
    { schema: { tags: ['voice'], summary: 'Whether a natural (neural) voice reads answers on this server, and which; and whether cloud hearing transcribes what is said' } },
    async () => {
      const [gate, ears] = await Promise.all([voiceGate(context, voice), hearingGate(context, hearing)]);
      return envelope(context, {
        available: gate.allowed,
        reason: gate.allowed ? null : gate.reason,
        provider: gate.allowed && voice ? voice.provider : null,
        voice: gate.allowed && voice ? voice.voice : null,
        model: gate.allowed && voice ? voice.model : null,
        maxCharacters: MAX_SPOKEN_CHARACTERS,
        hearing: {
          available: ears.allowed,
          reason: ears.allowed ? null : ears.reason,
          provider: ears.allowed && hearing ? hearing.provider : null,
          model: ears.allowed && hearing ? hearing.model : null,
          maxSeconds: MAX_HEARING_SECONDS,
          maxBytes: MAX_HEARING_BYTES,
        },
      });
    },
  );

  app.post<{ Body: { text: string } }>(
    '/voice/speak',
    {
      schema: {
        tags: ['voice'],
        summary: 'Reads text in the natural voice: MP3 audio. 503 with a reason when the voice is off, so the app uses the phone’s own voice',
        body: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 1, maxLength: 2000 } } },
      },
    },
    async (request, reply) => {
      const gate = await voiceGate(context, voice);
      if (!gate.allowed || !voice) throw new ApiError(503, 'VoiceOff', gate.reason);
      try {
        const spoken = await voice.speak(request.body.text);
        if (!spoken.cached) await context.store.recordUsage(SPOKEN_VOICE_DESCRIPTOR.id, SPOKEN_VOICE_SKU, utcDate(context.now()), true, Math.min(request.body.text.length, MAX_SPOKEN_CHARACTERS));
        return reply.header('Content-Type', spoken.contentType).header('Cache-Control', 'private, max-age=86400').header('X-MoveAU-Voice-Cache', spoken.cached ? 'hit' : 'miss').send(spoken.audio);
      } catch (error) {
        if (error instanceof SpokenVoiceError) throw new ApiError(error.status, error.code, error.message);
        throw error;
      }
    },
  );

  app.post<{ Body: Buffer; Headers: { 'content-type'?: string; 'x-moveau-audio-seconds'?: string } }>(
    '/voice/hear',
    {
      schema: {
        tags: ['voice'],
        summary: 'Transcribes a short recording of a spoken request (raw audio body: audio/webm, audio/mp4, audio/ogg, audio/wav or audio/mpeg). 503 with a reason when cloud hearing is off, so the app uses the phone’s own recogniser',
        description: 'Send the recording as the body with its Content-Type, and its length in seconds in X-MoveAU-Audio-Seconds. The recording goes to the hearing service and nowhere else, and is not kept.',
        headers: { type: 'object', properties: { 'x-moveau-audio-seconds': { type: 'string' } } },
      },
      bodyLimit: MAX_HEARING_BYTES,
      // Each recording costs money when hearing is on, so it has a tighter limit than the rest of the API.
      config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
    },
    async (request) => {
      const gate = await hearingGate(context, hearing);
      if (!gate.allowed || !hearing) throw new ApiError(503, 'HearingOff', gate.reason);
      const audio = request.body;
      if (!Buffer.isBuffer(audio) || !audio.length) throw new ApiError(400, 'BAD_REQUEST', 'Send the recording as the request body with its audio Content-Type.');
      const seconds = Number(request.headers['x-moveau-audio-seconds'] ?? MAX_HEARING_SECONDS);
      try {
        const heard = await hearing.hear(audio, request.headers['content-type'] ?? 'application/octet-stream', seconds);
        await context.store.recordUsage(SPOKEN_VOICE_DESCRIPTOR.id, SPOKEN_HEARING_SKU, utcDate(context.now()), true, Math.min(MAX_HEARING_SECONDS, Math.max(1, Math.ceil(Number.isFinite(seconds) ? seconds : MAX_HEARING_SECONDS))));
        return envelope(context, heard);
      } catch (error) {
        if (error instanceof SpokenHearingError) throw new ApiError(error.status, error.code, error.message);
        throw error;
      }
    },
  );
}
