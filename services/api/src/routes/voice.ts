import type { FastifyInstance } from 'fastify';
import { budgetStatus, decidePaidRequest } from '@moveau/cost-engine';
import { paidApiAllowed } from '@moveau/configuration';
import { SPOKEN_VOICE_DESCRIPTOR } from '@moveau/provider-adapters';
import { ApiError, envelope, type AppContext } from '../http';
import { monthToDate } from '../spend';
import { MAX_SPOKEN_CHARACTERS, SpokenVoice, SpokenVoiceError } from '../spoken-voice';

export const SPOKEN_VOICE_SKU = 'spoken-voice-characters';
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

export function voiceRoutes(app: FastifyInstance, context: AppContext, options: { voice?: SpokenVoice | null }): void {
  const voice = options.voice ?? null;

  app.get(
    '/voice/status',
    { schema: { tags: ['voice'], summary: 'Whether a natural (neural) voice reads answers on this server, and which' } },
    async () => {
      const gate = await voiceGate(context, voice);
      return envelope(context, {
        available: gate.allowed,
        reason: gate.allowed ? null : gate.reason,
        provider: gate.allowed && voice ? voice.provider : null,
        voice: gate.allowed && voice ? voice.voice : null,
        maxCharacters: MAX_SPOKEN_CHARACTERS,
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
}
