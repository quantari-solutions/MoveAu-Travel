import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError, envelope, type AppContext } from '../http';

/**
 * Live location sharing: the traveller starts a share for a set time, sends the
 * link to whoever they choose from their phone's share sheet, and the app sends
 * their position while it is open. Anyone with the link sees the latest
 * position until the share ends or the traveller stops it.
 *
 * - The link's id is 128 random bits; the updating token is another 192 random
 *   bits that only the sharing phone holds. The server keeps a hash of it.
 * - Only the latest position is kept, in memory, never in the database. It is
 *   deleted when the share ends or is stopped, and lost on a server restart.
 * - Positions and share ids are never logged (the request logger writes
 *   /share/:id for these paths).
 * - No name, contact, car or other profile detail is sent or kept.
 */

export const SHARE_MINUTES = [15, 60, 240, 480] as const;
export const SHARE_MAX = 2_000;
/** The share page reads a position at most this old as live; older, it says when it was last updated. */
export const SHARE_STALE_MS = 2 * 60_000;
export const SHARE_NOTICE = 'Shared by the traveller for a set time. Only the latest position is kept, and it is deleted when sharing ends.';

export interface SharedPosition {
  lng: number;
  lat: number;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  at: string;
}

interface Share {
  tokenHash: Buffer;
  startedAt: number;
  endsAt: number;
  position: SharedPosition | null;
}

const ID = /^[A-Za-z0-9_-]{22}$/;
const hash = (token: string) => createHash('sha256').update(token).digest();

/** The request path as the log writes it: a share's id is a key to someone's location, so it is never logged. */
export function logPath(path: string): string {
  return path.replace(/\/share\/[^/?]+/, '/share/:id');
}

export function createShareStore(now: () => number) {
  const shares = new Map<string, Share>();
  const sweep = () => {
    const at = now();
    for (const [id, share] of shares) if (share.endsAt <= at) shares.delete(id);
  };
  return {
    size: () => {
      sweep();
      return shares.size;
    },
    start(minutes: number): { id: string; token: string; endsAt: number } {
      sweep();
      if (shares.size >= SHARE_MAX) throw new ApiError(503, 'BUSY', 'Too many people are sharing right now. Try again in a few minutes.');
      const id = randomBytes(16).toString('base64url');
      const token = randomBytes(24).toString('base64url');
      const startedAt = now();
      const endsAt = startedAt + minutes * 60_000;
      shares.set(id, { tokenHash: hash(token), startedAt, endsAt, position: null });
      return { id, token, endsAt };
    },
    /** The share, when the id is known and it has not ended. */
    get(id: string): Share | null {
      const share = shares.get(id);
      if (!share) return null;
      if (share.endsAt <= now()) {
        shares.delete(id);
        return null;
      }
      return share;
    },
    owns(id: string, token: string | null): Share | null {
      const share = this.get(id);
      if (!share || !token) return null;
      const given = hash(token);
      return timingSafeEqual(given, share.tokenHash) ? share : null;
    },
    stop(id: string) {
      shares.delete(id);
    },
  };
}

const bearer = (request: FastifyRequest): string | null => {
  const header = request.headers.authorization;
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : null;
};

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' } } } as const;

export function shareRoutes(app: FastifyInstance, context: AppContext, store = createShareStore(context.now)): void {
  const own = (request: FastifyRequest<{ Params: { id: string } }>) => {
    const share = ID.test(request.params.id) ? store.owns(request.params.id, bearer(request)) : null;
    if (!share) throw new ApiError(404, 'NOT_FOUND', 'This share has ended or the link is wrong.');
    return share;
  };

  app.post<{ Body: { minutes: number } }>(
    '/share',
    {
      schema: {
        tags: ['share'],
        summary: 'Start sharing your live location for a set time',
        body: { type: 'object', required: ['minutes'], additionalProperties: false, properties: { minutes: { type: 'integer', enum: [...SHARE_MINUTES] } } },
      },
    },
    async (request, reply) => {
      const { id, token, endsAt } = store.start(request.body.minutes);
      reply.header('Cache-Control', 'no-store');
      return envelope(context, { id, token, endsAt: new Date(endsAt).toISOString() }, [SHARE_NOTICE]);
    },
  );

  app.put<{ Params: { id: string }; Body: { lng: number; lat: number; accuracy?: number | null; heading?: number | null; speed?: number | null } }>(
    '/share/:id',
    {
      schema: {
        tags: ['share'],
        summary: 'Send the latest position of a share you started (Authorization: Bearer <token>)',
        params: idParams,
        body: {
          type: 'object',
          required: ['lng', 'lat'],
          additionalProperties: false,
          properties: {
            lng: { type: 'number', minimum: -180, maximum: 180 },
            lat: { type: 'number', minimum: -90, maximum: 90 },
            accuracy: { type: ['number', 'null'], minimum: 0, maximum: 100_000 },
            heading: { type: ['number', 'null'], minimum: 0, maximum: 360 },
            speed: { type: ['number', 'null'], minimum: 0, maximum: 150 },
          },
        },
      },
    },
    async (request, reply) => {
      const share = own(request);
      const { lng, lat, accuracy = null, heading = null, speed = null } = request.body;
      share.position = { lng, lat, accuracy, heading, speed, at: new Date(context.now()).toISOString() };
      return reply.status(204).send();
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/share/:id',
    { schema: { tags: ['share'], summary: 'Stop a share you started: its position is deleted at once', params: idParams } },
    async (request, reply) => {
      own(request);
      store.stop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<{ Params: { id: string } }>(
    '/share/:id',
    { schema: { tags: ['share'], summary: 'The latest position of a live location someone shared with you', params: idParams } },
    async (request, reply) => {
      const share = ID.test(request.params.id) ? store.get(request.params.id) : null;
      reply.header('Cache-Control', 'no-store');
      if (!share) throw new ApiError(404, 'NOT_FOUND', 'This share has ended or the link is wrong.');
      const position = share.position;
      const live = position ? context.now() - Date.parse(position.at) <= SHARE_STALE_MS : false;
      return envelope(context, { position, live, startedAt: new Date(share.startedAt).toISOString(), endsAt: new Date(share.endsAt).toISOString() }, [SHARE_NOTICE]);
    },
  );
}
