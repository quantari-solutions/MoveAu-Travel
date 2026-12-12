/** Where the MoveAU API is. In the phone apps it is on another host (VITE_API_BASE); on the web it is this site. */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1';

/** A full address on the API, for links and requests. */
export const apiUrl = (path: string): string => `${API_BASE}${path}`;
