import app from '@/app.json';

/** Where the game can be played, from `expo.extra.publicUrl` in app.json. Empty until the owner sets it. */
export const PUBLIC_URL: string = app.expo.extra.publicUrl.trim();
